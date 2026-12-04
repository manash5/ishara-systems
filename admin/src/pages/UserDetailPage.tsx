import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useDeleteUser, useRevokeSessions, useUpdateUser, useUser } from "../api/queries";
import type { UserDetail } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Badge, ConfirmDialog, ErrorBox, Loading, PageHeader } from "../components/ui";
import { errorMessage, fmtDate, fmtDateTime, fmtNum } from "../lib/format";

type Pending = "role" | "suspend" | "revoke" | "delete" | null;

export function UserDetailPage() {
  const { id = "" } = useParams();
  const { data, error, isPending } = useUser(id);
  return (
    <>
      <p className="crumbs">
        <Link to="/users">← Users</Link>
      </p>
      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {data && <UserView user={data} />}
    </>
  );
}

function UserView({ user }: { user: UserDetail }) {
  const { user: me } = useAuth();
  const navigate = useNavigate();
  const update = useUpdateUser(user.id);
  const revoke = useRevokeSessions(user.id);
  const remove = useDeleteUser(user.id);
  const [confirm, setConfirm] = useState<Pending>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const isMe = me?.id === user.id;
  const mutationError = update.error ?? revoke.error ?? remove.error;
  const busy = update.isPending || revoke.isPending || remove.isPending;

  async function run() {
    setNotice(null);
    try {
      if (confirm === "role") {
        await update.mutateAsync({ role: user.role === "admin" ? "learner" : "admin" });
        setNotice(user.role === "admin" ? "Admin access removed." : "Promoted to admin.");
      } else if (confirm === "suspend") {
        await update.mutateAsync({ disabled: !user.suspended });
        setNotice(user.suspended ? "Account restored." : "Account suspended and signed out everywhere.");
      } else if (confirm === "revoke") {
        const { revoked } = await revoke.mutateAsync();
        setNotice(`Signed out of ${revoked} session${revoked === 1 ? "" : "s"}.`);
      } else if (confirm === "delete") {
        await remove.mutateAsync();
        navigate("/users", { replace: true });
        return;
      }
    } catch {
      // Shown from the mutation's error below.
    }
    setConfirm(null);
  }

  const dialog = {
    role:
      user.role === "admin"
        ? { title: "Remove admin access?", body: `${user.displayName} becomes a learner and loses the portal at once.`, label: "Remove admin" }
        : { title: "Make this user an admin?", body: `${user.displayName} gets full access to this portal.`, label: "Make admin" },
    suspend: user.suspended
      ? { title: "Restore this account?", body: `${user.displayName} can sign in again.`, label: "Restore" }
      : {
          title: "Suspend this account?",
          body: `${user.displayName} is signed out everywhere, can't sign in and is hidden from the league.`,
          label: "Suspend",
        },
    revoke: { title: "Sign out everywhere?", body: `Ends all ${user.sessions.length} live sessions of ${user.displayName}.`, label: "Sign out" },
    delete: {
      title: "Delete this account?",
      body: `Deletes ${user.email} and all of their progress for good. This can't be undone.`,
      label: "Delete account",
    },
  } as const;
  const d = confirm ? dialog[confirm] : null;

  return (
    <>
      <PageHeader
        title={user.displayName}
        subtitle={user.email}
        actions={
          <>
            {user.role === "admin" && <Badge tone="info">Admin</Badge>}
            {user.suspended ? <Badge tone="bad">Suspended</Badge> : <Badge tone="good">Active</Badge>}
          </>
        }
      />
      {notice && (
        <div className="notice notice-good" role="status">
          {notice}
        </div>
      )}
      {mutationError && <ErrorBox error={mutationError} />}

      <section className="card">
        <h2>Actions</h2>
        {isMe && <p className="muted">This is your own account: change it from another admin account.</p>}
        <div className="row wrap">
          <button className="btn" disabled={isMe || busy} onClick={() => setConfirm("role")}>
            {user.role === "admin" ? "Remove admin" : "Make admin"}
          </button>
          <button className="btn" disabled={isMe || busy} onClick={() => setConfirm("suspend")}>
            {user.suspended ? "Restore account" : "Suspend account"}
          </button>
          <button className="btn" disabled={busy || user.sessions.length === 0} onClick={() => setConfirm("revoke")}>
            Sign out everywhere
          </button>
          <button className="btn btn-danger" disabled={isMe || busy} onClick={() => setConfirm("delete")}>
            Delete account
          </button>
        </div>
      </section>

      <div className="grid two">
        <section className="card">
          <h2>Profile</h2>
          <dl className="facts">
            <dt>Joined</dt>
            <dd>{fmtDate(user.joinedAt)}</dd>
            <dt>Onboarding</dt>
            <dd>{user.onboardingDone ? "Done" : "Not finished"}</dd>
            <dt>Daily goal</dt>
            <dd>{user.dailyGoalMinutes} min</dd>
            <dt>Signing hand</dt>
            <dd>{user.dominantHand}</dd>
            <dt>Time zone</dt>
            <dd>{user.timezone}</dd>
            <dt>Total XP</dt>
            <dd>{fmtNum(user.totalXp)}</dd>
            <dt>Streak</dt>
            <dd>
              {user.currentStreak} days (longest {user.longestStreak})
            </dd>
            <dt>Hearts</dt>
            <dd>{user.hearts}</dd>
            {user.suspendedAt && (
              <>
                <dt>Suspended</dt>
                <dd>{fmtDateTime(user.suspendedAt)}</dd>
              </>
            )}
          </dl>
        </section>
        <section className="card">
          <h2>Live sessions</h2>
          {user.sessions.length === 0 ? (
            <p className="muted">Not signed in anywhere.</p>
          ) : (
            <ul className="list">
              {user.sessions.map((s) => (
                <li key={s.id}>
                  <strong>{s.deviceLabel}</strong>
                  <br />
                  <span className="muted small">
                    Since {fmtDateTime(s.createdAt)} · last seen {fmtDateTime(s.lastSeenAt)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card">
        <h2>Recent lessons</h2>
        {user.recentCompletions.length === 0 ? (
          <p className="muted">No lessons completed yet.</p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Lesson</th>
                <th>When</th>
                <th className="num">XP</th>
                <th className="num">Mistakes</th>
                <th className="num">Accuracy</th>
                <th className="num">Time</th>
              </tr>
            </thead>
            <tbody>
              {user.recentCompletions.map((c, i) => (
                <tr key={`${c.lessonId}-${i}`}>
                  <td>
                    <Link to={`/lessons/${c.lessonId}/exercises`}>{c.lessonTitle}</Link>
                  </td>
                  <td>{fmtDateTime(c.completedAt)}</td>
                  <td className="num">{c.xpAwarded}</td>
                  <td className="num">{c.mistakes}</td>
                  <td className="num">{Math.round(c.accuracy * 100)}%</td>
                  <td className="num">{Math.round(c.durationSeconds / 60)} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <ConfirmDialog
        open={d !== null}
        title={d?.title ?? ""}
        body={
          <>
            <p>{d?.body}</p>
            {mutationError && <p className="error-text">{errorMessage(mutationError)}</p>}
          </>
        }
        confirmLabel={d?.label ?? ""}
        danger={confirm === "delete" || (confirm === "suspend" && !user.suspended)}
        busy={busy}
        onConfirm={() => void run()}
        onCancel={() => setConfirm(null)}
      />
    </>
  );
}
