# StudySync

Study tracker with a **server-verified timer**: study time is computed from
database timestamps, never trusted from the browser. Breaks are the gaps
between study segments, so they can never inflate totals.

## Features
- Email/password auth (JWT)
- Personal task list
- Study timer with 5/10/15/30-min breaks, skip-break, resume
- One active session per user (enforced by a database index)
- Abandoned sessions auto-save (2-min grace; 30-min break-over idle)
- Daily totals & history grouped by the user's local timezone

## Stack
Node + Express · PostgreSQL · React (Vite) · JWT

## Run locally
1. Create a PostgreSQL database `studysync_app` and run `server/db/schema.sql` on it
2. `cd server` → `npm install` → create `.env`:
   - `PORT=5000`
   - `DATABASE_URL=postgresql://postgres:YOURPASSWORD@localhost:5432/studysync_app`
   - `JWT_SECRET=any-long-random-string`
3. `npm run dev` (API on :5000)
4. `cd ../client` → `npm install` → `npm run dev` (UI on :5173)