import { eq } from "drizzle-orm";
import request from "supertest";
import { profiles, userSessions } from "../src/models";
import { AuthGatewayError } from "../src/services/auth/auth.gateway";
import { authHeader, createTestUser } from "./helpers/auth";
import { fakeGateway, VALID_CODE } from "./helpers/fake-auth-gateway";
import { createTestDb } from "./helpers/seed-fixtures";
import { resetSigning, state } from "./helpers/route-mocks";

jest.mock("../src/database/db", () => jest.requireActual("./helpers/route-mocks").dbModule);
jest.mock("../src/config/supabase.client", () => jest.requireActual("./helpers/route-mocks").supabaseModule);
jest.mock("../src/services/auth/token-verifier", () => jest.requireActual("./helpers/auth").tokenVerifierModule);
jest.mock("../src/services/auth/auth.gateway", () => jest.requireActual("./helpers/fake-auth-gateway").authGatewayModule);

import app from "../src/app";

const AUTH = "/api/v1/auth";
const EMAIL = "learner@example.com";
const PASSWORD = "correct-horse";
let test: Awaited<ReturnType<typeof createTestDb>>;

beforeAll(async () => {
  test = await createTestDb();
  state.db = test.db;
});

afterAll(async () => {
  await test.close();
});

beforeEach(async () => {
  resetSigning();
  fakeGateway.reset();
  await test.db.delete(profiles);
});

const post = (path: string, body: unknown, device = "Pixel 7 (Android 15)") =>
  request(app).post(`${AUTH}${path}`).set("X-Device-Name", device).send(body as object);

function expectSession(body: { data: Record<string, unknown> }) {
  expect(Object.keys(body.data).sort()).toEqual(["accessToken", "expiresAt", "refreshToken", "user"]);
  expect(new Date(body.data.expiresAt as string).getTime()).toBeGreaterThan(Date.now());
}

async function signUpAndVerify(email = EMAIL) {
  await post("/register", { email, password: PASSWORD, displayName: "Asha" });
  return post("/verify-email", { email, code: VALID_CODE });
}

describe(`POST ${AUTH}/register`, () => {
  it("creates the account without tokens and emails a code", async () => {
    const res = await post("/register", { email: " Learner@Example.com ", password: PASSWORD, displayName: "Asha" });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ status: 201, success: true });
    expect(res.body.data).toEqual({ verificationRequired: true, email: EMAIL });
    expect(fakeGateway.sentCodes).toEqual([{ type: "signup", email: EMAIL }]);
    expect(await test.db.select().from(profiles)).toHaveLength(0); // no profile until verified
  });

  it("returns 409 when the email already has a verified account", async () => {
    fakeGateway.addUser(EMAIL, PASSWORD);
    const res = await post("/register", { email: EMAIL, password: PASSWORD, displayName: "Asha" });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("An account with this email already exists.");
  });

  it.each([
    [{ email: EMAIL, password: "short", displayName: "A" }, "Use at least 8 characters"],
    [{ email: "not-an-email", password: PASSWORD, displayName: "A" }, "valid email"],
    [{ email: EMAIL, password: PASSWORD }, "displayName"],
  ])("returns 400 for %j", async (body, message) => {
    const res = await post("/register", body);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain(message);
  });

  it("returns 429 when Supabase is rate-limiting emails", async () => {
    fakeGateway.failNext = new AuthGatewayError("rate_limited", "over_email_send_rate_limit");
    const res = await post("/register", { email: EMAIL, password: PASSWORD, displayName: "Asha" });
    expect(res.status).toBe(429);
  });
});

describe(`POST ${AUTH}/verify-email`, () => {
  it("returns a session, creates the profile and records this device", async () => {
    const res = await signUpAndVerify();

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Email verified");
    expectSession(res.body);
    expect(res.body.data.user).toMatchObject({ email: EMAIL, displayName: "Asha", role: "learner", onboardingDone: false });
    const [session] = await test.db.select().from(userSessions);
    expect(session).toMatchObject({ userId: res.body.data.user.id, deviceLabel: "Pixel 7 (Android 15)", revokedAt: null });

    const me = await request(app).get("/api/v1/me").set(authHeader(res.body.data.accessToken));
    expect(me.status).toBe(200);
  });

  it("returns 422 for a wrong or expired code and 400 for a malformed one", async () => {
    await post("/register", { email: EMAIL, password: PASSWORD, displayName: "Asha" });
    expect((await post("/verify-email", { email: EMAIL, code: "000000" })).status).toBe(422);
    expect((await post("/verify-email", { email: EMAIL, code: "12ab" })).status).toBe(400);
  });
});

describe(`POST ${AUTH}/resend-verification`, () => {
  it("always answers 200 and only emails unverified accounts", async () => {
    await post("/register", { email: EMAIL, password: PASSWORD, displayName: "Asha" });
    expect((await post("/resend-verification", { email: EMAIL })).status).toBe(200);
    expect((await post("/resend-verification", { email: "nobody@example.com" })).status).toBe(200);
    expect(fakeGateway.sentCodes.filter((c) => c.email === EMAIL)).toHaveLength(2);
  });
});

describe(`POST ${AUTH}/login`, () => {
  it("returns a session for a verified account", async () => {
    await signUpAndVerify();
    const res = await post("/login", { email: EMAIL, password: PASSWORD }, "Galaxy A54");

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Signed in");
    expectSession(res.body);
    expect(await test.db.select().from(userSessions)).toHaveLength(2);
  });

  it("returns 401 with one message for a wrong password or unknown email", async () => {
    await signUpAndVerify();
    const wrong = await post("/login", { email: EMAIL, password: "wrong-password" });
    const unknown = await post("/login", { email: "who@example.com", password: PASSWORD });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.message).toBe("Wrong email or password.");
    expect(unknown.body.message).toBe(wrong.body.message);
  });

  it("returns 403 EMAIL_NOT_VERIFIED for an unverified account and sends a fresh code", async () => {
    await post("/register", { email: EMAIL, password: PASSWORD, displayName: "Asha" });
    const res = await post("/login", { email: EMAIL, password: PASSWORD });

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({ success: false, code: "EMAIL_NOT_VERIFIED" });
    expect(fakeGateway.sentCodes).toHaveLength(2);
  });

  it("returns 403 ACCOUNT_SUSPENDED for a suspended account and records no session", async () => {
    const verified = await signUpAndVerify();
    await test.db.update(profiles).set({ disabledAt: new Date() }).where(eq(profiles.id, verified.body.data.user.id));
    await test.db.delete(userSessions);

    const res = await post("/login", { email: EMAIL, password: PASSWORD });

    expect(res.status).toBe(403);
    expect(res.body.code).toBe("ACCOUNT_SUSPENDED");
    expect(await test.db.select().from(userSessions)).toHaveLength(0);
    expect(fakeGateway.signedOut).toHaveLength(1);
  });

  it("returns 503 when Supabase Auth is down", async () => {
    jest.spyOn(console, "error").mockImplementation(() => {});
    fakeGateway.failNext = new AuthGatewayError("unavailable", "502");
    const res = await post("/login", { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(503);
    jest.restoreAllMocks();
  });
});

describe(`POST ${AUTH}/google`, () => {
  it("signs in (creating the profile) with a valid Google ID token", async () => {
    fakeGateway.googleUser = { id: "44444444-4444-4444-8444-444444444444", email: "g@example.com", displayName: "Gita" };
    const res = await post("/google", { idToken: "google-ok" });
    expect(res.status).toBe(200);
    expect(res.body.data.user).toMatchObject({ email: "g@example.com", displayName: "Gita" });
  });

  it("returns 401 for a bad token", async () => {
    const res = await post("/google", { idToken: "forged" });
    expect(res.status).toBe(401);
    expect(res.body.message).toBe("We couldn’t sign you in with Google. Try again.");
  });
});

describe(`POST ${AUTH}/refresh`, () => {
  it("rotates the refresh token: the old one stops working", async () => {
    const { body } = await signUpAndVerify();
    const res = await post("/refresh", { refreshToken: body.data.refreshToken });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Session refreshed");
    expect(res.body.data.refreshToken).not.toBe(body.data.refreshToken);
    expect((await post("/refresh", { refreshToken: body.data.refreshToken })).status).toBe(401);
  });

  it("refuses a session that was signed out elsewhere", async () => {
    const { body } = await signUpAndVerify();
    await test.db.update(userSessions).set({ revokedAt: new Date() });

    const res = await post("/refresh", { refreshToken: body.data.refreshToken });

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: "SESSION_ENDED", message: "Your session has ended. Please log in again." });
  });

  it("returns 400 without a refresh token", async () => {
    expect((await post("/refresh", {})).status).toBe(400);
  });
});

describe(`POST ${AUTH}/logout`, () => {
  it("revokes this session only", async () => {
    const first = await signUpAndVerify();
    const second = await post("/login", { email: EMAIL, password: PASSWORD });
    const token = first.body.data.accessToken as string;

    const res = await request(app).post(`${AUTH}/logout`).set(authHeader(token)).send({});

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 200, success: true, message: "Signed out", data: null });
    expect(fakeGateway.signedOut).toEqual([token]);
    expect((await request(app).get("/api/v1/me").set(authHeader(token))).status).toBe(401);
    expect((await request(app).get("/api/v1/me").set(authHeader(second.body.data.accessToken))).status).toBe(200);
  });

  it("returns 401 without a token", async () => {
    expect((await request(app).post(`${AUTH}/logout`)).status).toBe(401);
  });
});

describe(`POST ${AUTH}/forgot-password and /reset-password`, () => {
  it("forgot-password answers 200 whether or not the account exists", async () => {
    fakeGateway.addUser(EMAIL, PASSWORD);
    const known = await post("/forgot-password", { email: EMAIL });
    const unknown = await post("/forgot-password", { email: "nobody@example.com" });
    expect(known.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(unknown.body.message).toBe(known.body.message);
    expect(fakeGateway.sentCodes).toEqual([{ type: "recovery", email: EMAIL }]);
  });

  it("reset-password sets the password, signs in here and signs out every other device", async () => {
    const old = await signUpAndVerify();
    const res = await post("/reset-password", { email: EMAIL, code: VALID_CODE, newPassword: "new-password-1" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Password updated");
    expectSession(res.body);
    expect((await request(app).get("/api/v1/me").set(authHeader(old.body.data.accessToken))).status).toBe(401);
    expect((await request(app).get("/api/v1/me").set(authHeader(res.body.data.accessToken))).status).toBe(200);
    expect((await post("/login", { email: EMAIL, password: "new-password-1" })).status).toBe(200);
  });

  it("reset-password returns 422 for a bad code and 400 for a weak password", async () => {
    fakeGateway.addUser(EMAIL, PASSWORD);
    expect((await post("/reset-password", { email: EMAIL, code: "999999", newPassword: "new-password-1" })).status).toBe(422);
    expect((await post("/reset-password", { email: EMAIL, code: VALID_CODE, newPassword: "short" })).status).toBe(400);
  });
});

describe("existing sessions", () => {
  it("a test user helper session works against a protected route", async () => {
    const u = await createTestUser();
    expect((await request(app).get("/api/v1/me").set(u.header)).status).toBe(200);
  });
});
