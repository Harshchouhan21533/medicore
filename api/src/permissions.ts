import type { PoolClient } from "pg";
import type { AuthUser } from "./types.js";
import { AppError } from "./errors.js";

export async function canAccessPatient(
  client: PoolClient,
  actor: AuthUser,
  patientId: string,
  purpose = "care",
): Promise<boolean> {
  if (actor.role === "administrator") return true;
  if (actor.role === "patient") return actor.patientId === patientId;
  if (!["doctor", "nurse", "lab_technician"].includes(actor.role) || !actor.staffId) return false;

  const access = await client.query(
    `SELECT 1
       FROM appointments a
       JOIN consent_records c ON c.patient_id = a.patient_id
      WHERE a.patient_id = $1
        AND a.provider_id = $2
        AND a.status IN ('scheduled', 'checked_in', 'in_progress', 'completed')
        AND c.purpose = $3
        AND c.status = 'granted'
        AND c.recorded_at = (
          SELECT max(latest.recorded_at)
            FROM consent_records latest
           WHERE latest.patient_id = c.patient_id AND latest.purpose = c.purpose
        )
      LIMIT 1`,
    [patientId, actor.staffId, purpose],
  );
  return access.rowCount === 1;
}

export async function requirePatientAccess(
  client: PoolClient,
  actor: AuthUser,
  patientId: string,
  purpose?: string,
): Promise<void> {
  if (!(await canAccessPatient(client, actor, patientId, purpose))) {
    throw new AppError(403, "RECORD_ACCESS_DENIED", "You are not authorized to access this patient record.");
  }
}
