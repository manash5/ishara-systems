import { ApiError } from "../api/client";

export function isForbidden(err: unknown) {
  return err instanceof ApiError && err.status === 403;
}

export const fmtDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";
export const fmtDateTime = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const fmtNum = (n: number) => n.toLocaleString();

export function errorMessage(err: unknown) {
  return err instanceof Error ? err.message : "Something went wrong.";
}
