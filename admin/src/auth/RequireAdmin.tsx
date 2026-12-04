import type { ReactNode } from "react";
import { Navigate, useLocation } from "react-router";
import { Loading } from "../components/ui";
import { useAuth } from "./AuthContext";

/** Restoring → a spinner; signed out → /login (then back here); signed in (always an admin) → the page. */
export function RequireAdmin({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "restoring") {
    return (
      <main className="login">
        <Loading label="Restoring your session…" />
      </main>
    );
  }
  if (status === "signedOut") return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return <>{children}</>;
}
