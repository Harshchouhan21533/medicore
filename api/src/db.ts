import pg from "pg";
import { config } from "./config.js";

export const pool = new pg.Pool({
  connectionString: config.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 3_000,
  application_name: "medicore-api",
});

export async function checkDatabase(): Promise<void> {
  await pool.query("SELECT 1");
}
