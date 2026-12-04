import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useSigns, type SignFilters } from "../api/queries";
import { SIGN_CATEGORIES, VERIFICATIONS } from "../api/types";
import { Badge, ErrorBox, Loading, PageHeader, Pager, VerificationBadge } from "../components/ui";
import { fmtNum } from "../lib/format";

const VERIFICATION_LABEL = { placeholder: "Unverified", checked_against_ndfn: "Checked (NDFN)", deaf_reviewed: "Deaf-reviewed" };

export function SignsPage() {
  const [params, setParams] = useSearchParams();
  const filters: SignFilters = {
    search: params.get("search") ?? "",
    category: params.get("category") ?? "",
    verification: params.get("verification") ?? "",
    page: Number(params.get("page") ?? 1) || 1,
  };
  const [search, setSearch] = useState(filters.search ?? "");
  const { data, error, isPending, isFetching } = useSigns(filters);

  function update(next: Partial<SignFilters>) {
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
      <PageHeader
        title="Signs"
        subtitle="Every sign, published or not. A sign is marked checked only once its how-to is copied from the NDFN NSL dictionary."
      />
      <form className="filters" onSubmit={submit} role="search">
        <input
          aria-label="Search by slug or meaning"
          placeholder="Search slug or meaning"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select aria-label="Category" value={filters.category} onChange={(e) => update({ category: e.target.value })}>
          <option value="">All categories</option>
          {SIGN_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c[0].toUpperCase() + c.slice(1)}s
            </option>
          ))}
        </select>
        <select
          aria-label="Verification"
          value={filters.verification}
          onChange={(e) => update({ verification: e.target.value })}
        >
          <option value="">Any verification</option>
          {VERIFICATIONS.map((v) => (
            <option key={v} value={v}>
              {VERIFICATION_LABEL[v]}
            </option>
          ))}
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
            {fmtNum(data.meta.total)} signs{isFetching ? " · updating…" : ""}
          </p>
          <table className="table">
            <thead>
              <tr>
                <th>Sign</th>
                <th>Slug</th>
                <th>Category</th>
                <th>Recognition</th>
                <th>Verification</th>
                <th>Published</th>
              </tr>
            </thead>
            <tbody>
              {data.data.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    No signs match these filters.
                  </td>
                </tr>
              )}
              {data.data.map((s) => (
                <tr key={s.id}>
                  <td>
                    <Link to={`/signs/${s.id}`}>
                      {s.glyph && <span className="glyph">{s.glyph}</span>} {s.meaningEn}
                    </Link>
                  </td>
                  <td>
                    <code>{s.slug}</code>
                  </td>
                  <td>{s.category}</td>
                  <td>{s.recognitionMethod === "dtw" ? "Motion (DTW)" : s.recognitionMethod === "classifier" ? "Handshape" : "None"}</td>
                  <td>
                    <VerificationBadge status={s.verification} />
                  </td>
                  <td>{s.isPublished ? <Badge tone="good">Yes</Badge> : <Badge tone="plain">No</Badge>}</td>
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
