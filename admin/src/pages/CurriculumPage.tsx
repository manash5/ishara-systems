import { useState } from "react";
import { Link } from "react-router";
import { useCurriculum, useUpdateLesson, useUpdateUnit, type LessonPatch, type UnitPatch } from "../api/queries";
import { UNIT_COLORS, type OutlineLesson, type OutlineUnit, type UnitColor } from "../api/types";
import { Badge, ErrorBox, Loading, PageHeader } from "../components/ui";

const KIND_LABEL: Record<string, string> = { lesson: "Lesson", review: "Review", checkpoint: "Camera game", chest: "Chest" };

export function CurriculumPage() {
  const { data, error, isPending } = useCurriculum();
  return (
    <>
      <PageHeader
        title="Curriculum"
        subtitle="Units and lessons in path order. Edit titles, XP and publishing here; exercises and order come from content/curriculum.json."
      />
      <p className="notice notice-warn" role="note">
        Running <code>npm run seed:curriculum</code> overwrites the edits made here with the file's values.
      </p>
      {isPending && <Loading />}
      {error && <ErrorBox error={error} />}
      {data && (
        <div className="stack">
          {data.map((u) => (
            <UnitCard key={u.id} unit={u} />
          ))}
        </div>
      )}
    </>
  );
}

function UnitCard({ unit }: { unit: OutlineUnit }) {
  const update = useUpdateUnit();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(unit.title);
  const [subtitle, setSubtitle] = useState(unit.subtitle ?? "");
  const [color, setColor] = useState<UnitColor>(unit.color);

  async function save(body: UnitPatch) {
    try {
      await update.mutateAsync({ id: unit.id, body });
      setEditing(false);
    } catch {
      // Shown below.
    }
  }

  return (
    <section className={`card unit unit-${unit.color}`} aria-labelledby={`unit-${unit.id}`}>
      <header className="row between wrap">
        {editing ? (
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              void save({ title: title.trim(), subtitle: subtitle.trim(), color });
            }}
          >
            <input aria-label="Unit title" value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={80} />
            <input aria-label="Unit subtitle" value={subtitle} onChange={(e) => setSubtitle(e.target.value)} maxLength={120} />
            <select aria-label="Unit colour" value={color} onChange={(e) => setColor(e.target.value as UnitColor)}>
              {UNIT_COLORS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button className="btn btn-primary" type="submit" disabled={update.isPending}>
              Save
            </button>
            <button className="btn btn-ghost" type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </form>
        ) : (
          <div>
            <h2 id={`unit-${unit.id}`}>
              {unit.position}. {unit.title}
            </h2>
            {unit.subtitle && <p className="muted">{unit.subtitle}</p>}
          </div>
        )}
        <div className="row">
          {unit.isPublished ? <Badge tone="good">Published</Badge> : <Badge tone="plain">Hidden</Badge>}
          {!editing && (
            <button className="btn btn-ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
          )}
          <button className="btn" disabled={update.isPending} onClick={() => void save({ isPublished: !unit.isPublished })}>
            {unit.isPublished ? "Unpublish" : "Publish"}
          </button>
        </div>
      </header>
      {update.error && <ErrorBox error={update.error} />}
      <table className="table">
        <thead>
          <tr>
            <th>#</th>
            <th>Lesson</th>
            <th>Kind</th>
            <th className="num">New signs</th>
            <th className="num">Exercises</th>
            <th className="num">XP</th>
            <th className="num">Minutes</th>
            <th>Status</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {unit.lessons.map((l) => (
            <LessonRow key={l.id} lesson={l} />
          ))}
        </tbody>
      </table>
    </section>
  );
}

function LessonRow({ lesson }: { lesson: OutlineLesson }) {
  const update = useUpdateLesson();
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(lesson.title);
  const [xp, setXp] = useState(lesson.xpReward);
  const [minutes, setMinutes] = useState(lesson.minutes);

  async function save(body: LessonPatch) {
    try {
      await update.mutateAsync({ id: lesson.id, body });
      setEditing(false);
    } catch {
      // Shown in the row.
    }
  }

  return (
    <tr>
      <td>{lesson.position}</td>
      <td>
        {editing ? (
          <input aria-label="Lesson title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} />
        ) : (
          <Link to={`/lessons/${lesson.id}/exercises`}>{lesson.title}</Link>
        )}
        {update.error && <p className="error-text small">{update.error.message}</p>}
      </td>
      <td>{KIND_LABEL[lesson.kind] ?? lesson.kind}</td>
      <td className="num">{lesson.newSignCount}</td>
      <td className="num">{lesson.exerciseCount}</td>
      <td className="num">
        {editing ? (
          <input
            aria-label="XP reward"
            className="narrow"
            type="number"
            min={0}
            max={100}
            value={xp}
            onChange={(e) => setXp(Number(e.target.value))}
          />
        ) : (
          lesson.xpReward
        )}
      </td>
      <td className="num">
        {editing ? (
          <input
            aria-label="Minutes"
            className="narrow"
            type="number"
            min={1}
            max={60}
            value={minutes}
            onChange={(e) => setMinutes(Number(e.target.value))}
          />
        ) : (
          lesson.minutes
        )}
      </td>
      <td>{lesson.isPublished ? <Badge tone="good">Published</Badge> : <Badge tone="plain">Hidden</Badge>}</td>
      <td className="actions">
        {editing ? (
          <>
            <button
              className="btn btn-primary"
              disabled={update.isPending}
              onClick={() => void save({ title: title.trim(), xpReward: xp, minutes })}
            >
              Save
            </button>
            <button className="btn btn-ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </>
        ) : (
          <>
            <button className="btn btn-ghost" onClick={() => setEditing(true)}>
              Edit
            </button>
            <button className="btn" disabled={update.isPending} onClick={() => void save({ isPublished: !lesson.isPublished })}>
              {lesson.isPublished ? "Unpublish" : "Publish"}
            </button>
          </>
        )}
      </td>
    </tr>
  );
}
