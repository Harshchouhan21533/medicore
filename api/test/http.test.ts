import { describe, expect, it } from "vitest";
import request from "supertest";
import { app } from "../src/app.js";

describe("HTTP boundaries", () => {
  it("reports liveness and attaches a correlation ID", async () => {
    const response = await request(app).get("/health/live");
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: "ok" });
    expect(response.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects protected reads without an access token", async () => {
    const response = await request(app).get("/api/v1/appointments");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("AUTH_REQUIRED");
    expect(response.body.error.message).not.toContain("stack");
  });

  it("rejects malformed login input before database access", async () => {
    const response = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "not-an-email", password: "tiny" });
    expect(response.status).toBe(400);
    expect(response.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("returns a safe not-found envelope", async () => {
    const response = await request(app).get("/does-not-exist");
    expect(response.status).toBe(404);
    expect(response.body.error.code).toBe("NOT_FOUND");
  });
});
