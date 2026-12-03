import { eq, sql } from "drizzle-orm";
import { closeDb, getDb } from "../database/db";
import { profiles } from "../models";

/**
 * Makes an existing account an admin: `npm run admin:promote -- someone@example.com`.
 * The person signs up in the app (or registers) and verifies their email first, so the profile exists.
 */
async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    console.error("Usage: npm run admin:promote -- <email>");
    process.exit(2);
  }
  const rows = await getDb()
    .update(profiles)
    .set({ role: "admin", updatedAt: new Date() })
    .where(eq(sql`lower(${profiles.email})`, email))
    .returning({ id: profiles.id, email: profiles.email });
  if (rows.length === 0) {
    console.error(`No account with email ${email}. Sign up and verify the email first.`);
    process.exitCode = 1;
  } else {
    console.log(`${rows[0].email} is now an admin.`);
  }
  await closeDb();
}

main().catch(async (err) => {
  console.error(err);
  await closeDb();
  process.exit(1);
});
