import path from "node:path";
import { getSupabaseAdmin } from "../config/supabase.client";
import { closeDb, getDb } from "../database/db";
import { SIGN_BUCKET, seedContent } from "./seed-content";

async function main(): Promise<void> {
  const supabase = getSupabaseAdmin();

  // Read-only guard: creating the bucket is an infrastructure decision, not the seed's job.
  const { error } = await supabase.storage.getBucket(SIGN_BUCKET);
  if (error) {
    throw new Error(`Storage bucket "${SIGN_BUCKET}" is not available (${error.message}). Create it first.`);
  }

  await seedContent({
    db: getDb(),
    storage: supabase.storage,
    contentDir: path.resolve(__dirname, "../../content"),
    log: (line) => console.log(line),
  });
}

main()
  .catch((err) => {
    console.error(`Seed failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
