import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Router, type Response } from "express";
import rateLimit from "express-rate-limit";
import bcrypt from "bcryptjs";
import { z } from "zod";
import { pool } from "./db.js";
import { issueAccessToken, requireAuth, requireRoles } from "./auth.js";
import { writeAudit } from "./audit.js";
import { AppError } from "./errors.js";
import { requirePatientAccess } from "./permissions.js";
import { config } from "./config.js";
import type { AuthenticatedRequest, Role } from "./types.js";

export const router = Router();
const refreshCookie = "medicore_refresh";
const refreshMaxAgeMs = config.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function setRefreshCookie(res: Response, token: string): void {
  res.cookie(refreshCookie, token, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/v1/auth",
    maxAge: refreshMaxAgeMs,
  });
}

const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
});

router.post(
  "/auth/login",
  rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false }),
  async (req, res) => {
    const body = loginSchema.safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Enter a valid email and password.");
    const result = await pool.query(
      `SELECT id, email, password_hash, role, patient_id, staff_id
         FROM users WHERE lower(email) = lower($1) AND is_active = true`,
      [body.data.email],
    );
    const account = result.rows[0];
    if (!account || !(await bcrypt.compare(body.data.password, account.password_hash))) {
      await pool.query(
        `INSERT INTO audit_events (request_id, action, resource_type, outcome)
         VALUES ($1, 'auth.login', 'session', 'failure')`,
        [req.requestId],
      );
      throw new AppError(401, "INVALID_CREDENTIALS", "Email or password is incorrect.");
    }

    const user = {
      id: account.id as string,
      email: account.email as string,
      role: account.role as Role,
      patientId: account.patient_id as string | null,
      staffId: account.staff_id as string | null,
    };
    const refreshToken = randomBytes(48).toString("base64url");
    const session = await pool.query(
      `INSERT INTO user_sessions (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, now() + ($3 * interval '1 day'))
       RETURNING id`,
      [user.id, hashRefreshToken(refreshToken), config.REFRESH_TOKEN_TTL_DAYS],
    );
    const sessionId = session.rows[0].id as string;
    await pool.query(
      `INSERT INTO audit_events (request_id, actor_id, patient_id, action, resource_type, resource_id, outcome)
       VALUES ($1, $2, $3, 'auth.login', 'session', $4, 'success')`,
      [req.requestId, user.id, user.patientId, sessionId],
    );
    setRefreshCookie(res, refreshToken);
    const token = issueAccessToken(user, sessionId);
    res.json({
      data: {
        accessToken: token,
        tokenType: "Bearer",
        expiresInSeconds: config.ACCESS_TOKEN_TTL_MINUTES * 60,
        user: { id: user.id, email: user.email, role: user.role },
      },
    });
  },
);

router.post("/auth/refresh", async (req, res) => {
  const presented = req.cookies?.[refreshCookie];
  if (typeof presented !== "string" || presented.length < 50) {
    throw new AppError(401, "REFRESH_REQUIRED", "A valid refresh session is required.");
  }
  const replacement = randomBytes(48).toString("base64url");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const updated = await client.query(
      `UPDATE user_sessions
          SET refresh_token_hash = $2,
              expires_at = now() + ($3 * interval '1 day'),
              updated_at = now()
        WHERE refresh_token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
        RETURNING id, user_id`,
      [hashRefreshToken(presented), hashRefreshToken(replacement), config.REFRESH_TOKEN_TTL_DAYS],
    );
    if (updated.rowCount !== 1) throw new AppError(401, "INVALID_REFRESH", "The refresh session is invalid or expired.");
    const account = await client.query(
      `SELECT id, email, role, patient_id, staff_id FROM users WHERE id = $1 AND is_active = true`,
      [updated.rows[0].user_id],
    );
    if (!account.rows[0]) throw new AppError(401, "ACCOUNT_DISABLED", "This account is not available.");
    const user = {
      id: account.rows[0].id as string,
      email: account.rows[0].email as string,
      role: account.rows[0].role as Role,
      patientId: account.rows[0].patient_id as string | null,
      staffId: account.rows[0].staff_id as string | null,
    };
    await client.query("COMMIT");
    setRefreshCookie(res, replacement);
    res.json({
      data: {
        accessToken: issueAccessToken(user, updated.rows[0].id as string),
        tokenType: "Bearer",
        expiresInSeconds: config.ACCESS_TOKEN_TTL_MINUTES * 60,
        user: { id: user.id, email: user.email, role: user.role },
      },
    });
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
});

router.post("/auth/logout", async (req, res) => {
  const presented = req.cookies?.[refreshCookie];
  if (typeof presented === "string") {
    await pool.query(
      "UPDATE user_sessions SET revoked_at = now(), updated_at = now() WHERE refresh_token_hash = $1 AND revoked_at IS NULL",
      [hashRefreshToken(presented)],
    );
  }
  res.clearCookie(refreshCookie, {
    httpOnly: true,
    secure: config.NODE_ENV === "production",
    sameSite: "strict",
    path: "/api/v1/auth",
  });
  res.status(204).end();
});

router.get("/me", requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({ data: req.user });
});

router.get("/departments", requireAuth, async (_req, res) => {
  const result = await pool.query("SELECT id, name, location FROM departments ORDER BY name");
  res.json({ data: result.rows });
});

router.get(
  "/staff",
  requireAuth,
  requireRoles("patient", "receptionist", "doctor", "nurse", "lab_technician", "billing_officer", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const result = await pool.query(
      `SELECT s.id, s.first_name, s.last_name, s.role,
              CASE WHEN $1 = 'patient' THEN NULL ELSE s.email END AS email,
              d.name AS department, s.department_id AS "departmentId"
         FROM staff s JOIN departments d ON d.id = s.department_id ORDER BY s.last_name, s.first_name`,
      [req.user!.role],
    );
    res.json({ data: result.rows });
  },
);

router.get(
  "/patients",
  requireAuth,
  requireRoles("patient", "receptionist", "doctor", "nurse", "lab_technician", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const user = req.user!;
    const client = await pool.connect();
    try {
      if (user.role === "patient") {
        const result = await client.query(
          `SELECT id, medical_record_number, first_name, last_name, date_of_birth, email, phone
             FROM patients WHERE id = $1`,
          [user.patientId],
        );
        return res.json({ data: result.rows });
      }
      if (["doctor", "nurse", "lab_technician"].includes(user.role)) {
        const result = await client.query(
          `SELECT DISTINCT p.id, p.medical_record_number, p.first_name, p.last_name
             FROM patients p
             JOIN appointments a ON a.patient_id = p.id AND a.provider_id = $1
             JOIN consent_records c ON c.patient_id = p.id AND c.purpose = 'care' AND c.status = 'granted'
            WHERE c.recorded_at = (
              SELECT max(latest.recorded_at) FROM consent_records latest
               WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
            )
            ORDER BY p.last_name, p.first_name`,
          [user.staffId],
        );
        return res.json({ data: result.rows });
      }
      const result = await client.query(
        `SELECT id, medical_record_number, first_name, last_name, date_of_birth, email, phone
           FROM patients ORDER BY last_name, first_name LIMIT 100`,
      );
      return res.json({ data: result.rows });
    } finally {
      client.release();
    }
  },
);

router.post(
  "/patients",
  requireAuth,
  requireRoles("receptionist", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      firstName: z.string().trim().min(1).max(80),
      lastName: z.string().trim().min(1).max(80),
      dateOfBirth: z.string().date(),
      email: z.string().email().max(254).transform((value) => value.toLowerCase()),
      phone: z.string().trim().max(32).nullable().default(null),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Patient registration details are invalid.");
    if (new Date(body.data.dateOfBirth) > new Date()) {
      throw new AppError(400, "INVALID_DATE_OF_BIRTH", "Date of birth cannot be in the future.");
    }

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const patient = await client.query(
        `INSERT INTO patients (medical_record_number, first_name, last_name, date_of_birth, email, phone)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, medical_record_number AS "medicalRecordNumber",
                   first_name AS "firstName", last_name AS "lastName",
                   date_of_birth AS "dateOfBirth", email, phone`,
        [
          `SYN-${randomUUID()}`,
          body.data.firstName,
          body.data.lastName,
          body.data.dateOfBirth,
          body.data.email,
          body.data.phone,
        ],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: patient.rows[0].id,
        action: "patient.create",
        resourceType: "patient",
        resourceId: patient.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: patient.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "PATIENT_ALREADY_EXISTS", "A patient with this email is already registered.");
      }
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get("/schedules", requireAuth, async (req: AuthenticatedRequest, res) => {
  const providerId = typeof req.query.providerId === "string" ? req.query.providerId : null;
  if (req.user!.role === "doctor" && providerId && providerId !== req.user!.staffId) {
    throw new AppError(403, "FORBIDDEN", "You can only view your own provider schedule.");
  }
  const result = await pool.query(
    `SELECT id, provider_id AS "providerId", weekday, start_time AS "startTime",
            end_time AS "endTime", timezone, slot_minutes AS "slotMinutes", is_active AS "isActive"
       FROM provider_schedules
      WHERE is_active = true AND ($1::uuid IS NULL OR provider_id = $1)
      ORDER BY provider_id, weekday, start_time`,
    [providerId],
  );
  res.json({ data: result.rows });
});

router.post(
  "/schedules",
  requireAuth,
  requireRoles("administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      providerId: z.string().uuid(),
      weekday: z.number().int().min(0).max(6),
      startTime: z.string().regex(/^\d{2}:\d{2}$/),
      endTime: z.string().regex(/^\d{2}:\d{2}$/),
      timezone: z.string().min(1).max(80),
      slotMinutes: z.number().int().min(15).max(240).default(30),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Provider schedule details are invalid.");
    try {
      new Intl.DateTimeFormat("en", { timeZone: body.data.timezone });
    } catch {
      throw new AppError(400, "INVALID_TIMEZONE", "Use a valid IANA timezone.");
    }
    const result = await pool.query(
      `INSERT INTO provider_schedules
        (provider_id, weekday, start_time, end_time, timezone, slot_minutes)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, provider_id AS "providerId", weekday, start_time AS "startTime",
                 end_time AS "endTime", timezone, slot_minutes AS "slotMinutes"`,
      [
        body.data.providerId,
        body.data.weekday,
        body.data.startTime,
        body.data.endTime,
        body.data.timezone,
        body.data.slotMinutes,
      ],
    );
    res.status(201).json({ data: result.rows[0] });
  },
);

const appointmentSchema = z.object({
  patientId: z.string().uuid(),
  providerId: z.string().uuid(),
  departmentId: z.string().uuid(),
  startsAt: z.string().datetime({ offset: true }),
  endsAt: z.string().datetime({ offset: true }),
  reason: z.string().trim().min(3).max(160),
});

router.get("/appointments", requireAuth, async (req: AuthenticatedRequest, res) => {
  const limitParsed = z.coerce.number().int().min(1).max(100).default(25).safeParse(req.query.limit);
  if (!limitParsed.success) throw new AppError(400, "VALIDATION_ERROR", "Limit must be between 1 and 100.");
  const user = req.user!;
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (user.role === "patient") {
    conditions.push(`a.patient_id = $${values.push(user.patientId)}`);
  } else if (["doctor", "nurse", "lab_technician"].includes(user.role)) {
    conditions.push(`a.provider_id = $${values.push(user.staffId)}`);
  } else if (!["administrator", "receptionist"].includes(user.role)) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to view appointments.");
  }
  if (typeof req.query.patientId === "string" && user.role === "administrator") {
    conditions.push(`a.patient_id = $${values.push(req.query.patientId)}`);
  }
  values.push(limitParsed.data);
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await pool.query(
    `SELECT a.id, a.patient_id AS "patientId", p.first_name || ' ' || p.last_name AS "patientName",
            a.provider_id AS "providerId", s.first_name || ' ' || s.last_name AS "providerName",
            d.name AS department, a.starts_at AS "startsAt", a.ends_at AS "endsAt",
            a.status, a.reason
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN staff s ON s.id = a.provider_id
       JOIN departments d ON d.id = a.department_id
       ${where}
      ORDER BY a.starts_at DESC LIMIT $${values.length}`,
    values,
  );
  res.json({ data: result.rows, meta: { limit: limitParsed.data } });
});

router.post(
  "/appointments",
  requireAuth,
  requireRoles("patient", "receptionist", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const parsed = appointmentSchema.safeParse(req.body);
    if (!parsed.success) throw new AppError(400, "VALIDATION_ERROR", "Appointment details are invalid.");
    const startsAt = new Date(parsed.data.startsAt);
    const endsAt = new Date(parsed.data.endsAt);
    const duration = endsAt.getTime() - startsAt.getTime();
    if (duration < 15 * 60_000 || duration > 4 * 60 * 60_000 || startsAt <= new Date()) {
      throw new AppError(400, "INVALID_APPOINTMENT_TIME", "Choose a future appointment lasting 15 minutes to 4 hours.");
    }
    if (req.user!.role === "patient" && req.user!.patientId !== parsed.data.patientId) {
      throw new AppError(403, "RECORD_ACCESS_DENIED", "You may only book appointments for your own patient record.");
    }

    const client = await pool.connect();
    const requestId = req.requestId;
    try {
      await client.query("BEGIN");
      const provider = await client.query(
        "SELECT id, department_id FROM staff WHERE id = $1 AND role = 'doctor' FOR SHARE",
        [parsed.data.providerId],
      );
      if (provider.rowCount !== 1 || provider.rows[0].department_id !== parsed.data.departmentId) {
        throw new AppError(400, "INVALID_PROVIDER", "Choose an active provider in the selected department.");
      }
      const schedule = await client.query(
        `SELECT 1
           FROM provider_schedules ps
          WHERE ps.provider_id = $1
            AND ps.is_active = true
            AND ps.weekday = extract(dow from ($2::timestamptz AT TIME ZONE ps.timezone))::smallint
            AND ($2::timestamptz AT TIME ZONE ps.timezone)::date = ($3::timestamptz AT TIME ZONE ps.timezone)::date
            AND ($2::timestamptz AT TIME ZONE ps.timezone)::time >= ps.start_time
            AND ($3::timestamptz AT TIME ZONE ps.timezone)::time <= ps.end_time
            AND mod(
              extract(epoch from (($2::timestamptz AT TIME ZONE ps.timezone)::time - ps.start_time))::integer / 60,
              ps.slot_minutes
            ) = 0
          LIMIT 1`,
        [parsed.data.providerId, startsAt, endsAt],
      );
      if (schedule.rowCount !== 1) {
        throw new AppError(409, "OUTSIDE_PROVIDER_HOURS", "The appointment is outside the provider's published schedule.");
      }
      const patient = await client.query("SELECT id FROM patients WHERE id = $1", [parsed.data.patientId]);
      if (patient.rowCount !== 1) throw new AppError(404, "PATIENT_NOT_FOUND", "Patient record was not found.");
      const inserted = await client.query(
        `INSERT INTO appointments
          (patient_id, provider_id, department_id, starts_at, ends_at, reason, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, patient_id AS "patientId", provider_id AS "providerId",
                   starts_at AS "startsAt", ends_at AS "endsAt", status`,
        [
          parsed.data.patientId,
          parsed.data.providerId,
          parsed.data.departmentId,
          startsAt,
          endsAt,
          parsed.data.reason,
          req.user!.id,
        ],
      );
      await client.query(
        `INSERT INTO notification_jobs (idempotency_key, kind, payload)
         VALUES ($1, 'email', $2::jsonb)
         ON CONFLICT (idempotency_key) DO NOTHING`,
        [`appointment:${inserted.rows[0].id}`, JSON.stringify({ appointmentId: inserted.rows[0].id })],
      );
      await writeAudit(client, {
        requestId,
        actorId: req.user!.id,
        patientId: parsed.data.patientId,
        action: "appointment.create",
        resourceType: "appointment",
        resourceId: inserted.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: inserted.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23P01") {
        throw new AppError(409, "APPOINTMENT_CONFLICT", "The provider already has an appointment at that time.");
      }
      throw error;
    } finally {
      client.release();
    }
  },
);

router.patch(
  "/appointments/:id/cancel",
  requireAuth,
  requireRoles("patient", "receptionist", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "Appointment ID is invalid.");
    const result = await pool.query(
      `UPDATE appointments
          SET status = 'cancelled'
        WHERE id = $1
          AND status IN ('scheduled', 'checked_in')
          AND ($2::uuid IS NULL OR patient_id = $2)
        RETURNING id, status`,
      [id.data, req.user!.role === "patient" ? req.user!.patientId : null],
    );
    if (result.rowCount !== 1) throw new AppError(404, "APPOINTMENT_NOT_FOUND", "Appointment could not be cancelled.");
    res.json({ data: result.rows[0] });
  },
);

router.patch(
  "/appointments/:id/check-in",
  requireAuth,
  requireRoles("receptionist", "nurse", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "Appointment ID is invalid.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const updated = await client.query(
        `UPDATE appointments SET status = 'checked_in'
          WHERE id = $1 AND status = 'scheduled'
          RETURNING id, patient_id AS "patientId", status`,
        [id.data],
      );
      if (updated.rowCount !== 1) throw new AppError(409, "INVALID_APPOINTMENT_STATE", "Only scheduled appointments can be checked in.");
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: updated.rows[0].patientId,
        action: "appointment.check_in",
        resourceType: "appointment",
        resourceId: id.data,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.json({ data: updated.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get("/encounters", requireAuth, async (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  if (!["patient", "doctor", "nurse", "administrator"].includes(user.role)) {
    throw new AppError(403, "FORBIDDEN", "You do not have permission to view encounters.");
  }
  let filter = "";
  const values: unknown[] = [];
  if (user.role === "patient") {
    filter = "WHERE e.patient_id = $1";
    values.push(user.patientId);
  } else if (user.role !== "administrator") {
    filter = `WHERE e.provider_id = $1
      AND EXISTS (
        SELECT 1 FROM consent_records c
         WHERE c.patient_id = e.patient_id
           AND c.purpose = 'care'
           AND c.status = 'granted'
           AND c.recorded_at = (
             SELECT max(latest.recorded_at) FROM consent_records latest
              WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
           )
      )`;
    values.push(user.staffId);
  }
  const result = await pool.query(
    `SELECT e.id, e.patient_id AS "patientId", e.provider_id AS "providerId",
            e.status, e.created_at AS "createdAt"
       FROM encounters e ${filter}
      ORDER BY e.created_at DESC LIMIT 100`,
    values,
  );
  res.json({ data: result.rows });
});

router.get(
  "/diagnoses",
  requireAuth,
  requireRoles("patient", "doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const values: unknown[] = [];
    let where = "";
    if (req.user!.role === "patient") {
      values.push(req.user!.patientId);
      where = "WHERE e.patient_id = $1";
    } else if (req.user!.role === "doctor") {
      values.push(req.user!.staffId);
      where = `WHERE e.provider_id = $1 AND EXISTS (
        SELECT 1 FROM consent_records c
         WHERE c.patient_id = e.patient_id AND c.purpose = 'care' AND c.status = 'granted'
           AND c.recorded_at = (
             SELECT max(latest.recorded_at) FROM consent_records latest
              WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
           )
      )`;
    }
    const result = await pool.query(
      `SELECT d.id, e.patient_id AS "patientId", d.code, d.display, d.created_at AS "createdAt"
         FROM diagnoses d JOIN encounters e ON e.id = d.encounter_id
         ${where}
        ORDER BY d.created_at DESC LIMIT 100`,
      values,
    );
    res.json({ data: result.rows });
  },
);

router.get(
  "/medication-orders",
  requireAuth,
  requireRoles("patient", "doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const values: unknown[] = [];
    let where = "";
    if (req.user!.role === "patient") {
      values.push(req.user!.patientId);
      where = "WHERE mo.patient_id = $1";
    } else if (req.user!.role === "doctor") {
      values.push(req.user!.staffId);
      where = `WHERE mo.prescribed_by = $1 AND EXISTS (
        SELECT 1 FROM consent_records c
         WHERE c.patient_id = mo.patient_id AND c.purpose = 'care' AND c.status = 'granted'
           AND c.recorded_at = (
             SELECT max(latest.recorded_at) FROM consent_records latest
              WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
           )
      )`;
    }
    const result = await pool.query(
      `SELECT mo.id, mo.patient_id AS "patientId", mo.medication, mo.instructions,
              mo.status, mo.created_at AS "createdAt"
         FROM medication_orders mo ${where}
        ORDER BY mo.created_at DESC LIMIT 100`,
      values,
    );
    res.json({ data: result.rows });
  },
);

router.post(
  "/encounters",
  requireAuth,
  requireRoles("doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      appointmentId: z.string().uuid(),
      notes: z.string().trim().max(4000).default(""),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Encounter details are invalid.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const appointment = await client.query(
        `SELECT id, patient_id, provider_id, status FROM appointments WHERE id = $1 FOR UPDATE`,
        [body.data.appointmentId],
      );
      const row = appointment.rows[0];
      if (!row || !["checked_in", "in_progress"].includes(row.status)) {
        throw new AppError(409, "APPOINTMENT_NOT_READY", "A checked-in appointment is required to start an encounter.");
      }
      if (req.user!.role === "doctor" && row.provider_id !== req.user!.staffId) {
        throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not the provider for this appointment.");
      }
      const encounter = await client.query(
        `INSERT INTO encounters (appointment_id, patient_id, provider_id, status, notes)
         VALUES ($1, $2, $3, 'in_progress', $4)
         RETURNING id, patient_id AS "patientId", provider_id AS "providerId", status`,
        [row.id, row.patient_id, row.provider_id, body.data.notes],
      );
      await client.query(
        "UPDATE appointments SET status = 'in_progress' WHERE id = $1",
        [row.id],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "encounter.create",
        resourceType: "encounter",
        resourceId: encounter.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: encounter.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "ENCOUNTER_EXISTS", "An encounter already exists for this appointment.");
      }
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/diagnoses",
  requireAuth,
  requireRoles("doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      encounterId: z.string().uuid(),
      code: z.string().trim().min(1).max(32).regex(/^[A-Za-z0-9.-]+$/),
      display: z.string().trim().min(1).max(200),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Diagnosis details are invalid.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const encounter = await client.query(
        "SELECT id, patient_id, provider_id, status FROM encounters WHERE id = $1 FOR UPDATE",
        [body.data.encounterId],
      );
      const row = encounter.rows[0];
      if (!row || row.status !== "in_progress") throw new AppError(409, "ENCOUNTER_NOT_ACTIVE", "An active encounter is required.");
      if (req.user!.role === "doctor") {
        if (row.provider_id !== req.user!.staffId) throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not the encounter provider.");
        await requirePatientAccess(client, req.user!, row.patient_id);
      }
      const diagnosis = await client.query(
        `INSERT INTO diagnoses (encounter_id, code, display)
         VALUES ($1, $2, $3)
         RETURNING id, encounter_id AS "encounterId", code, display, created_at AS "createdAt"`,
        [row.id, body.data.code, body.data.display],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "diagnosis.create",
        resourceType: "diagnosis",
        resourceId: diagnosis.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: diagnosis.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/medication-orders",
  requireAuth,
  requireRoles("doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      encounterId: z.string().uuid(),
      medication: z.string().trim().min(1).max(160),
      instructions: z.string().trim().min(1).max(500),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Medication order details are invalid.");
    if (!req.user!.staffId && req.user!.role !== "administrator") {
      throw new AppError(403, "FORBIDDEN", "A clinician identity is required.");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const encounter = await client.query(
        "SELECT id, patient_id, provider_id, status FROM encounters WHERE id = $1 FOR UPDATE",
        [body.data.encounterId],
      );
      const row = encounter.rows[0];
      if (!row || row.status !== "in_progress") throw new AppError(409, "ENCOUNTER_NOT_ACTIVE", "An active encounter is required.");
      if (req.user!.role === "doctor") {
        if (row.provider_id !== req.user!.staffId) throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not the encounter provider.");
        await requirePatientAccess(client, req.user!, row.patient_id);
      }
      const order = await client.query(
        `INSERT INTO medication_orders
          (encounter_id, patient_id, prescribed_by, medication, instructions)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, encounter_id AS "encounterId", patient_id AS "patientId",
                   medication, instructions, status, created_at AS "createdAt"`,
        [row.id, row.patient_id, row.provider_id, body.data.medication, body.data.instructions],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "medication_order.create",
        resourceType: "medication_order",
        resourceId: order.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: order.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/lab-orders",
  requireAuth,
  requireRoles("doctor", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      encounterId: z.string().uuid(),
      assignedTo: z.string().uuid(),
      testName: z.string().trim().min(1).max(160),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Lab order details are invalid.");
    if (!req.user!.staffId && req.user!.role !== "administrator") {
      throw new AppError(403, "FORBIDDEN", "A clinician identity is required.");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const encounter = await client.query(
        "SELECT id, patient_id, provider_id, status FROM encounters WHERE id = $1 FOR UPDATE",
        [body.data.encounterId],
      );
      const row = encounter.rows[0];
      if (!row || row.status !== "in_progress") throw new AppError(409, "ENCOUNTER_NOT_ACTIVE", "An active encounter is required.");
      if (req.user!.role === "doctor") {
        if (row.provider_id !== req.user!.staffId) throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not the encounter provider.");
        await requirePatientAccess(client, req.user!, row.patient_id);
      }
      const labStaff = await client.query(
        "SELECT id FROM staff WHERE id = $1 AND role = 'lab_technician'",
        [body.data.assignedTo],
      );
      if (!labStaff.rowCount) throw new AppError(400, "INVALID_LAB_TECHNICIAN", "Choose an active laboratory technician.");
      const order = await client.query(
        `INSERT INTO lab_orders (encounter_id, patient_id, ordered_by, assigned_to, test_name)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id, patient_id AS "patientId", assigned_to AS "assignedTo", test_name AS "testName", status`,
        [row.id, row.patient_id, row.provider_id, body.data.assignedTo, body.data.testName],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "lab_order.create",
        resourceType: "lab_order",
        resourceId: order.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: order.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/consents",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      patientId: z.string().uuid(),
      purpose: z.enum(["care", "research", "notifications", "data_exchange"]),
      status: z.enum(["granted", "revoked"]),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Consent details are invalid.");
    if (req.user!.role !== "administrator" &&
        !(req.user!.role === "patient" && req.user!.patientId === body.data.patientId)) {
      throw new AppError(403, "FORBIDDEN", "Only the patient or an administrator can record consent.");
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO consent_records (patient_id, purpose, status, recorded_by)
         VALUES ($1, $2, $3, $4)
         RETURNING id, patient_id AS "patientId", purpose, status, recorded_at AS "recordedAt"`,
        [body.data.patientId, body.data.purpose, body.data.status, req.user!.id],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: body.data.patientId,
        action: `consent.${body.data.status}`,
        resourceType: "consent",
        resourceId: result.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: result.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get(
  "/lab-orders",
  requireAuth,
  requireRoles("patient", "doctor", "nurse", "lab_technician", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const values: unknown[] = [];
    let where = "";
    if (req.user!.role === "patient") {
      values.push(req.user!.patientId);
      where = "WHERE lo.patient_id = $1";
    } else if (req.user!.role === "lab_technician") {
      values.push(req.user!.staffId);
      where = "WHERE lo.assigned_to = $1";
    } else if (req.user!.role !== "administrator") {
      values.push(req.user!.staffId);
      where = `WHERE lo.patient_id IN (
        SELECT a.patient_id FROM appointments a
        JOIN consent_records c ON c.patient_id = a.patient_id AND c.purpose = 'care' AND c.status = 'granted'
        WHERE a.provider_id = $1 AND c.recorded_at = (
          SELECT max(latest.recorded_at) FROM consent_records latest
           WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
        )
      )`;
    }
    const result = await pool.query(
      `SELECT lo.id, lo.patient_id AS "patientId", lo.test_name AS "testName", lo.status,
              lo.created_at AS "createdAt"
         FROM lab_orders lo ${where}
        ORDER BY lo.created_at DESC LIMIT 100`,
      values,
    );
    res.json({ data: result.rows });
  },
);

router.get(
  "/lab-results",
  requireAuth,
  requireRoles("patient", "doctor", "nurse", "lab_technician", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const values: unknown[] = [];
    let where = "";
    if (req.user!.role === "patient") {
      values.push(req.user!.patientId);
      where = "WHERE lr.patient_id = $1";
    } else if (req.user!.role === "lab_technician") {
      values.push(req.user!.staffId);
      where = "WHERE lo.assigned_to = $1";
    } else if (req.user!.role !== "administrator") {
      values.push(req.user!.staffId);
      where = `WHERE EXISTS (
        SELECT 1 FROM appointments a
        JOIN consent_records c ON c.patient_id = a.patient_id AND c.purpose = 'care' AND c.status = 'granted'
        WHERE a.patient_id = lr.patient_id AND a.provider_id = $1 AND c.recorded_at = (
          SELECT max(latest.recorded_at) FROM consent_records latest
           WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
        )
      )`;
    }
    const result = await pool.query(
      `SELECT lr.id, lr.order_id AS "orderId", lr.patient_id AS "patientId",
              lr.value, lr.unit, lr.reference_range AS "referenceRange",
              lr.resulted_at AS "resultedAt"
         FROM lab_results lr JOIN lab_orders lo ON lo.id = lr.order_id
         ${where}
        ORDER BY lr.resulted_at DESC LIMIT 100`,
      values,
    );
    res.json({ data: result.rows });
  },
);

router.post(
  "/lab-orders/:id/results",
  requireAuth,
  requireRoles("lab_technician", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const orderId = z.string().uuid().safeParse(req.params.id);
    const body = z.object({
      value: z.string().trim().min(1).max(120),
      unit: z.string().trim().min(1).max(32),
      referenceRange: z.string().trim().max(64).nullable().default(null),
    }).safeParse(req.body);
    if (!orderId.success || !body.success) throw new AppError(400, "VALIDATION_ERROR", "Lab result details are invalid.");
    if (!req.user!.staffId) throw new AppError(403, "FORBIDDEN", "A staff identity is required.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const order = await client.query(
        `SELECT id, patient_id FROM lab_orders
          WHERE id = $1 AND status <> 'cancelled'
            AND ($2::uuid IS NULL OR assigned_to = $2)
          FOR UPDATE`,
        [orderId.data, req.user!.role === "administrator" ? null : req.user!.staffId],
      );
      if (!order.rows[0]) throw new AppError(404, "LAB_ORDER_NOT_FOUND", "Active lab order was not found.");
      const inserted = await client.query(
        `INSERT INTO lab_results (order_id, patient_id, value, unit, reference_range, resulted_by)
         VALUES ($1, $2, $3, $4, $5, $6)
         RETURNING id, order_id AS "orderId", patient_id AS "patientId", value, unit, reference_range AS "referenceRange"`,
        [
          orderId.data,
          order.rows[0].patient_id,
          body.data.value,
          body.data.unit,
          body.data.referenceRange,
          req.user!.staffId,
        ],
      );
      await client.query("UPDATE lab_orders SET status = 'resulted' WHERE id = $1", [orderId.data]);
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: order.rows[0].patient_id,
        action: "lab_result.create",
        resourceType: "lab_result",
        resourceId: inserted.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: inserted.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
        throw new AppError(409, "RESULT_ALREADY_EXISTS", "A result has already been recorded for this order.");
      }
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get(
  "/invoices",
  requireAuth,
  requireRoles("patient", "billing_officer", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const values: unknown[] = [];
    let where = "";
    if (req.user!.role === "patient") {
      values.push(req.user!.patientId);
      where = "WHERE patient_id = $1";
    }
    const result = await pool.query(
      `SELECT id, patient_id AS "patientId", amount_cents AS "amountCents", currency, status, created_at AS "createdAt"
         FROM invoices ${where} ORDER BY created_at DESC LIMIT 100`,
      values,
    );
    res.json({ data: result.rows });
  },
);

router.post(
  "/invoices",
  requireAuth,
  requireRoles("billing_officer", "administrator"),
  async (req: AuthenticatedRequest, res) => {
    const body = z.object({
      patientId: z.string().uuid(),
      encounterId: z.string().uuid().nullable().default(null),
      amountCents: z.number().int().min(0).max(100_000_000),
      currency: z.string().length(3).transform((value) => value.toUpperCase()).default("USD"),
    }).safeParse(req.body);
    if (!body.success) throw new AppError(400, "VALIDATION_ERROR", "Invoice details are invalid.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const invoice = await client.query(
        `INSERT INTO invoices (patient_id, encounter_id, amount_cents, currency)
         VALUES ($1, $2, $3, $4)
         RETURNING id, patient_id AS "patientId", encounter_id AS "encounterId",
                   amount_cents AS "amountCents", currency, status`,
        [body.data.patientId, body.data.encounterId, body.data.amountCents, body.data.currency],
      );
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: body.data.patientId,
        action: "invoice.create",
        resourceType: "invoice",
        resourceId: invoice.rows[0].id,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.status(201).json({ data: invoice.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.get(
  "/audit-events",
  requireAuth,
  requireRoles("administrator"),
  async (_req, res) => {
    const result = await pool.query(
      `SELECT id, request_id AS "requestId", actor_id AS "actorId", patient_id AS "patientId",
              action, resource_type AS "resourceType", resource_id AS "resourceId", outcome,
              occurred_at AS "occurredAt"
         FROM audit_events ORDER BY occurred_at DESC LIMIT 100`,
    );
    res.json({ data: result.rows });
  },
);

router.post(
  "/notification-jobs/:id/retry",
  requireAuth,
  requireRoles("administrator"),
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "Notification job ID is invalid.");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        `UPDATE notification_jobs SET status = 'queued', updated_at = now()
          WHERE id = $1 AND status = 'failed'
          RETURNING id, kind, status, attempts`,
        [id.data],
      );
      if (!result.rowCount) throw new AppError(409, "JOB_NOT_RETRYABLE", "Only failed notification jobs can be retried.");
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        action: "notification_job.retry",
        resourceType: "notification_job",
        resourceId: id.data,
        outcome: "success",
      });
      await client.query("COMMIT");
      return res.json({ data: result.rows[0] });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
);

router.post(
  "/reports/:report",
  requireAuth,
  requireRoles("doctor", "administrator"),
  async (req, res) => {
    const report = z.enum(["utilization", "wait-times", "lab-turnaround", "population"]).safeParse(req.params.report);
    if (!report.success) throw new AppError(404, "REPORT_NOT_FOUND", "The requested report is not available.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3_000);
    try {
      const response = await fetch(`${config.ANALYTICS_BASE_URL}/v1/reports/${report.data}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(req.body),
        signal: controller.signal,
      });
      const payload: unknown = await response.json();
      if (!response.ok) {
        return res.status(response.status === 422 ? 422 : 502).json({
          error: {
            code: response.status === 422 ? "ANALYTICS_VALIDATION_ERROR" : "ANALYTICS_UNAVAILABLE",
            message: response.status === 422 ? "Report input did not pass validation." : "The analytics service is unavailable.",
            requestId: req.requestId,
          },
        });
      }
      return res.json(payload);
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") {
        throw new AppError(504, "ANALYTICS_TIMEOUT", "The analytics service did not respond in time.");
      }
      throw new AppError(502, "ANALYTICS_UNAVAILABLE", "The analytics service is unavailable.");
    } finally {
      clearTimeout(timeout);
    }
  },
);

router.get(
  "/fhir/Patient/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const patientId = z.string().uuid().safeParse(req.params.id);
    if (!patientId.success) throw new AppError(400, "VALIDATION_ERROR", "FHIR patient ID is invalid.");
    const client = await pool.connect();
    try {
      await requirePatientAccess(client, req.user!, patientId.data);
      const patient = await client.query(
        `SELECT id, medical_record_number, first_name, last_name, date_of_birth FROM patients WHERE id = $1`,
        [patientId.data],
      );
      if (!patient.rows[0]) throw new AppError(404, "PATIENT_NOT_FOUND", "Patient record was not found.");
      const row = patient.rows[0];
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: patientId.data,
        action: "fhir.patient.read",
        resourceType: "Patient",
        resourceId: patientId.data,
        outcome: "success",
      });
      res.type("application/fhir+json").json({
        resourceType: "Patient",
        id: row.id,
        identifier: [{ system: "https://medicore.example/mrn", value: row.medical_record_number }],
        name: [{ use: "official", family: row.last_name, given: [row.first_name] }],
        birthDate: new Date(row.date_of_birth).toISOString().slice(0, 10),
      });
    } finally {
      client.release();
    }
  },
);

router.get(
  "/fhir/Appointment/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "FHIR appointment ID is invalid.");
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT a.id, a.patient_id, a.provider_id, a.starts_at, a.ends_at, a.status,
                p.first_name, p.last_name
           FROM appointments a JOIN patients p ON p.id = a.patient_id
          WHERE a.id = $1`,
        [id.data],
      );
      const row = result.rows[0];
      if (!row) throw new AppError(404, "APPOINTMENT_NOT_FOUND", "Appointment was not found.");
      await requirePatientAccess(client, req.user!, row.patient_id);
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "fhir.appointment.read",
        resourceType: "Appointment",
        resourceId: row.id,
        outcome: "success",
      });
      res.type("application/fhir+json").json({
        resourceType: "Appointment",
        id: row.id,
        status: row.status === "checked_in" ? "arrived" :
          row.status === "completed" ? "fulfilled" :
            row.status === "cancelled" ? "cancelled" : "booked",
        start: new Date(row.starts_at).toISOString(),
        end: new Date(row.ends_at).toISOString(),
        participant: [
          { actor: { reference: `Patient/${row.patient_id}`, display: `${row.first_name} ${row.last_name}` }, status: "accepted" },
          { actor: { reference: `Practitioner/${row.provider_id}` }, status: "accepted" },
        ],
      });
    } finally {
      client.release();
    }
  },
);

router.get(
  "/fhir/Encounter/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "FHIR encounter ID is invalid.");
    const client = await pool.connect();
    try {
      const result = await client.query(
        "SELECT id, patient_id, provider_id, status, created_at FROM encounters WHERE id = $1",
        [id.data],
      );
      const row = result.rows[0];
      if (!row) throw new AppError(404, "ENCOUNTER_NOT_FOUND", "Encounter was not found.");
      await requirePatientAccess(client, req.user!, row.patient_id);
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "fhir.encounter.read",
        resourceType: "Encounter",
        resourceId: row.id,
        outcome: "success",
      });
      res.type("application/fhir+json").json({
        resourceType: "Encounter",
        id: row.id,
        status: row.status === "in_progress" ? "in-progress" : row.status,
        subject: { reference: `Patient/${row.patient_id}` },
        participant: [{ individual: { reference: `Practitioner/${row.provider_id}` } }],
        period: { start: new Date(row.created_at).toISOString() },
      });
    } finally {
      client.release();
    }
  },
);

router.get(
  "/fhir/Observation/:id",
  requireAuth,
  async (req: AuthenticatedRequest, res) => {
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) throw new AppError(400, "VALIDATION_ERROR", "FHIR observation ID is invalid.");
    const client = await pool.connect();
    try {
      const result = await client.query(
        `SELECT lr.id, lr.patient_id, lr.value, lr.unit, lr.resulted_at, lo.assigned_to
           FROM lab_results lr JOIN lab_orders lo ON lo.id = lr.order_id
          WHERE lr.id = $1`,
        [id.data],
      );
      const row = result.rows[0];
      if (!row) throw new AppError(404, "OBSERVATION_NOT_FOUND", "Observation was not found.");
      if (req.user!.role === "lab_technician") {
        if (row.assigned_to !== req.user!.staffId) {
          throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not assigned to this laboratory order.");
        }
      } else {
        await requirePatientAccess(client, req.user!, row.patient_id);
      }
      await writeAudit(client, {
        requestId: req.requestId,
        actorId: req.user!.id,
        patientId: row.patient_id,
        action: "fhir.observation.read",
        resourceType: "Observation",
        resourceId: row.id,
        outcome: "success",
      });
      res.type("application/fhir+json").json({
        resourceType: "Observation",
        id: row.id,
        status: "final",
        subject: { reference: `Patient/${row.patient_id}` },
        effectiveDateTime: new Date(row.resulted_at).toISOString(),
        valueString: `${row.value} ${row.unit}`,
      });
    } finally {
      client.release();
    }
  },
);

export function newRequestId(): string {
  return randomUUID();
}
