import { useState, type FormEvent } from "react";
import { Link, useParams } from "react-router";
import { useSign, useUpdateSign } from "../api/queries";
import { VERIFICATIONS, type AdminSign, type SignPatch, type Verification } from "../api/types";
import { ErrorBox, Loading, PageHeader, VerificationBadge } from "../components/ui";
import { fmtDateTime } from "../lib/format";

const VERIFICATION_LABEL: Record<Verification, string> = {
  placeholder: "Unverified (placeholder)",
  checked_against_ndfn: "Checked against the NDFN NSL dictionary",
  deaf_reviewed: "Reviewed by a Deaf signer",
};

export function SignEditPage() {
  const { id = "" } = useParams();
  const { data, error, isPending } = useSign(id);
  return (
    <>
      <p className="crumbs">
        <Link to="/signs">← Signs</Link>
      </p>
      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {/* key: a fresh form when the sign changes */}
      {data && <SignForm key={data.updatedAt} sign={data} />}
    </>
  );
}

function SignForm({ sign }: { sign: AdminSign }) {
  const update = useUpdateSign(sign.id);
  const [meaningEn, setMeaningEn] = useState(sign.meaningEn);
  const [meaningNe, setMeaningNe] = useState(sign.meaningNe ?? "");
  const [howTo, setHowTo] = useState(sign.howTo ?? "");
  const [attribution, setAttribution] = useState(sign.attribution ?? "");
  const [verification, setVerification] = useState<Verification>(sign.verification);
  const [isPublished, setIsPublished] = useState(sign.isPublished);
  const [saved, setSaved] = useState(false);

  const needsHowTo = verification !== "placeholder" && howTo.trim() === "";

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaved(false);
    const body: SignPatch = {};
    if (meaningEn.trim() !== sign.meaningEn) body.meaningEn = meaningEn.trim();
    if (meaningNe.trim() !== (sign.meaningNe ?? "")) body.meaningNe = meaningNe.trim();
    if (howTo.trim() !== (sign.howTo ?? "")) body.howTo = howTo.trim();
    if (attribution.trim() !== (sign.attribution ?? "")) body.attribution = attribution.trim();
    if (verification !== sign.verification) body.verification = verification;
    if (isPublished !== sign.isPublished) body.isPublished = isPublished;
    if (Object.keys(body).length === 0) return setSaved(true);
    try {
      await update.mutateAsync(body);
      setSaved(true);
    } catch {
      // Shown below (e.g. 422 "verified needs a how-to").
    }
  }

  return (
    <>
      <PageHeader
        title={`${sign.glyph ? `${sign.glyph}  ` : ""}${sign.meaningEn}`}
        subtitle={`${sign.slug} · ${sign.kind} · ${sign.category}${sign.letterGroup ? ` · ${sign.letterGroup}` : ""}`}
        actions={<VerificationBadge status={sign.verification} />}
      />
      <div className="grid two">
        <form className="card form" onSubmit={submit} aria-label="Edit sign">
          <label>
            Meaning (English)
            <input value={meaningEn} onChange={(e) => setMeaningEn(e.target.value)} required maxLength={80} />
          </label>
          <label>
            Meaning (Nepali)
            <input value={meaningNe} onChange={(e) => setMeaningNe(e.target.value)} maxLength={80} />
          </label>
          <label>
            How to sign it
            <textarea
              rows={5}
              value={howTo}
              onChange={(e) => setHowTo(e.target.value)}
              maxLength={2000}
              aria-describedby="howto-help"
            />
            <span id="howto-help" className="muted small">
              Copy it from the NDFN NSL dictionary. Never write your own description.
            </span>
          </label>
          <label>
            Attribution
            <input value={attribution} onChange={(e) => setAttribution(e.target.value)} maxLength={300} />
          </label>
          <label>
            Verification
            <select value={verification} onChange={(e) => setVerification(e.target.value as Verification)}>
              {VERIFICATIONS.map((v) => (
                <option key={v} value={v}>
                  {VERIFICATION_LABEL[v]}
                </option>
              ))}
            </select>
          </label>
          {needsHowTo && (
            <p className="notice notice-warn" role="note">
              Add the how-to from the NDFN dictionary before marking this sign checked.
            </p>
          )}
          <label className="check">
            <input type="checkbox" checked={isPublished} onChange={(e) => setIsPublished(e.target.checked)} />
            Published (learners can see it)
          </label>
          {update.error && <ErrorBox error={update.error} />}
          {saved && !update.error && (
            <p className="notice notice-good" role="status">
              Saved.
            </p>
          )}
          <div className="row end">
            <button className="btn btn-primary" type="submit" disabled={update.isPending}>
              {update.isPending ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
        <section className="card">
          <h2>Media</h2>
          {sign.animationUrl || sign.posterUrl ? (
            // Teaching animations are animated WebP.
            <img className="media" src={sign.animationUrl ?? sign.posterUrl ?? undefined} alt={`How to sign ${sign.meaningEn}`} />
          ) : (
            <p className="muted">No media for this sign.</p>
          )}
          <dl className="facts">
            <dt>Source</dt>
            <dd>{sign.source}</dd>
            <dt>Recognition</dt>
            <dd>{sign.recognitionMethod}</dd>
            <dt>Order</dt>
            <dd>{sign.sortOrder}</dd>
            <dt>Updated</dt>
            <dd>{fmtDateTime(sign.updatedAt)}</dd>
          </dl>
          <p className="muted small">Media is replaced through the content pipeline (ml/ and npm run seed:content).</p>
        </section>
      </div>
    </>
  );
}
