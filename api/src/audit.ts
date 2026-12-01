import type { PoolClient } from "pg";

export interface AuditInput {
  requestId: string;
  actorId: string | null;
  patientId?: string | null;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  outcome: "success" | "denied" | "failure";
}

export async function writeAudit(client: PoolClient, event: AuditInput): Promise<void> {
  await client.query(
    `INSERT INTO audit_events
      (request_id, actor_id, patient_id, action, resource_type, resource_id, outcome)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      event.requestId,
      event.actorId,
      event.patientId ?? null,
      event.action,
      event.resourceType,
      event.resourceId ?? null,
      event.outcome,
    ],
  );
}
