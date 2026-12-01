import type { NextFunction, Response } from "express";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { config } from "./config.js";
import { AppError } from "./errors.js";
import { pool } from "./db.js";
import type { AuthenticatedRequest, AuthUser, Role } from "./types.js";

const tokenPayloadSchema = z.object({
  sub: z.string().uuid(),
  sid: z.string().uuid(),
  role: z.enum(["patient", "receptionist", "doctor", "nurse", "lab_technician", "billing_officer", "administrator"]),
  patientId: z.string().uuid().nullable(),
  staffId: z.string().uuid().nullable(),
  email: z.string().email(),
});

export function issueAccessToken(user: AuthUser, sessionId: string): string {
  return jwt.sign(
    {
      role: user.role,
      patientId: user.patientId,
      staffId: user.staffId,
      email: user.email,
      sid: sessionId,
    },
    config.JWT_SECRET,
    {
      algorithm: "HS256",
      subject: user.id,
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
      expiresIn: `${config.ACCESS_TOKEN_TTL_MINUTES}m`,
    },
  );
}

export async function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  const [scheme, token] = (req.header("authorization") ?? "").split(" ");
  if (scheme !== "Bearer" || !token) {
    next(new AppError(401, "AUTH_REQUIRED", "Authentication is required."));
    return;
  }
  let payload: z.infer<typeof tokenPayloadSchema>;
  try {
    const decoded = jwt.verify(token, config.JWT_SECRET, {
      algorithms: ["HS256"],
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
    });
    payload = tokenPayloadSchema.parse(decoded);
  } catch {
    next(new AppError(401, "INVALID_TOKEN", "The access token is invalid or expired."));
    return;
  }
  const session = await pool.query(
    `SELECT 1 FROM user_sessions
      WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL AND expires_at > now()`,
    [payload.sid, payload.sub],
  );
  if (session.rowCount !== 1) {
    next(new AppError(401, "SESSION_REVOKED", "The session is invalid or has been revoked."));
    return;
  }
  req.user = {
    id: payload.sub,
    role: payload.role,
    patientId: payload.patientId,
    staffId: payload.staffId,
    email: payload.email,
  };
  next();
}

export function requireRoles(...allowed: Role[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user || !allowed.includes(req.user.role)) {
      next(new AppError(403, "FORBIDDEN", "You do not have permission to perform this action."));
      return;
    }
    next();
  };
}
