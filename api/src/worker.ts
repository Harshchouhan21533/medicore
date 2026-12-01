import { Queue, Worker, type Job } from "bullmq";
import IORedis from "ioredis";
import { pool } from "./db.js";
import { config } from "./config.js";

const queueName = "medicore-notifications";
const redis = new IORedis(config.REDIS_URL, { maxRetriesPerRequest: null });
const queue = new Queue(queueName, { connection: redis });
const worker = new Worker<{ outboxId: string }>(
  queueName,
  async (job: Job<{ outboxId: string }>) => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const current = await client.query(
        `UPDATE notification_jobs
            SET status = 'processing', attempts = attempts + 1, updated_at = now()
          WHERE id = $1 AND status IN ('queued', 'processing', 'failed')
          RETURNING id, kind`,
        [job.data.outboxId],
      );
      if (!current.rows[0]) {
        await client.query("COMMIT");
        return;
      }

      await client.query(
        "UPDATE notification_jobs SET status = 'simulated', updated_at = now() WHERE id = $1",
        [job.data.outboxId],
      );
      await client.query("COMMIT");
      console.info("Sandbox notification processed; no external message was sent.", {
        jobId: job.id,
        kind: current.rows[0].kind,
      });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  },
  { connection: redis, concurrency: 5 },
);

let stopping = false;

async function enqueueOutbox(): Promise<void> {
  const pending = await pool.query(
    `SELECT id, kind, attempts
       FROM notification_jobs
      WHERE status = 'queued'
         OR (status = 'processing' AND updated_at < now() - interval '5 minutes')
      ORDER BY created_at
      LIMIT 50`,
  );
  for (const row of pending.rows) {
    await queue.add(
      "notification",
      { outboxId: row.id },
      {
        jobId: `${row.id}-${row.attempts}`,
        attempts: 5,
        backoff: { type: "exponential", delay: 2_000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
  }
}

worker.on("failed", (job, error) => {
  if (!job || job.attemptsMade < (job.opts.attempts ?? 1)) return;
  void pool.query(
    "UPDATE notification_jobs SET status = 'failed', updated_at = now() WHERE id = $1",
    [job.data.outboxId],
  ).catch((dbError: unknown) => {
    console.error("Could not record terminal notification failure", {
      jobId: job.id,
      error: dbError instanceof Error ? dbError.message : "unknown database error",
    });
  });
  console.error("Notification job exhausted its retries", {
    jobId: job.id,
    error: error.message,
  });
});
worker.on("error", (error) => console.error("Notification worker error", error));

async function pollOutbox(): Promise<void> {
  while (!stopping) {
    try {
      await enqueueOutbox();
    } catch (error) {
      console.error("Notification outbox polling failed", error);
    }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
}

async function shutdown(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.info(`Notification worker received ${signal}; shutting down`);
  await worker.close();
  await queue.close();
  await redis.quit();
  await pool.end();
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
void pollOutbox();
