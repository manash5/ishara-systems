import { Link, useParams } from "react-router";
import { useExercises } from "../api/queries";
import type { AdminExercise } from "../api/types";
import { ErrorBox, Loading, PageHeader } from "../components/ui";

const TYPE_LABEL: Record<string, string> = {
  watch: "Watch",
  recognise: "Recognise",
  pick_sign: "Pick the sign",
  match_pairs: "Match pairs",
  balloon_pop: "Balloon Pop (camera)",
  fingerspell: "Fingerspell (camera)",
};

/** What an exercise asks, in one line. */
function summary(e: AdminExercise): string {
  const p = e.payload as Record<string, unknown>;
  const slugs = Array.isArray(p.optionSlugs) ? (p.optionSlugs as string[]) : [];
  switch (e.type) {
    case "watch":
      return String(p.title ?? e.sign?.meaningEn ?? "");
    case "recognise":
    case "pick_sign":
      return `Options: ${slugs.join(", ")}${typeof p.answerIndex === "number" ? ` · answer ${slugs[p.answerIndex] ?? "?"}` : ""}`;
    case "match_pairs":
      return `Pairs: ${slugs.join(", ")}`;
    case "balloon_pop":
      return `Letters: ${slugs.join(", ")} · ${String(p.durationSeconds)} s · pass ${String(p.passPops)} pops · ${String(p.maxEscapes)} escapes`;
    default:
      return JSON.stringify(p).slice(0, 120);
  }
}

export function LessonExercisesPage() {
  const { id = "" } = useParams();
  const { data, error, isPending } = useExercises(id);
  return (
    <>
      <p className="crumbs">
        <Link to="/curriculum">← Curriculum</Link>
      </p>
      <PageHeader title="Lesson exercises" subtitle="Read-only. Exercises are generated into content/curriculum.json." />
      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {data && (
        <table className="table">
          <thead>
            <tr>
              <th>#</th>
              <th>Type</th>
              <th>Sign</th>
              <th>Details</th>
            </tr>
          </thead>
          <tbody>
            {data.map((e) => (
              <tr key={e.id}>
                <td>{e.position}</td>
                <td>{TYPE_LABEL[e.type] ?? e.type}</td>
                <td>{e.sign ? <Link to={`/signs/${e.sign.id}`}>{e.sign.slug}</Link> : "—"}</td>
                <td className="small">{summary(e)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
