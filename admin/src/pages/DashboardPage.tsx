import { Link } from "react-router";
import { useStats } from "../api/queries";
import type { AdminStats } from "../api/types";
import { ErrorBox, Loading, PageHeader, Stat, VerificationBadge } from "../components/ui";
import { fmtNum } from "../lib/format";

export function DashboardPage() {
  const { data, error, isPending } = useStats();
  return (
    <>
      <PageHeader title="Dashboard" subtitle="Learners, activity and content at a glance." />
      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {data && <Overview stats={data} />}
    </>
  );
}

function Overview({ stats }: { stats: AdminStats }) {
  const { learners, content } = stats;
  return (
    <div className="stack">
      <section className="grid stats" aria-label="Learners">
        <Stat label="Learners" value={fmtNum(learners.total)} hint={`${learners.newLast7Days} new in 7 days`} />
        <Stat label="Active (7 days)" value={fmtNum(learners.activeLast7Days)} />
        <Stat label="Live sessions" value={fmtNum(stats.liveSessions)} />
        <Stat label="Lessons done (7 / 30 days)" value={`${stats.completions.last7Days} / ${stats.completions.last30Days}`} />
        <Stat label="Suspended" value={fmtNum(learners.suspended)} hint={`${learners.admins} admins`} />
      </section>

      <section className="card">
        <h2>Lessons completed, last 30 days</h2>
        <DailyChart daily={stats.daily} />
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Top lessons</h2>
          {stats.topLessons.length === 0 ? (
            <p className="muted">No lessons completed yet.</p>
          ) : (
            <ol className="list">
              {stats.topLessons.map((l) => (
                <li key={l.lessonId} className="row between">
                  <Link to={`/lessons/${l.lessonId}/exercises`}>{l.title}</Link>
                  <span className="muted">{fmtNum(l.completions)}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
        <section className="card">
          <h2>Content</h2>
          <table className="table compact">
            <tbody>
              {(["units", "lessons", "signs"] as const).map((k) => (
                <tr key={k}>
                  <th scope="row">{k[0].toUpperCase() + k.slice(1)}</th>
                  <td>
                    {content[k].published} published / {content[k].total}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <h3>Sign verification</h3>
          <ul className="list">
            {Object.entries(stats.signsByVerification).map(([status, n]) => (
              <li key={status} className="row between">
                <VerificationBadge status={status as keyof AdminStats["signsByVerification"]} />
                <Link to={`/signs?verification=${status}`}>{n}</Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/** Plain SVG bars: one per day, height = lessons completed; the table below is the accessible version. */
function DailyChart({ daily }: { daily: AdminStats["daily"] }) {
  const max = Math.max(1, ...daily.map((d) => d.lessons));
  const w = 18;
  const h = 120;
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${daily.length * w} ${h + 18}`} role="img" aria-label="Lessons completed per day">
        {daily.map((d, i) => {
          const bh = Math.round((d.lessons / max) * h);
          return (
            <g key={d.day}>
              <rect x={i * w + 3} y={h - bh} width={w - 6} height={Math.max(bh, d.lessons ? 2 : 0)} rx={3} className="bar">
                <title>{`${d.day}: ${d.lessons} lessons, ${d.learners} learners, ${d.xp} XP`}</title>
              </rect>
              {i % 5 === 0 && (
                <text x={i * w + w / 2} y={h + 14} textAnchor="middle" className="axis">
                  {d.day.slice(5)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      <figcaption className="muted small">Hover a bar for that day's lessons, learners and XP. Max {max} per day.</figcaption>
    </figure>
  );
}
