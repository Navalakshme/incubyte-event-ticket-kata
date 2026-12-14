# Encore — Event Ticket Booking System

A responsive event discovery and booking application built for the Incubyte TDD kata. Users register, search upcoming events, book tickets, see their bookings, and cancel before the event begins. Admins create and maintain the lineup. The local API uses persistent SQLite; the Vercel API uses PostgreSQL.

## Stack

- **Frontend:** React 19, TypeScript, Vite 8, HTML5, CSS3, Tailwind CSS 4
- **Backend:** Node.js, TypeScript, Express 5, built-in `node:sqlite` locally and `pg` on Vercel
- **Authentication:** signed HS256 JWTs with a 12-hour expiry; passwords hashed with salted scrypt
- **Database:** SQLite locally; PostgreSQL in production, both with transactions for booking and cancellation
- **Tests:** Node's built-in test runner with business-rule and HTTP integration tests

SQLite is a persistent database permitted by the assessment. It keeps local setup self-contained and lets the booking tests run against real SQL. Production uses PostgreSQL because Vercel functions do not offer a persistent shared SQLite file. Booking and cancellation use a transaction, with row locks in PostgreSQL to prevent overselling.

## Local setup

Install **Node.js 26** (this project uses its built-in `node:sqlite`). From two terminals:

```bash
cd server
npm ci
```

Set the environment variables shown in [`server/.env.example`](server/.env.example). At minimum, `JWT_SECRET` must be at least 32 characters. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` before the first run to create an admin account. Public registration always creates a regular user. The admin account is created only when that email is new.

On PowerShell, for a local example:

```powershell
$env:JWT_SECRET='replace-this-with-a-random-32-character-secret'
$env:ADMIN_EMAIL='admin@example.com'
$env:ADMIN_PASSWORD='replace-this-with-a-strong-password'
npm run dev
```

The API starts at `http://localhost:3001`. A persistent `tickets.db` file is created in `server/` by default. In a second terminal:

```bash
cd client
npm ci
npm run dev
```

Open `http://localhost:5173`. The frontend uses `http://localhost:3001` unless `VITE_API_URL` is set. For a different frontend origin, set `FRONTEND_ORIGIN` on the server to a comma-separated allowlist. Build with `cd client && npm run build`.

## Vercel deployment

Create two Vercel projects from this repository. Set the frontend root directory to `client` and the API root directory to `server`. The production database is a dedicated Supabase PostgreSQL project. On the API project set `SUPABASE_DB_HOST` to the transaction pooler host, `SUPABASE_DB_USER` to its user, and `SUPABASE_DB_PASSWORD` to the database password as a secret. The API URL-encodes the password and uses TLS. Alternatively, provide a complete `DATABASE_URL` (or `POSTGRES_URL`) in an encrypted environment variable. Never put credentials in Git or the frontend bundle. Set `JWT_SECRET` (32 or more random characters), `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `FRONTEND_ORIGIN` on the API. Set `VITE_API_URL` on the frontend to the API project's production URL and redeploy the frontend. The API's `npm run build` compiles TypeScript and `app.js` exports the Express app for Vercel. The `npm run dev` entry point uses SQLite for local development. User accounts are stored in Supabase PostgreSQL by the Express API; this app does not use Supabase Auth or expose database credentials to the browser.

## API

All event and booking endpoints require `Authorization: Bearer <token>`. Public endpoints are register and login. Admin mutation endpoints reject regular users with HTTP 403.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/auth/register` | Register a user |
| POST | `/api/auth/login` | Log in |
| GET | `/api/events` | List upcoming events |
| GET | `/api/events/search` | Search by name, venue, category, `from`, `to`, `minPrice`, `maxPrice` |
| POST | `/api/events` | Create an event (admin) |
| PUT | `/api/events/:id` | Update an event (admin) |
| DELETE | `/api/events/:id` | Soft-delete an event (admin); existing booking history remains |
| POST | `/api/events/:id/add-seats` | Add seats (admin) |
| POST | `/api/events/:id/book` | Book `{ "tickets": 2 }` |
| GET | `/api/bookings/me` | List own bookings |
| POST | `/api/bookings/:id/cancel` | Cancel own eligible booking |

Prices are stored and sent as **integer cents** (`priceCents`, `minPrice`, `maxPrice`) to avoid floating-point money arithmetic. Event times use ISO 8601 timestamps. Registration ignores any client-supplied role. Admin event codes are unique. A failed booking leaves seats unchanged; cancellation returns seats once and preserves the original booking total.

## Test report

Run `cd server && npm test && npm run typecheck`. For coverage, run `node --experimental-test-coverage --test test/*.test.ts` from `server/`.

Tested on 12 December 2026 with Node 26.13.1: **7 tests passed**, TypeScript checks passed, and the client production build passed. Backend coverage: **95.90% lines**, **75.45% branches**, **100.00% functions**. Tests include unique codes, invalid ticket counts, booking price snapshots, cancellation authorization and double-cancel prevention, past events, search, persistence after reopening the database, registration role protection, admin restrictions, and an end-to-end HTTP booking flow. The commit history shows tests failing before implementation, then passing.

## Screenshots

Screenshots are from an isolated local SQLite run with fictional accounts and events:

- [Sign in](screenshots/01-sign-in.webp)
- [Manage events](screenshots/02-admin-events.webp)
- [Discover and filter events](screenshots/03-discover.webp)
- [Choose tickets](screenshots/04-book-tickets.webp)
- [Booking confirmed](screenshots/05-booking-confirmed.webp)
- [Booking cancelled](screenshots/06-booking-cancelled.webp)

A fresh desktop browser run on 14 December verified organizer creation, editing and adding seats; attendee registration, search, booking and cancellation; restoration of available seats; and return to sign-in when a session expires. The backend suite still passes all seven tests, and the TypeScript and production build checks pass.

## My AI Usage

I used **ChatGPT Codex** to help turn the assessment into a requirement checklist, compare the allowed technology stacks, draft test cases and initial implementation, debug TypeScript and the local CORS setting, and review the interface. I ran the tests and build and checked the booking flow in the browser. AI accelerated the initial implementation and helped surface integration mistakes, while the tests and manual checks provide evidence for the behavior. I should be able to explain and modify every part of the solution during an interview.

Commits that used AI include a `Co-authored-by: ChatGPT Codex <AI@users.noreply.github.com>` trailer. The complete original AI conversation export or a public share link for **every session used on this assessment** must be placed in `prompts/` before submission. See [`prompts/README.md`](prompts/README.md); this documentation is not a substitute for the original history.

## Submission checklist

- [x] Fresh Git repository started after receiving the kata
- [x] Backend, persistent database, frontend, and tests
- [x] TDD red and green commits with AI co-author trailers
- [x] Local setup and test report
- [ ] Original complete AI chat history exports or public share links for every session
- [x] Final application screenshots
- [ ] Public repository link or verified Git bundle and actual submission form
- [ ] Optional live deployment
