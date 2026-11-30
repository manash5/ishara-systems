import { randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { closeDb } from "../database/db";
import { CurriculumPgRepository } from "../repository/curriculum.repository";
import { SignPgRepository } from "../repository/sign.repository";
import { LessonService, toExerciseResponse } from "../services/lesson.service";
import { toSignResponse } from "../services/sign.service";
import type { Sign } from "../models";

/**
 * `npm run content:offline-seed -- <ishara-app dir> [lessonCount=5]`
 *
 * Writes the offline starter pack the app loads into its Hive cache on first launch, so Learn, the first lessons and
 * the Dictionary work with no backend running:
 *   assets/offline_seed/path.json             GET /path for a new learner (first lesson current, rest locked)
 *   assets/offline_seed/lessons/<id>.json     GET /lessons/:id for the first [lessonCount] lessons
 *   assets/offline_seed/signs.json            every published sign (GET /signs data)
 *   assets/offline_seed/manifest.json         { lessonIds, mediaSlugs }
 *   assets/offline_media/<slug>/{animation,poster}.webp   bundled media for the signs those lessons show
 * Signed URLs are never written (they expire); the app falls back to the bundled media instead.
 * Ids come from the database, so completions queued offline sync to the right lessons later.
 */
async function main() {
  const [appDirArg, countArg] = process.argv.slice(2);
  if (!appDirArg) throw new Error("usage: content:offline-seed -- <ishara-app dir> [lessonCount]");
  const appDir = path.resolve(appDirArg);
  if (!existsSync(path.join(appDir, "pubspec.yaml"))) throw new Error(`${appDir} is not the ishara-app folder`);
  const lessonCount = Number(countArg ?? 5);

  const curriculum = new CurriculumPgRepository();
  const signRepo = new SignPgRepository();
  const lessons = new LessonService();
  const noUrls = new Map<string, string>();
  const plain = (s: Sign) => toSignResponse(s, noUrls);

  // The roadmap as a brand-new learner sees it (a random id has no completions).
  const pathData = await lessons.getPath(randomUUID());

  const outline = await curriculum.publishedOutline();
  const ordered = outline.flatMap((u) => u.lessons);
  const chosen = ordered.slice(0, lessonCount);
  const states = new Map(pathData.units.flatMap((u) => u.stops.map((s) => [s.id, s.lesson!] as const)));

  const seedDir = path.join(appDir, "assets", "offline_seed");
  const mediaDir = path.join(appDir, "assets", "offline_media");
  rmSync(seedDir, { recursive: true, force: true });
  rmSync(mediaDir, { recursive: true, force: true });
  mkdirSync(path.join(seedDir, "lessons"), { recursive: true });

  const mediaSlugs = new Set<string>();
  for (const l of chosen) {
    const exercises = await curriculum.exercises(l.id);
    const slugs = new Set<string>();
    for (const e of exercises) {
      for (const s of (e.payload as { optionSlugs?: string[] }).optionSlugs ?? []) slugs.add(s);
    }
    const byId = new Map(
      (await curriculum.signsByIds([...new Set(exercises.map((e) => e.signId))])).map((s) => [s.id, s]),
    );
    for (const s of byId.values()) slugs.add(s.slug);
    const lessonSigns = await curriculum.signsBySlugs([...slugs]);
    lessonSigns.forEach((s) => mediaSlugs.add(s.slug));
    const data = {
      lesson: states.get(l.id),
      exercises: exercises.map((e) => toExerciseResponse(e, byId.get(e.signId)!)),
      signs: lessonSigns.map(plain),
    };
    writeFileSync(path.join(seedDir, "lessons", `${l.id}.json`), `${JSON.stringify(data, null, 2)}\n`);
  }

  const { data: allSigns } = await signRepo.findPublished(1, 1000, {});
  writeFileSync(path.join(seedDir, "path.json"), `${JSON.stringify(pathData, null, 2)}\n`);
  writeFileSync(path.join(seedDir, "signs.json"), `${JSON.stringify(allSigns.map(plain), null, 2)}\n`);

  // Bundled media: the animation and poster of every sign the offline lessons show.
  const contentMedia = path.resolve(__dirname, "../../content/media");
  const bundled: string[] = [];
  for (const slug of [...mediaSlugs].sort()) {
    const from = path.join(contentMedia, slug);
    const files = ["animation.webp", "poster.webp"].filter((f) => existsSync(path.join(from, f)));
    if (files.length === 0) continue;
    mkdirSync(path.join(mediaDir, slug), { recursive: true });
    for (const f of files) copyFileSync(path.join(from, f), path.join(mediaDir, slug, f));
    bundled.push(slug);
  }

  const manifest = { lessonIds: chosen.map((l) => l.id), mediaSlugs: bundled };
  writeFileSync(path.join(seedDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);

  console.log(`path: ${pathData.units.length} units`);
  console.log(`lessons: ${chosen.map((l) => l.title).join(" | ")}`);
  console.log(`signs: ${allSigns.length}; bundled media: ${bundled.join(", ")}`);
  console.log("pubspec.yaml assets for the media folders:");
  for (const slug of bundled) console.log(`    - assets/offline_media/${slug}/`);
}

main()
  .catch((err) => {
    console.error(`Offline seed export failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
  })
  .finally(() => closeDb());
