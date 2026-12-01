# Architecture and data ownership

```mermaid
flowchart LR
  Browser[Next.js App Router] -->|HTTPS / JSON, JWT| API[Express REST API]
  API -->|system of record| DB[(PostgreSQL)]
  API -->|transactional outbox| DB
  Worker[Notification worker] -->|retry-safe BullMQ jobs| Redis[(Redis)]
  Worker -->|sandbox status| DB
  API -->|aggregated synthetic events| Analytics[FastAPI analytics]
  API -->|sandbox/local FHIR| FHIR[FHIR R4 endpoint]
  API -->|sandbox adapter| Notify[Email/SMS provider]
```

## Boundaries

| Service | Owns | Does not own |
|---|---|---|
| Next.js | Accessible user workflows and presentation state | Authorization decisions or authoritative clinical data |
| Express | Identity, authorization, consent, patient/staff records, appointments, encounters, orders, billing, audit, FHIR exchange | Analytics aggregates |
| PostgreSQL | Authoritative normalized clinical and operational records | Session tokens or job execution |
| FastAPI | Deterministic operational metrics over validated, synthetic input | Patient identity, diagnoses, recommendations, or source-of-truth data |
| Redis | Ephemeral job queue/cache state | Durable healthcare records |

Express is the only service that reads and writes clinical records. Analytics receives bounded aggregate inputs rather than database credentials. Appointment booking is transactional and uses a PostgreSQL exclusion constraint on provider/time ranges to prevent concurrent overlapping bookings.

## Request path

1. The UI submits JSON to a versioned API route and includes the short-lived bearer access token.
2. Express validates request shape, authenticates the token, checks role and resource-level permissions, and assigns a request ID.
3. A service function executes the business transaction and appends an audit event without clinical values.
4. The API returns a consistent envelope. Expected errors use a safe code/message; unexpected errors are logged with the request ID and return a generic 500 response.

Appointment confirmation notifications use a PostgreSQL outbox row created in the same transaction as the appointment. A polling worker places those idempotent jobs in BullMQ. The bundled worker marks them `simulated`; it does not send email or SMS. Failed jobs have bounded retries and an administrator-only retry endpoint.

## ORM and migrations

The API uses PostgreSQL's `pg` query layer and checked-in SQL migrations under `api/db/migrations`. This keeps exclusion constraints, partial indexes, foreign-key behavior, and transaction boundaries explicit and reviewable. The migration runner records applied files and runs each migration in a transaction before the API container starts. Add schema changes as forward-only migration files.
