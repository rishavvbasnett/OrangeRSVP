# OrangeRSVP

A multi-restaurant reservation platform for guests booking online and staff running service. Built with **React, TypeScript, Express, Drizzle, PostgreSQL, and Redis**.

The core guarantee: **two requests cannot reserve the same table for overlapping times.** The integration test sends 50 competing requests for one table and verifies **one successful booking, 49 HTTP 409 responses, and one persisted reservation**.

## Try the demo

1. Sign in as the demo customer and choose **Nur Thai Astoria**.
2. Pick a future dinner slot for six guests and click **Make Reservation**. Only table **T3** fits six. Open **My reservations** and click **Confirm** before the booking starts.
3. Open a second browser session, sign in as the demo manager, and select **Nur Thai Astoria** and the booking’s service date.
4. Seat the party from the day board. The reservation moves to **Seated**, and the backend records the transition.

The customer time picker and staff board use the restaurant’s local timezone. Demo restaurants use 15-minute booking intervals.

## How booking works

```text
React → Express → Drizzle + pg → PostgreSQL
         └── Redis for rate limiting, token revocation, and actor caching
```

1. Express authenticates the caller. Staff actions also check their membership at the selected restaurant.
2. The booking logic checks opening hours, the booking horizon, the start-time grid, and table capacity. Online bookings select the smallest fitting available table.
3. PostgreSQL enforces a GiST exclusion constraint on the table ID and booking time range. Availability is a snapshot, and the database makes the final decision at write time. Back-to-back bookings are allowed because the range includes its start and excludes its end.
4. A successful write creates the booking and its first history event together. A conflict returns `409` so the guest can try another time.

Customers can view their own bookings. Staff can configure tables, enter phone bookings, seat walk-ins, and update reservation status within their restaurant. Platform admins can manage restaurants, booking settings, business hours, and staff assignments through the API.

## Run locally

Use Node.js 24, npm, PostgreSQL with `btree_gist` available, and Redis. From the repository root:

```bash
npm --prefix backend ci
npm --prefix frontend ci
```

Create a PostgreSQL database named `orange_rsvp_demo`, owned by the role running migrations. Add these settings to `backend/.env`, replacing the example database credentials and JWT secret:

```dotenv
POSTGRES_URL=postgresql://YOUR_USER:YOUR_PASSWORD@localhost:5432/orange_rsvp_demo
REDIS_URL=redis://127.0.0.1:6379/8
JWT_SECRET=REPLACE_WITH_A_RANDOM_LOCAL_SECRET
PORT=3000
```

In your first terminal, seed the database and start the API:

```bash
cd backend
npx tsx src/shared/demo/seed.ts
npm run dev
```

The seed requires a dedicated database ending in `_demo`. It applies migrations, replaces the previous demo fixtures and their bookings, and provisions two accounts and five restaurants with 15-minute booking intervals. Rerunning it preserves bookings at the new demo restaurants.

In a second terminal, from the repository root:

```bash
cd frontend
npm run dev
```

Open the URL Vite prints, usually `http://localhost:5173`. Vite proxies `/api` to the Express port configured in `backend/.env` (default `3000`). Restart both dev servers after changing the port. Use these shared credentials only in dedicated demo environments.

| Account | Password | Access |
|---|---|---|
| `demoCustomer1@gmail.com` | `demoCustomer1` | Online booking and personal reservations |
| `demoManager1@gmail.com` | `demoManager1` | Staff workspace at all five demo restaurants |

## Verify the guarantees

Create a separate PostgreSQL database ending in `_test`. Set `POSTGRES_URL`, `JWT_SECRET`, and `REDIS_URL=redis://127.0.0.1:6379/1` in `backend/.env.test`. **Use dedicated test services or databases.** The test suite applies migrations, truncates public tables, and clears the configured Redis test database.

```bash
npm --prefix backend run typecheck
npm --prefix backend test
npm --prefix frontend run build
```

The [reservation integration test](backend/src/features/reservations/reservations.routes.test.ts) checks the 50-request race through the API and tests overlapping and back-to-back bookings directly in PostgreSQL.

## Repository map

- [Backend features](backend/src/features) contain auth, users, restaurants, tables, and reservations.
- [Drizzle migrations](backend/drizzle) create the schema and booking exclusion constraint.
- [React reservation workspace](frontend/src/features/reservations) contains customer booking and the staff day board.
- [Domain spec](backend/DOMAIN.md) describes the broader v1 design and its tradeoffs.

The current MVP supports one table per reservation and a fixed duration per restaurant. Guests can edit upcoming pending or confirmed reservations. Idempotent retries, notification delivery, and shift scheduling are future work.
