import bcrypt from "bcryptjs";
import { pool } from "./db.js";
import { config } from "./config.js";

if (config.NODE_ENV === "production") {
  throw new Error("Synthetic demo seeding is disabled in production.");
}

const demoUsers = [
  { role: "administrator", email: "admin@medicore.test", firstName: "Alex", lastName: "Morgan", dept: "Administration" },
  { role: "doctor", email: "doctor@medicore.test", firstName: "Maya", lastName: "Patel", dept: "Cardiology" },
  { role: "receptionist", email: "frontdesk@medicore.test", firstName: "Jordan", lastName: "Lee", dept: "Administration" },
  { role: "lab_technician", email: "lab@medicore.test", firstName: "Taylor", lastName: "Chen", dept: "Laboratory" },
  { role: "billing_officer", email: "billing@medicore.test", firstName: "Casey", lastName: "Rivera", dept: "Administration" },
  { role: "nurse", email: "nurse@medicore.test", firstName: "Sam", lastName: "Khan", dept: "Cardiology" },
] as const;

async function seed(): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const name of ["Administration", "Cardiology", "Laboratory", "Primary Care"]) {
      await client.query(
        "INSERT INTO departments (name) VALUES ($1) ON CONFLICT (name) DO NOTHING",
        [name],
      );
    }
    const patient = await client.query(
      `INSERT INTO patients (medical_record_number, first_name, last_name, date_of_birth, email, phone)
       VALUES ('SYN-0001', 'Avery', 'Johnson', '1988-04-12', 'avery.johnson@medicore.test', '+1-555-0101')
       ON CONFLICT (medical_record_number) DO UPDATE SET first_name = EXCLUDED.first_name
       RETURNING id`,
    );
    const patientId = patient.rows[0].id as string;
    const passwordHash = await bcrypt.hash("DemoPass123!", 12);

    for (const demo of demoUsers) {
      const department = await client.query("SELECT id FROM departments WHERE name = $1", [demo.dept]);
      const staff = await client.query(
        `INSERT INTO staff (first_name, last_name, role, department_id, email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (email) DO UPDATE SET role = EXCLUDED.role
         RETURNING id`,
        [demo.firstName, demo.lastName, demo.role, department.rows[0].id, demo.email],
      );
      await client.query(
        `INSERT INTO users (email, password_hash, role, staff_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = true`,
        [demo.email, passwordHash, demo.role, staff.rows[0].id],
      );
    }
    const patientUser = await client.query(
      `INSERT INTO users (email, password_hash, role, patient_id)
       VALUES ('patient@medicore.test', $1, 'patient', $2)
       ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, is_active = true
       RETURNING id`,
      [passwordHash, patientId],
    );
    const doctor = await client.query("SELECT id FROM staff WHERE email = 'doctor@medicore.test'");
    const labTechnician = await client.query("SELECT id FROM staff WHERE email = 'lab@medicore.test'");
    const card = await client.query("SELECT id FROM departments WHERE name = 'Cardiology'");
    for (let weekday = 1; weekday <= 5; weekday += 1) {
      await client.query(
        `INSERT INTO provider_schedules (provider_id, weekday, start_time, end_time, timezone)
         VALUES ($1, $2, '08:00', '17:00', 'UTC')
         ON CONFLICT (provider_id, weekday, start_time) DO NOTHING`,
        [doctor.rows[0].id, weekday],
      );
    }
    const appointment = await client.query(
      `INSERT INTO appointments
        (patient_id, provider_id, department_id, starts_at, ends_at, status, reason, created_by)
       VALUES ($1, $2, $3, date_trunc('day', now()) + interval '10 hours',
               date_trunc('day', now()) + interval '10 hours 30 minutes', 'scheduled',
               'Routine follow-up', $4)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [patientId, doctor.rows[0].id, card.rows[0].id, patientUser.rows[0].id],
    );
    await client.query(
      `INSERT INTO consent_records (patient_id, purpose, status, recorded_by)
       VALUES ($1, 'care', 'granted', $2)
       ON CONFLICT DO NOTHING`,
      [patientId, patientUser.rows[0].id],
    );
    if (appointment.rows[0]) {
      await client.query(
        `INSERT INTO lab_orders (patient_id, ordered_by, assigned_to, test_name)
         VALUES ($1, $2, $3, 'Complete blood count')`,
        [patientId, doctor.rows[0].id, labTechnician.rows[0].id],
      );
    }
    await client.query("COMMIT");
    console.info("Synthetic MediCore demo records are ready.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void seed();
