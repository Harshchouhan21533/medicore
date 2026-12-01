# Security and operations runbook

## Local safety

- Use synthetic data only. The development seed is not suitable for production.
- Keep `.env` out of source control; configure production secrets through the hosting provider.
- Set a unique random JWT secret (32+ characters), use HTTPS in deployed environments, and rotate credentials after suspected exposure.
- PostgreSQL and Redis are private Compose services and have no published host ports.

## Health and observability

- API liveness: `GET /health/live`; readiness includes database connectivity at `GET /health/ready`.
- Analytics: `GET /health`.
- Express attaches a request ID to every response and emits structured request logs. Never include request bodies or clinical values in logs.
- Use the request ID to correlate an incident across service logs. Configure log retention and alerting in the deployment platform.

## Backup and restore

Compose volumes persist local development data but are not backups. For an actual deployment, configure encrypted, access-controlled database snapshots, retention, alerting, and a documented restore test. Record the timestamp, snapshot identifier, restore target, integrity checks, and recovery time in a separate evidence log. Never state a backup is valid until a restore has been verified.

## Incident response

1. **Unauthorized record access:** preserve request IDs and audit events, revoke the affected session, restrict access if needed, determine the resource boundary failure, and add a regression test.
2. **Appointment collision:** inspect provider/time/resource constraints and transaction errors; do not resolve by overwriting an appointment.
3. **Delayed notification:** inspect retry counts and idempotency key, confirm provider status, then replay only idempotent jobs.
4. **Database outage:** check readiness and database health, preserve logs, restore service before replaying safe jobs, and validate data integrity.
5. **Incorrect lab association:** stop downstream release, quarantine the synthetic result, inspect order/patient foreign keys and audit trail, then correct through a traceable transaction. Do not silently reassign records.

Document incident timeline, impact, root cause, remediation, regression evidence, and follow-up controls. No operational contacts are embedded; add organization-approved contacts during deployment.
