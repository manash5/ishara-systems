import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useUsers, type UserFilters } from "../api/queries";
import { Badge, ErrorBox, Loading, PageHeader, Pager } from "../components/ui";
import { fmtDate, fmtNum } from "../lib/format";

export function UsersPage() {
  const [params, setParams] = useSearchParams();
  const filters: UserFilters = {
    search: params.get("search") ?? "",
    role: (params.get("role") ?? "") as UserFilters["role"],
    status: (params.get("status") ?? "") as UserFilters["status"],
    page: Number(params.get("page") ?? 1) || 1,
  };
  const [search, setSearch] = useState(filters.search ?? "");
  const { data, error, isPending, isFetching } = useUsers(filters);

  function update(next: Partial<UserFilters>) {
    const merged = { ...filters, page: 1, ...next };
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(merged)) if (v && !(k === "page" && v === 1)) q.set(k, String(v));
    setParams(q);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    update({ search: search.trim() });
  }

  return (
    <>
      <PageHeader title="Users" subtitle="Learners and admins. Open one to change their role, suspend or delete them." />
      <form className="filters" onSubmit={submit} role="search">
        <input
          aria-label="Search by email or name"
          placeholder="Search email or name"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Role" value={filters.role} onChange={(e) => update({ role: e.target.value as UserFilters["role"] })}>
          <option value="">All roles</option>
          <option value="learner">Learners</option>
          <option value="admin">Admins</option>
        </select>
        <select
          aria-label="Status"
          value={filters.status}
          onChange={(e) => update({ status: e.target.value as UserFilters["status"] })}
        >
          <option value="">Any status</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
        </select>
        <button className="btn" type="submit">
          Search
        </button>
      </form>

      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {data && (
        <>
          <p className="muted small" aria-live="polite">
            {fmtNum(data.meta.total)} users{isFetching ? " · updating…" : ""}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Name</th>
                <th>Email</th>
                <th>Role</th>
                <th>Status</th>
                <th className="num">XP</th>
                <th className="num">Streak</th>
                <th>Last lesson</th>
                <th>Joined</th>
              </tr>
            </thead>
            <tbody>
              {data.data.length === 0 && (
                <tr>
                  <td colSpan={8} className="muted">
                    No users match these filters.
                  </td>
                </tr>
              )}
              {data.data.map((u) => (
                <tr key={u.id}>
                  <td>
                    <Link to={`/users/${u.id}`}>{u.displayName}</Link>
                  </td>
                  <td>{u.email}</td>
                  <td>{u.role === "admin" ? <Badge tone="info">Admin</Badge> : "Learner"}</td>
                  <td>{u.suspended ? <Badge tone="bad">Suspended</Badge> : <Badge tone="good">Active</Badge>}</td>
                  <td className="num">{fmtNum(u.totalXp)}</td>
                  <td className="num">{u.currentStreak}</td>
                  <td>{fmtDate(u.lastLessonDate)}</td>
                  <td>{fmtDate(u.joinedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager page={data.meta.page} totalPages={data.meta.totalPages} onPage={(page) => update({ page })} />
        </>
      )}
    </>
  );
}
