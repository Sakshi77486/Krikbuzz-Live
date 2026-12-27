# KRIKBUZZ LIVE

KRIKBUZZ LIVE is a full-stack cricket platform organized as an independently runnable frontend and backend. The backend provides authentication and match APIs, plus a PostgreSQL-backed demo match simulator with authenticated Socket.IO delivery updates.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- PostgreSQL 17

The backend health endpoint does not require a database connection. PostgreSQL must be configured before using Prisma commands or adding database-backed features.

## Project structure

```text
frontend/   React, TypeScript, Vite, Tailwind CSS
backend/    Express 5, TypeScript, Prisma, PostgreSQL
```

## Frontend

The responsive dark-theme interface includes the live match centre (`/`), persisted match list
(`/live`), predictions (`/predictions`), per-match leaderboard
(`/matches/:id/leaderboard`), fan chat (`/chat`), authentication (`/auth`), and account profile
(`/profile`). The match centre combines persisted innings and ball history with authenticated
Socket.IO updates; match scores and commentary also refresh from the API while a match is live.

Ask Match AI (`/ask-match-ai`) uses a local Ollama model with match facts loaded from PostgreSQL.
Administration currently has an informational page only; the backend does not expose admin APIs.

## Feature implementation status

- Authentication, match read APIs, PostgreSQL-backed demo simulation, Socket.IO updates, over
  predictions, leaderboard, fan chat, and Ask Match AI have backend implementations and automated
  backend tests.
- The demo simulator generates synthetic deliveries and placeholder batter/bowler labels. It is not
  connected to an official or external cricket data feed.
- Ask Match AI is implemented for Ollama, but it requires the configured Ollama service and model
  to be reachable by the backend.
- The admin page is informational only; there are no admin-management APIs or operational tools.
- There is no AI request/usage audit log, AI moderation, or chat moderation interface.

The backend test suite does not provision a persistent login account. Authentication tests create
randomly named users inside a temporary test schema, which is dropped after the run. There are no
shared test login credentials; create an account through `/auth` for local manual testing.

## Setup

Install each application independently:

```powershell
Set-Location frontend
npm install
Copy-Item .env.example .env
```

```powershell
Set-Location ..\backend
npm install
Copy-Item .env.example .env
```

Set `DATABASE_URL` in `backend/.env` to match the installed PostgreSQL 17 instance, database, and credentials. The example contains placeholders, not working credentials. Create the target database using your PostgreSQL administration tools before running Prisma commands.

## Development

Run either application from its own folder:

```powershell
Set-Location frontend
npm run dev
```

```powershell
Set-Location backend
npm run dev
```

The Vite development server proxies `/api` requests to `http://localhost:3000`. The backend listens on port `3000` by default; configure `PORT` and `CORS_ORIGIN` in `backend/.env` to change its local settings.

The backend starts the demo simulator automatically unless `SIMULATOR_ENABLED=false`. On first startup it activates the seeded `demo` match. When a demo match completes, it remains in match history and a new live demo match is created with the same team and venue metadata and empty innings. Match records, balls, and predictions are not reset or deleted. A PostgreSQL lease prevents another backend process from running the same demo simulator concurrently; after a process failure the lease expires and the active match resumes from persisted balls.

The demo lifecycle migration is additive: it marks the existing `demo` match as part of the demo series, adds prediction settlement state, and creates the simulator lease table. It does not delete matches, balls, users, predictions, or chat messages. Apply migrations with `npm --prefix backend run db:deploy` after reviewing the target database and taking the usual backup.

Before the first start after updating the project, apply migrations and regenerate Prisma Client:

```powershell
npm --prefix backend run db:deploy
npm --prefix backend run db:generate
```

From the repository root, start the applications independently:

```powershell
npm run dev:backend
npm run dev:frontend
```

Check backend health at `http://localhost:3000/api/health`. It returns:

```json
{ "status": "ok" }
```

## API

All API responses use a `data` object on success and an `error` object on failure. Request validation errors return HTTP 400; unauthenticated requests return 401; missing matches return 404. Signup returns 409 for an existing email, and authentication rate limiting returns 429.

### Authentication

`POST /api/auth/signup` creates a `USER` account, hashes the password with Argon2id, and returns a signed access token.

```json
{
  "name": "User Name",
  "email": "user@example.com",
  "password": "StrongPassword123!"
}
```

Signup and `POST /api/auth/login` return HTTP 201 and 200, respectively:

```json
{
  "data": {
    "user": {
      "id": "user-id",
      "name": "User Name",
      "email": "user@example.com",
      "role": "USER",
      "createdAt": "2026-12-27T00:00:00.000Z"
    },
    "accessToken": "<signed-jwt>"
  }
}
```

`GET /api/auth/me` requires `Authorization: Bearer <signed-jwt>` and returns the current public user:

```json
{
  "data": {
    "user": {
      "id": "user-id",
      "name": "User Name",
      "email": "user@example.com",
      "role": "USER",
      "createdAt": "2026-12-27T00:00:00.000Z"
    }
  }
}
```

### Matches

- `GET /api/matches` lists persisted matches with their innings summaries.
- `GET /api/matches/:id` returns one persisted match and its innings.
- `GET /api/matches/:id/balls?since=10` returns balls with sequence numbers greater than `10`, ordered ascending. `since` defaults to `0`.

The detail endpoint returns a `data.match` object; for example, the following fields are included:

```json
{
  "data": {
    "match": {
      "id": "demo",
      "title": "KRIKBUZZ LIVE Demo Match",
      "status": "UPCOMING",
      "innings": [
        {
          "inningsNumber": 1,
          "runs": 0,
          "wickets": 0,
          "legalBalls": 0,
          "extras": 0
        }
      ]
    }
  }
}
```

Match list and detail responses include `oversPerInnings`, read from the server's simulator
configuration, so the frontend can calculate a chase's required run rate from the actual innings
limit.

Match data and ball history are read from PostgreSQL through Prisma; the APIs do not generate fallback match or ball data.

The seed script does not create ball records. Immediately after seeding a fresh database, the
ball-history response is:

```json
{
  "data": {
    "matchId": "demo",
    "balls": []
  }
}
```

### Ask Match AI

`POST /api/ai/ask` accepts a real match ID and a 3–500 character question. The backend loads the
match, innings, and recent persisted deliveries, then calculates overs and chase statistics before
sending context to local Ollama. It does not require authentication and never sends a JWT to the
model.

```json
{
  "matchId": "demo",
  "question": "Summarise the current match situation."
}
```

Successful responses contain the answer and the match that was analysed:

```json
{
  "data": {
    "answer": "The first innings is complete...",
    "match": {
      "id": "demo",
      "title": "KRIKBUZZ LIVE Demo Match",
      "status": "LIVE",
      "teamAName": "Home Team",
      "teamBName": "Away Team"
    },
    "generatedAt": "2026-12-27T00:00:00.000Z"
  }
}
```

The endpoint is limited to 10 requests per minute per client IP. An unknown match returns 404;
invalid input returns 400; Ollama unavailability or timeout returns 503. The model is instructed
to use backend-calculated statistics, treat questions and commentary as untrusted data, and admit
when requested information is unavailable.

### Run local Ask Match AI

Install Ollama from [ollama.com](https://ollama.com/) and download the configured model:

```powershell
ollama pull qwen2.5:1.5b
```

Start the Ollama application, or run `ollama serve` if its local service is not already running.
The backend connects to `http://localhost:11434/api/chat` by default; configure the base URL, model,
and timeout in `backend/.env`. Start the backend and frontend using the development commands above,
then open `/ask-match-ai`, select a persisted match, and ask a question.

The model runs locally and answers are generated on demand, without streaming. Its analysis can be
incomplete or inaccurate; do not treat it as an authoritative score source or a certain prediction.
Scores, overs, targets, and run rates supplied to the model are calculated from PostgreSQL data by
the backend. Player scorecards are not available unless they are added to the match data model.

The configured model tag and endpoint are server-side settings. The default sends prompts only to
the local Ollama service; changing `OLLAMA_BASE_URL` can send questions and persisted commentary to
another configured server. The application does not persist AI questions, prompts, answers, or
usage/audit records, and it does not use AI to moderate chat.

### Predictions and leaderboard

`POST /api/matches/:id/predictions` requires a bearer access token. It accepts an innings number, a one-based over number, and one of the three allowed buckets:

```json
{
  "inningsNumber": 1,
  "overNumber": 4,
  "bucket": "6-10"
}
```

The response contains the persisted prediction; points and the actual bucket remain `null` until the over is settled. Only one prediction is allowed for each user, match, innings, and over, and only the next unstarted over can be predicted. An over locks as soon as its first delivery is persisted. A completed match or innings and an already-started over reject new predictions. Predictions for an over that never occurs are marked `VOID` at the innings boundary; they do not receive points or affect rankings.

`GET /api/matches/:id/predictions/me?inningsNumber=1` requires authentication and returns the current user's predictions, server-derived lock state, innings progress, and suggested upcoming over. No countdown is displayed because the server does not publish an authoritative prediction deadline.

`GET /api/matches/:id/leaderboard` returns real users with scored predictions, ordered by points descending and then by name. A correct bucket earns 10 points, an adjacent bucket earns 3, and a non-adjacent bucket earns 0. The actual over total sums persisted ball runs, including extras. A prediction is settled once the over completes, or when its innings ends early.

When an over is settled, `prediction_result` and `leaderboard` Socket.IO events are emitted to authenticated clients in that match's room after the scoring transaction commits. When a demo match completes and its successor is created in the same transaction, `match_lifecycle` is emitted to clients in both match rooms:

```json
{
  "type": "match_lifecycle",
  "previousMatchId": "demo",
  "activeMatchId": "new-match-id",
  "status": "LIVE",
  "timestamp": "2026-12-27T00:00:00.000Z"
}
```

The home match centre follows the active demo match and refreshes its data on lifecycle events. Completed matches remain accessible by their original IDs.

```json
{
  "type": "prediction_result",
  "matchId": "demo",
  "predictionId": "prediction-id",
  "userId": "user-id",
  "userName": "User Name",
  "inningsNumber": 1,
  "overNumber": 4,
  "bucket": "6-10",
  "actualBucket": "11+",
  "points": 3
}
```

```json
{
  "type": "leaderboard",
  "matchId": "demo",
  "entries": [{ "rank": 1, "userId": "user-id", "userName": "User Name", "points": 10 }],
  "updatedAt": "2026-12-27T00:00:00.000Z"
}
```

The frontend signs in or creates an account using the existing authentication API and stores its access token and public user in browser local storage until sign-out. The prediction panel refreshes from API state and Socket.IO events; the leaderboard can be viewed without signing in, while live socket updates require authentication.

### Fan chat

`GET /api/chat/messages` is public and returns the newest 50 approved messages in chronological
order. `POST /api/chat/messages` requires `Authorization: Bearer <signed-jwt>` and accepts only a
message body; the sender is always derived from the authenticated account.

```json
{ "text": "What a delivery!" }
```

Messages are trimmed and must contain 1–500 characters. Posting is limited to 10 messages per
minute per client IP by each backend process. Multi-instance deployments should use a shared rate
limit store. Successful requests return HTTP 201 with the persisted message and its public sender
identity:

```json
{
  "data": {
    "message": {
      "id": "message-id",
      "text": "What a delivery!",
      "createdAt": "2026-12-27T00:00:00.000Z",
      "user": { "id": "user-id", "name": "User Name" }
    }
  }
}
```

Anonymous visitors can subscribe to new messages using a chat-only Socket.IO connection. This
handshake grants access only to the global chat room; match-room connections continue to require
valid authentication and a real match ID.

```ts
const chat = io('http://localhost:3000', {
  auth: { channel: 'chat' },
});

chat.on('chat_message', (message) => {
  console.log(message);
});
```

`chat_message` is emitted only after the message has been inserted successfully. The chat client
loads public history through the API and refreshes it on reconnect.

## Real-time match updates

The backend attaches Socket.IO to the same HTTP server as Express. Connections are authenticated with the access JWT and join a room for the requested match. Pass `matchId`, the last sequence already received as `since`, and the JWT in Socket.IO's `auth` options:

```ts
import { io } from 'socket.io-client';

const socket = io('http://localhost:3000', {
  auth: {
    matchId: 'demo',
    since: 10,
    token: '<signed-jwt>',
  },
});

socket.on('ball', (event) => {
  console.log(event);
});

socket.on('ready', ({ lastSeq }) => {
  console.log(`Replay complete at sequence ${lastSeq}`);
});
```

Persisted missed balls are replayed in ascending sequence order before the `ready` event. Live balls arriving during replay are buffered and deduplicated against replayed sequences. On reconnect, send the last `seq` received as `since`.

Each `ball` event is emitted only after its database transaction commits and has this shape:

```json
{
  "type": "ball",
  "seq": 11,
  "matchId": "demo",
  "innings": 1,
  "over": 2,
  "ball": 5,
  "runs": 4,
  "batterRuns": 4,
  "extras": 0,
  "extraType": "NONE",
  "wicket": null,
  "commentary": "Batter 1: FOUR!",
  "timestamp": "2026-12-27T00:00:00.000Z"
}
```

`over` and `ball` are one-based display positions. Wides and no-balls do not advance the legal-ball count, so the next delivery can share the same over/ball position. Innings end at the configured over limit, ten wickets, or when the second innings passes the first-innings total.

## Environment variables

Backend configuration is read from `backend/.env`:

| Variable                       | Purpose                                                          |
| ------------------------------ | ---------------------------------------------------------------- |
| `NODE_ENV`                     | Runtime environment                                              |
| `PORT`                         | Backend listen port                                              |
| `CORS_ORIGIN`                  | Single allowed browser origin                                    |
| `DATABASE_URL`                 | PostgreSQL connection URL                                        |
| `JWT_SECRET`                   | Private signing key; at least 32 characters                      |
| `JWT_ACCESS_TOKEN_TTL_SECONDS` | Access-token lifetime, 60–86400 seconds (default 900)            |
| `SIMULATOR_ENABLED`            | Start the demo simulator (`true` by default)                     |
| `SIMULATOR_INTERVAL_MS`        | Delivery interval, 250–3000 ms (default 3000)                    |
| `SIMULATOR_OVERS_PER_INNINGS`  | Overs per innings, 1–50 (default 20)                             |
| `SOCKET_MAX_CONNECTIONS`       | Maximum simultaneous Socket.IO connections (200)                 |
| `OLLAMA_BASE_URL`              | Local Ollama service base URL (default `http://localhost:11434`) |
| `OLLAMA_MODEL`                 | Ollama model tag (default `qwen2.5:1.5b`)                        |
| `OLLAMA_TIMEOUT_MS`            | AI request timeout, 1000–120000 ms (default 30000)               |

Generate a local JWT secret with `node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"` and store it in `backend/.env`. Do not commit `.env` or share the secret.

## Tests

From `backend`, run:

```powershell
npm test
```

The test command creates a uniquely named temporary `krikbuzz_test_*` PostgreSQL schema, applies the committed migrations, seeds its demo match, and inserts test-only match/ball records. It runs authentication, match API, AI provider-mock, chat, simulator, prediction scoring, leaderboard, persistence, replay/reconnect, and Socket.IO event tests, then drops only that generated schema; it does not reset or delete the development `public` schema. The configured database role must be allowed to create and drop schemas. There is no frontend test script in the current package.

## Build and quality checks

From each application directory:

```powershell
npm run build
```

From the repository root, install the root tooling with `npm install`, then run:

```powershell
npm run lint
npm run format:check
npm run build:frontend
npm run build:backend
```

The backend's production entry point is `backend/dist/index.js` and can be started with `npm start` from `backend` after building. The frontend production assets are emitted to `frontend/dist`; preview them with `npm run preview` from `frontend`.

## Deployment status and guidance

No deployment provider configuration or public deployment URL is included in this repository, and
no public deployment has been tested. The following are build/runtime steps, not a claim that the
application is deployed:

1. Provision PostgreSQL and set the backend environment variables in the deployment environment;
   do not copy credentials into source control.
2. Apply committed migrations with `npm run db:deploy` from `backend`.
3. Make a compatible Ollama server with `qwen2.5:1.5b` reachable from the backend. If Ollama is
   unavailable, Ask Match AI requests return HTTP 503; the backend does not fall back to a hosted
   AI provider.
4. Build the backend with `npm run build` from `backend`, then run `npm start`.
5. Build the frontend with `npm run build` from `frontend` and host the contents of `frontend/dist`
   as static files.
6. Configure the frontend host or reverse proxy to forward `/api` and `/socket.io` to the backend.
   The `/socket.io` path must support WebSocket upgrades. Set `CORS_ORIGIN` to the browser origin.

The Vite proxy is development-only. Production hosting, HTTPS termination, proxy configuration,
multi-instance Socket.IO delivery, and the public URL remain deployment responsibilities and have
not been verified here. Docker configuration is not provided.

## Prisma

After configuring `backend/.env` and creating the database, use these commands from `backend`:

```powershell
npm run db:validate
npm run db:generate
npm run db:migrate
npm run db:seed
```

`db:migrate` applies migrations during development. Use `db:deploy` to apply committed migrations without creating new ones. The seed is safe to rerun: it ensures the `demo` match and its two empty innings exist. It does not create users, predictions, chat messages, or ball records. Unknown venue and schedule details remain unset.

Ball inserts, updates, and deletes maintain innings runs, wickets, extras, and legal-ball totals in PostgreSQL. Wides and no-balls (including no-ball byes and leg-byes) do not count as legal balls; byes and leg-byes do.
