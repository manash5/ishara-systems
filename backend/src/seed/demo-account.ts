import type { SupabaseClient, User } from "@supabase/supabase-js";

/** A sign-in for local testing: created already verified, so no email is sent. */
export interface DemoAccount {
  email: string;
  password: string;
  displayName: string;
}

export const DEFAULT_DEMO_ACCOUNT: DemoAccount = {
  // example.com never receives mail, so a password-reset request for this account goes nowhere.
  email: "test@example.com",
  password: "test@123",
  displayName: "Test",
};

type AdminAuth = Pick<SupabaseClient["auth"]["admin"], "listUsers" | "createUser" | "updateUserById">;

async function findByEmail(admin: AdminAuth, email: string): Promise<User | null> {
  const perPage = 1000;
  for (let page = 1; ; page++) {
    const { data, error } = await admin.listUsers({ page, perPage });
    if (error) throw error;
    const match = data.users.find((u) => u.email?.toLowerCase() === email);
    if (match) return match;
    if (data.users.length < perPage) return null;
  }
}

/**
 * Creates [account] in Supabase Auth with its email confirmed, or, if it exists, resets its password and confirms
 * it. The profile row is created by the API on the first log-in. Returns what it did.
 */
export async function ensureDemoAccount(
  admin: AdminAuth,
  account: DemoAccount = DEFAULT_DEMO_ACCOUNT,
): Promise<"created" | "updated"> {
  const email = account.email.trim().toLowerCase();
  const attributes = {
    password: account.password,
    email_confirm: true,
    user_metadata: { display_name: account.displayName },
  };
  const existing = await findByEmail(admin, email);
  if (existing) {
    const { error } = await admin.updateUserById(existing.id, attributes);
    if (error) throw error;
    return "updated";
  }
  const { error } = await admin.createUser({ email, ...attributes });
  if (error) throw error;
  return "created";
}
