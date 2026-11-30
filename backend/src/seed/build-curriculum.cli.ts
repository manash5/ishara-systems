import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildCurriculum } from "../content/build-curriculum";
import { CurriculumFileDto } from "../dtos/curriculum-content.dto";
import { SignsContentFileDto } from "../dtos/sign-content.dto";

// `npm run content:curriculum`: regenerates backend/content/curriculum.json from signs.json.
// No DB access. Run it after changing signs.json, review the diff, commit the file.

const contentDir = path.resolve(__dirname, "../../content");
const signs = SignsContentFileDto.parse(JSON.parse(readFileSync(path.join(contentDir, "signs.json"), "utf8")));
const curriculum = CurriculumFileDto.parse(buildCurriculum(signs.signs));

writeFileSync(path.join(contentDir, "curriculum.json"), `${JSON.stringify(curriculum, null, 2)}\n`, "utf8");

for (const u of curriculum.units) {
  const exercises = u.lessons.reduce((n, l) => n + l.exercises.length, 0);
  console.log(
    `${String(u.position).padStart(2)} ${u.title.padEnd(12)} ${u.lessons.length} lessons  ${exercises} exercises  ${u.subtitle}`,
  );
}
const lessonCount = curriculum.units.reduce((n, u) => n + u.lessons.length, 0);
console.log(`Wrote curriculum.json: ${curriculum.units.length} units, ${lessonCount} lessons`);
