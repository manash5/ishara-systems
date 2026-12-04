# Ishara admin portal

A small web portal for Ishara admins (Vite + React + TypeScript, React Query, React Router). It talks only to the
Ishara API (`/api/v1/admin/*`, see `../docs/api.md` → Admin). It has no database or Supabase keys of its own.

| Page | What it does |
|---|---|
| Dashboard | Learners, live sessions, lessons completed (7/30 days, daily chart), top lessons, content and sign verification counts |
| Users | Search and filter by role/status. A user's page can make or remove an admin, suspend or restore, sign out everywhere, or delete the account (each behind a confirm) |
| Signs | Filter by category and verification. Edit meanings, the how-to (copied from the NDFN NSL dictionary only), attribution, verification status and publishing |
| Curriculum | Units and lessons in path order: edit titles, subtitle, colour, XP, minutes and publishing; open a lesson's exercises (read-only) |

## Run it

```bash
# 1. The backend (in ../backend): npm run dev   (port 4000)
# 2. Make your account an admin once (in ../backend): npm run admin:promote -- you@example.com
# 3. The portal:
npm install
npm run dev        # http://localhost:5173, /api is proxied to the backend
```

Sign in with that account. Accounts that aren't admins are refused (and the API answers 403 anyway).

## Scripts

| Command | |
|---|---|
| `npm run dev` | Dev server with the `/api` proxy (`ISHARA_API` overrides the target) |
| `npm run build` | Typecheck and build to `dist/` |
| `npm test` | Vitest (jsdom) |
| `npm run lint` | oxlint |

## Deploying

Set `VITE_API_URL` to the API's full `/api/v1` URL at build time (see `.env.example`) and add the portal's origin to
the backend's `CORS_ORIGIN`. Tokens: the access token stays in memory, the refresh token in `sessionStorage` (gone
when the tab closes); a 401 refreshes once and retries.

Edits to units and lessons are overwritten when `npm run seed:curriculum` runs again (the file is the source).
