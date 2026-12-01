import type { Request } from "express";

export const roles = [
  "patient",
  "receptionist",
  "doctor",
  "nurse",
  "lab_technician",
  "billing_officer",
  "administrator",
] as const;

export type Role = (typeof roles)[number];

export interface AuthUser {
  id: string;
  role: Role;
  patientId: string | null;
  staffId: string | null;
  email: string;
}

declare module "express-serve-static-core" {
  interface Request {
    user?: AuthUser;
    requestId: string;
  }
}

export type AuthenticatedRequest = Request & {
  requestId: string;
};
