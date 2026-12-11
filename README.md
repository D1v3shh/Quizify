# Quizify

Quizify is a real-time multiplayer quiz platform. Hosts create or import quizzes, share a six-digit PIN or QR code, and run a live game while players answer from their own devices.

## Architecture

- **Frontend:** React + Vite, deployed as static files from `client/dist`.
- **REST API:** Node.js Vercel Functions under `/api`.
- **Realtime:** a native WebSocket endpoint at `/api/ws`, using the existing game event names and request acknowledgements.
- **Permanent data:** Supabase PostgreSQL stores quizzes and completed results.
- **Active games:** Upstash Redis stores game state, reconnect sessions, presence, rate limits, idempotency records, and a Redis Stream used to relay events between function instances.
- **Local development:** Express serves the same API and WebSocket hub from `server/index.js`.

The local connection maps in the WebSocket hub route messages to sockets on that function instance only; Redis remains the source of truth for rooms and scores.

## Configure services

The existing Supabase tables use text IDs. The SQL in [`supabase/migrations/20261212000000_quizzes_and_game_results.sql`](./supabase/migrations/20261212000000_quizzes_and_game_results.sql) is safe to apply where the tables already exist and enables RLS without creating duplicate tables.

The server reads these variables from the root `.env` in local development and from Vercel Project Settings in deployments:

| Variable | Description |
|---|---|
| `APP_ENV` | Set to `development` locally and `production` on Vercel |
| `NODE_ENV` | Set to `development` locally and `production` on Vercel |
| `SUPABASE_URL` | Supabase project URL (`https://bngjmfrlibyejitvnewh.supabase.co`) |
| `SUPABASE_SECRET_KEY` | Server-only Supabase secret key; never expose it with a `VITE_` prefix |
| `UPSTASH_REDIS_REST_URL` | HTTPS URL for the Upstash Redis REST API |
| `UPSTASH_REDIS_REST_TOKEN` | Server-only Upstash Redis REST token |
| `QUIZIFY_ADMIN_PASSWORD` | Shared host password for quiz and result mutations |
| `QUIZIFY_SESSION_SECRET` | Random secret of at least 32 characters for signing the admin cookie |

`REDIS_URL` may remain in local configuration for other tools, but this application uses Upstash REST for serverless-compatible Redis commands. The Supabase publishable key is not configured in the frontend because the browser calls the Quizify API and does not connect directly to Supabase. If a future feature requires direct browser access, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` can be added; never put the secret key or Redis credentials in a `VITE_` variable. Use long, unique values for both Quizify secrets.

For compatibility with an already-configured deployment, the backend still accepts `SUPABASE_SERVICE_ROLE_KEY`, `QUIZAWS_ADMIN_PASSWORD`, and `QUIZAWS_SESSION_SECRET` as fallbacks. New deployments should use the Quizify names above. Legacy JSON migration paths also accept `QUIZAWS_DATA_DIR`.

## Local development

Requires Node.js 20 or newer.

1. Keep real credentials in the ignored root `.env`; do not overwrite an existing file. If creating one, copy `.env.example` and fill in the Supabase secret, both Upstash REST variables, and Quizify secrets. The backend loads it through dotenv; Vercel-provided variables take precedence.
2. Install the root and frontend dependencies:

   ```sh
   npm run install:all
   ```

3. Run the API and WebSocket server:

   ```sh
   npm run dev:server
   ```

4. In a second terminal, start Vite:

   ```sh
   npm run dev:client
   ```

Open `http://localhost:5173`. Vite proxies `/api` requests and WebSocket upgrades to the local Node server on port 3000. To run the production-style local server, use `npm run build` followed by `npm start`; it serves the frontend, API, and WebSocket endpoint from port 3000.

## Deploy to Vercel

1. Configure `APP_ENV=production`, `NODE_ENV=production`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `QUIZIFY_ADMIN_PASSWORD`, and `QUIZIFY_SESSION_SECRET` in the target Vercel environments. Never put credentials in `vercel.json`.
2. Import the repository into Vercel with the repository root as the project root. Keep the included [`vercel.json`](./vercel.json): it installs both lockfiles, builds Vite into `client/dist`, routes `/api/*` to Node Functions, and assigns the WebSocket function a 300-second maximum duration.
3. Ensure Vercel Fluid Compute/WebSocket support is enabled for the project and that the selected plan permits the configured function duration.
4. Deploy. The client uses same-origin REST requests and `wss://<deployment-host>/api/ws` on HTTPS. No separate frontend API URL is required.
5. Check `https://<deployment-host>/api/health`. Sign in with `QUIZIFY_ADMIN_PASSWORD` when first creating, editing, importing, or deleting content.

Do not add a catch-all SPA rewrite ahead of `/api/*`; the app currently uses the root path and query-string PINs, so no additional page rewrite is needed.

WebSocket functions are duration-limited. Clients use exponential-backoff reconnect and restore host/player sessions from a per-tab session token; the game, scores, streaks, answers, and question timer are restored from Redis. Each function instance independently reads the Redis event stream and delivers events to its local sockets. This requires working Supabase and Upstash credentials and Vercel's supported WebSocket runtime. See [Vercel's WebSocket Functions documentation](https://vercel.com/docs/functions/websockets) for current platform limits and Fluid Compute requirements.

## Migrate existing JSON data

The migration script preserves text IDs and timestamps, backs up source files to `.pre-supabase.bak` (without overwriting an existing backup), inserts only missing records, and verifies that all source IDs are present. It does not remove or modify the original JSON files:

```sh
QUIZIFY_DATA_DIR=/path/to/old/server-data npm run migrate:json
```

The directory must contain `quizzes.json` and `results.json` in the old `{ "quizzes": [...] }` and `{ "results": [...] }` formats. If the files are under the old default `server/data/`, omit `QUIZIFY_DATA_DIR`. The legacy `QUIZAWS_DATA_DIR` name remains accepted for existing local data directories. Set `SUPABASE_URL` and `SUPABASE_SECRET_KEY` before running it. No data migration has been run yet.

## API and event compatibility

REST responses retain the existing `{ quizzes }`, `{ quiz }`, `{ results }`, `{ result }`, `{ ok }`, and CSV formats. The endpoint set is:

- `GET /api/health`
- `GET /api/quizzes`, `GET /api/quizzes/:id`, `POST /api/quizzes`, `POST /api/quizzes/import`, `DELETE /api/quizzes/:id`
- `GET /api/results`, `GET /api/results/:id`, `GET /api/results/:id/csv`, `DELETE /api/results/:id`
- `GET|POST|DELETE /api/admin/session` for host-password sessions

Quiz creation/edit/import and quiz/result deletion require the shared host password. Read endpoints and CSV exports remain public as in the original app.

The native WebSocket adapter preserves the game events: `host:create`, `player:join`, `host:next`, `host:endQuestion`, and `player:answer`; outbound events remain `lobby:update`, `question:show`, `question:results`, `player:result`, `answers:count`, `answers:allIn`, `game:ended`, and `game:aborted`. Requests use `{ type: "event", event, payload, requestId }`; replies use acknowledgements keyed by `requestId`. The client wrapper keeps the existing `socket.on/off/once/emit` interface used by the game screens.

CSV import accepts `{ title, csv }` as JSON or raw CSV and preserves row warnings. Results remain downloadable through `/api/results/:id/csv`.

## Security and operational limitations

- This app has no user accounts or ownership model. The single configured host password protects content mutations, not individual users. Anyone with that password can manage all quizzes/results; anyone with a live game reconnection token can control that session. Do not share either credential.
- Joining a game does not require an account. Game PINs are six digits and join/create attempts are rate-limited through Redis.
- RLS is enabled on both Supabase tables with no anonymous policies; only the server-side Supabase secret key is used.
- Redis game data and sessions expire after two hours; presence keys expire after 90 seconds without heartbeat. Redis Stream history is capped and is not an event archive. Reconnection restores from the latest game snapshot, not by replaying every missed event.
- Local startup validates required server environment variables. `npm test` uses mocked upstream responses and does not verify a live Vercel deployment, external service credentials, cross-instance event delivery, or function-duration expiry. Those behaviors must be smoke-tested against the configured Vercel, Supabase, and Upstash projects before production use.

## Tests and build

```sh
npm test
npm run build
```

See [`MIGRATION_COMPATIBILITY.md`](./MIGRATION_COMPATIBILITY.md) for the source-derived route/event compatibility inventory.
