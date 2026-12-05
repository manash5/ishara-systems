import { env } from "../config/constant";
import { getSupabaseAdmin } from "../config/supabase.client";
import { DEFAULT_DEMO_ACCOUNT, ensureDemoAccount } from "./demo-account";

/**
 * Creates (or resets) the verified test account: `npm run demo:account`.
 * Log in with test@example.com / test@123. Development only: refused when NODE_ENV=production.
 */
async function main() {
  if (env.NODE_ENV === "production") {
    console.error("Refusing to create a demo account in production.");
    process.exit(2);
  }
  const outcome = await ensureDemoAccount(getSupabaseAdmin().auth.admin);
  console.log(`Demo account ${outcome}: ${DEFAULT_DEMO_ACCOUNT.email} / ${DEFAULT_DEMO_ACCOUNT.password}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
