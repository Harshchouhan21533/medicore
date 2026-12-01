# Express API

The API owns authentication, access control, and all writes to clinical/administrative records. Set the environment variables in the repository `.env.example` before starting.

Run `npm run migrate -w api` to apply checked-in SQL migrations, `npm run dev -w api` for development, `npm run test -w api` for tests, `npm run build -w api` for a production build, and `npm run seed -w api` only against a local synthetic-data database.

Development demo logins are seeded only when `NODE_ENV` is not `production`:

| Role | Email | Password |
|---|---|---|
| Administrator | admin@medicore.test | DemoPass123! |
| Doctor | doctor@medicore.test | DemoPass123! |
| Patient | patient@medicore.test | DemoPass123! |
| Receptionist | frontdesk@medicore.test | DemoPass123! |
| Lab technician | lab@medicore.test | DemoPass123! |
| Billing officer | billing@medicore.test | DemoPass123! |

These are public synthetic demo credentials. Never reuse them in a deployed environment.
