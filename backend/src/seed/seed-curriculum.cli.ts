import path from "node:path";
import { closeDb, getDb } from "../database/db";
import { seedCurriculum } from "./seed-curriculum";

// `npm run seed:curriculum`: loads content/curriculum.json into Supabase (after `npm run seed:content`).
seedCurriculum({
  db: getDb(),
  contentDir: path.resolve(__dirname, "../../content"),
  log: (line) => console.log(line),
})
  .catch((err) => {
    console.error(`Curriculum seed failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
