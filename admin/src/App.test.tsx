import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppRoutes } from "./App";
import { tokens } from "./api/client";
import { AuthProvider } from "./auth/AuthContext";
import { NOT_ADMIN } from "./auth/messages";
import { adminSession, fail, mockFetch, ok } from "./test/fetch-mock";

function renderAt(path: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <MemoryRouter initialEntries={[path]}>
          <AppRoutes />
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
}

const users = [
  {
    id: "u1",
    email: "asha@ishara.test",
    displayName: "Asha",
    role: "learner",
    joinedAt: "2026-11-01T00:00:00.000Z",
    suspended: false,
    onboardingDone: true,
    totalXp: 120,
    currentStreak: 3,
    lastLessonDate: "2026-12-03",
  },
  {
    id: "u2",
    email: "bikash@ishara.test",
    displayName: "Bikash",
    role: "admin",
    joinedAt: "2026-11-02T00:00:00.000Z",
    suspended: true,
    onboardingDone: true,
    totalXp: 0,
    currentStreak: 0,
    lastLessonDate: null,
  },
];

describe("routing and the admin gate", () => {
  afterEach(() => {
    tokens.clear();
    vi.unstubAllGlobals();
  });

  it("signed out: a protected page sends you to sign-in", async () => {
    mockFetch(() => undefined);
    renderAt("/users");
    expect(await screen.findByRole("heading", { name: "Sign in" })).toBeInTheDocument();
  });

  it("refuses an account that isn't an admin and revokes its session", async () => {
    const logout = vi.fn();
    mockFetch((url) => {
      if (url.endsWith("/auth/login")) return ok({ ...adminSession(1), user: { ...adminSession(1).user, role: "learner" } });
      if (url.endsWith("/auth/logout")) {
        logout();
        return ok(null);
      }
      return undefined;
    });
    renderAt("/login");
    await userEvent.type(screen.getByLabelText("Email"), "learner@ishara.test");
    await userEvent.type(screen.getByLabelText("Password"), "password1");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(NOT_ADMIN);
    expect(logout).toHaveBeenCalled();
    expect(tokens.refresh).toBeNull();
  });

  it("shows the API's message for a wrong password", async () => {
    mockFetch((url) => (url.endsWith("/auth/login") ? fail(401, "Wrong email or password.") : undefined));
    renderAt("/login");
    await userEvent.type(screen.getByLabelText("Email"), "a@b.c");
    await userEvent.type(screen.getByLabelText("Password"), "nope");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Wrong email or password.");
  });

  it("an admin signs in and lands on the page they asked for, with the user list", async () => {
    const seen: string[] = [];
    mockFetch((url) => {
      seen.push(url);
      if (url.endsWith("/auth/login")) return ok(adminSession(1));
      if (url.includes("/admin/users")) return ok(users, { page: 1, limit: 20, total: 2, totalPages: 1 });
      return undefined;
    });
    renderAt("/users");
    await userEvent.type(await screen.findByLabelText("Email"), "admin@ishara.test");
    await userEvent.type(screen.getByLabelText("Password"), "password1");
    await userEvent.click(screen.getByRole("button", { name: "Sign in" }));

    expect(await screen.findByRole("heading", { name: "Users" })).toBeInTheDocument();
    expect(await screen.findByRole("link", { name: "Asha" })).toHaveAttribute("href", "/users/u1");
    expect(within(screen.getByRole("table")).getByText("Suspended")).toBeInTheDocument();
    expect(screen.getByText("2 users")).toBeInTheDocument();

    await userEvent.selectOptions(screen.getByLabelText("Status"), "suspended");
    await waitFor(() => expect(seen.some((u) => u.includes("status=suspended"))).toBe(true));
  });

  it("restores a session from the tab's refresh token", async () => {
    tokens.save(adminSession(1));
    tokens.access = null;
    mockFetch((url) => {
      if (url.endsWith("/auth/refresh")) return ok(adminSession(2));
      if (url.endsWith("/me")) return ok(adminSession(2).user);
      if (url.endsWith("/admin/curriculum")) return ok([]);
      return undefined;
    });
    renderAt("/curriculum");
    expect(await screen.findByRole("heading", { name: "Curriculum" })).toBeInTheDocument();
  });
});
