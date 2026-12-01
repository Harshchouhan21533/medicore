# Assessment coverage and delivery status

This is a working educational foundation, not a claim that every assessment is already complete. Check the latest CI run and tests before presenting functionality. The table distinguishes implemented local behavior from integrations that need credentials or additional review.

| # | Assessment | Current implementation / evidence |
|---|---|---|
| 01 | Role-based frontend | Responsive role-aware workspace shell; API RBAC is authoritative |
| 02 | Hospital APIs | Versioned Express modules for core clinical/operational records |
| 03 | Relational database | PostgreSQL DDL, foreign keys, constraints, indexes, synthetic seed |
| 04 | Clinical data security | JWT, RBAC, record checks, consent gates, audit events |
| 05 | Python processing | Pydantic-validated synthetic lab/appointment report processing |
| 06 | FastAPI analytics | Operational utilization/turnaround aggregate endpoints; no clinical advice |
| 07 | Workflow engine | Appointment overlap protection, state validation, cancellation |
| 08 | Interoperability | FHIR R4 resource mapping and local sandbox adapter; external sandbox not configured |
| 09 | Docker environment | Compose services, private DB/Redis, health checks, persistent volumes |
| 10 | Git/change review | CI and branch-protection guidance; review enforcement is repository-owner configuration |
| 11 | CI/CD | Node/Python quality workflow; staging deployment intentionally awaits hosting secrets |
| 12 | Privacy/workflow tests | Authorization, validation, appointment-conflict, and failure-path tests |
| 13 | API documentation | OpenAPI and Postman starter collection |
| 14 | Secure deployment | Deployment, TLS, backup/restore, and monitoring runbook; no live host configured |
| 15 | Incident simulation | Incident playbooks and audit/health evidence; perform exercises before claiming completion |

## Explicitly not represented as complete

- A live cloud deployment, domain, TLS certificate, production monitoring, or verified restore drill.
- External FHIR, email, SMS, payment, insurance, or identity-provider integration.
- Legal or regulatory compliance, clinical validation, real patient use, or a full penetration test.
- Protected branch rules/reviewer enforcement (these are configured in GitHub repository settings).

The acceptance evidence should be extended as each item is implemented and demonstrated. Do not use screenshots of seeded data as proof of external integration or production deployment.
