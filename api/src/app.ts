import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { config } from "./config.js";
import { AppError } from "./errors.js";
import { router } from "./routes.js";
import { checkDatabase } from "./db.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: config.FRONTEND_ORIGIN, credentials: true }));
app.use(cookieParser());
app.use(express.json({ limit: "1mb", strict: true }));
app.use((req, res, next) => {
  const supplied = req.header("x-request-id");
  const requestId = supplied && /^[A-Za-z0-9._-]{1,100}$/.test(supplied) ? supplied : randomUUID();
  (req as typeof req & { requestId: string }).requestId = requestId;
  res.setHeader("x-request-id", requestId);
  next();
});
app.use(pinoHttp({
  level: config.LOG_LEVEL,
  redact: ["req.headers.authorization", "req.headers.cookie"],
  serializers: {
    req: (req) => ({ method: req.method, url: req.url, id: req.id }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
}));

app.get("/health/live", (_req, res) => res.json({ status: "ok" }));
app.get("/health/ready", async (_req, res) => {
  try {
    await checkDatabase();
    res.json({ status: "ready", dependencies: { postgres: "ok" } });
  } catch {
    res.status(503).json({ status: "not_ready", dependencies: { postgres: "unavailable" } });
  }
});
app.use("/api/v1", router);
app.use((_req, _res, next) => next(new AppError(404, "NOT_FOUND", "The requested resource was not found.")));

const errorHandler: ErrorRequestHandler = async (error: unknown, req, res, _next) => {
  const requestId = (req as typeof req & { requestId?: string }).requestId;
  if (error instanceof AppError) {
    if (error.status === 403 && req.user) {
      try {
        await import("./db.js").then(({ pool }) =>
          pool.query(
            `INSERT INTO audit_events (request_id, actor_id, action, resource_type, outcome)
             VALUES ($1, $2, 'access.denied', $3, 'denied')`,
            [requestId, req.user?.id, req.baseUrl + req.path],
          ),
        );
      } catch (auditError) {
        req.log?.error({ err: auditError, requestId }, "Failed to write authorization audit event");
      }
    }
    res.status(error.status).json({
      error: { code: error.code, message: error.message, requestId },
    });
    return;
  }
  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({
      error: { code: "INVALID_JSON", message: "Request body must contain valid JSON.", requestId },
    });
    return;
  }
  req.log?.error({ err: error, requestId }, "Unhandled request failure");
  res.status(500).json({
    error: { code: "INTERNAL_ERROR", message: "An unexpected error occurred.", requestId },
  });
};
app.use(errorHandler);
