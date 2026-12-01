import { z } from "zod";

const configSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  ANALYTICS_BASE_URL: z.string().url().default("http://localhost:8000"),
  JWT_SECRET: z.string().min(32),
  JWT_ISSUER: z.string().default("medicore-api"),
  JWT_AUDIENCE: z.string().default("medicore-web"),
  ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(5).max(60).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  FRONTEND_ORIGIN: z.string().url().default("http://localhost:3000"),
  LOG_LEVEL: z.string().default("info"),
});

export const config = configSchema.parse(process.env);
