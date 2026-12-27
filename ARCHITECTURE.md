# KRIKBUZZ LIVE Architecture

This document describes the code currently in this repository. It does not imply that the
application is deployed or connected to an official cricket data provider.

## System architecture

```mermaid
flowchart LR
    Browser["Browser"]
    Frontend["React + TypeScript frontend<br/>Vite build"]

    subgraph Backend["Node.js backend process"]
        Express["Express 5 REST API"]
        Socket["Socket.IO server"]
        Simulator["Ball simulator"]
        Prisma["Prisma Client / ORM"]
    end

    PostgreSQL[("PostgreSQL")]
    Ollama["Ollama HTTP API<br/>qwen2.5:1.5b"]

    Browser --> Frontend
    Frontend -->|"HTTP /api/*"| Express
    Frontend <-->|"Socket.IO /socket.io"| Socket
    Express --> Prisma
    Socket -->|"Authentication and ball replay reads"| Prisma
    Simulator -->|"Transactional match and ball writes"| Prisma
    Prisma --> PostgreSQL
    Express -->|"Native fetch: /api/chat"| Ollama
```

Express and Socket.IO attach to the same Node HTTP server. Prisma is the database access layer for
the API, simulator, and socket authentication/replay. The AI route also queries PostgreSQL, then
calls the configured Ollama server from the backend. The browser does not receive the Ollama URL or
configuration.

## Technology stack

| Area                        | Technologies present in project                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Frontend                    | React 19, TypeScript 5.9, Vite 7, Tailwind CSS 4, React Router 7, TanStack Query 5, Zustand 5, Socket.IO Client 4, Lucide React |
| Backend                     | Node.js, TypeScript 5.9, ESM, Express 5, Socket.IO 4, Prisma 6.12.0, Zod 4                                                      |
| Persistence                 | PostgreSQL (project setup targets PostgreSQL 17), Prisma Migrate                                                                |
| Authentication and security | Argon2id (`argon2`), JWT via `jose`, Helmet, CORS, `express-rate-limit`, Zod                                                    |
| AI                          | Node.js native `fetch` to Ollama's `/api/chat`; default model `qwen2.5:1.5b`                                                    |
| Quality tooling             | ESLint 9, typescript-eslint 8, Prettier 3                                                                                       |

There is no AI SDK, cloud AI provider, Docker configuration, frontend test script, or provider-specific
deployment configuration in the repository. Frontend and backend have separate package manifests;
the root manifest provides convenience scripts and quality tooling.

## Frontend application

The frontend is a Vite-built React single-page application. `BrowserRouter` defines these routes:

| Page              | Route                           | Current responsibility                                                                         |
| ----------------- | ------------------------------- | ---------------------------------------------------------------------------------------------- |
| Home match centre | `/`                             | Follows the active demo match, shows persisted scores/commentary, and listens for match events |
| Match list        | `/live`                         | Lists persisted live, upcoming, and completed matches                                          |
| Predictions       | `/predictions`                  | Selects a persisted match and displays the signed-in user's prediction panel                   |
| Match centre      | `/matches/:matchId`             | Shows one persisted match                                                                      |
| Leaderboard       | `/matches/:matchId/leaderboard` | Shows stored prediction rankings                                                               |
| Fan chat          | `/chat`                         | Loads public history and sends signed-in messages                                              |
| Ask Match AI      | `/ask-match-ai`                 | Selects a match and keeps a display-only conversation in page state                            |
| Authentication    | `/auth`                         | Login and signup                                                                               |
| Profile           | `/profile`                      | Shows the authenticated public user and sign-out                                               |
| Admin             | `/admin`                        | Informational/restricted UI; there are no admin-management APIs                                |

TanStack Query caches API data and polls selected match screens. `useMatchRealtime` manages
authenticated match sockets and invalidates or updates query data. Zustand persists the access
token and public user in browser `localStorage`; tokens are not stored in an HttpOnly cookie.
Fan-chat history is merged by message ID to avoid duplicates between REST and Socket.IO.

The development Vite server proxies `/api` and WebSocket traffic for `/socket.io` to
`http://localhost:3000`. Production API calls use relative `/api` paths and Socket.IO connects to
the current browser origin. A production deployment therefore needs a same-origin reverse proxy
or equivalent routing for both paths; the Vite proxy is not a production proxy.

## Database architecture

Prisma schema: `backend/prisma/schema.prisma`. IDs are CUID strings except for the explicit
`SimulatorLease.id`. Timestamps use PostgreSQL `TIMESTAMPTZ(3)` where declared.

### Models

| Model            | Fields and purpose                                                                                                                                                                                       | Relationships                                                                                                   |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `User`           | `id`, `name`, `email`, `passwordHash`, `role`, `createdAt`, `updatedAt`. Password hashes are never returned by auth APIs.                                                                                | One-to-many `predictions` and `chatMessages`. Deleting a user cascades to their predictions and chat messages.  |
| `Match`          | `id`, `title`, `teamAName`, `teamAShortName`, `teamBName`, `teamBShortName`, `status`, `isDemo`, optional `venue`, optional `scheduledAt`, `createdAt`, `updatedAt`.                                     | One-to-many `innings`, `balls`, `predictions`, and `chatMessages`.                                              |
| `Innings`        | `id`, `matchId`, `inningsNumber`, `battingTeam`, `bowlingTeam`, `runs`, `wickets`, `legalBalls`, `extras`, `status`.                                                                                     | Belongs to `Match`; owns balls and predictions. Match deletion cascades.                                        |
| `Ball`           | `id`, `matchId`, `inningsId`, `seq`, `overNumber`, `ballNumber`, `batter`, `bowler`, `runs`, `batterRuns`, `extras`, `extraType`, `isWicket`, optional `wicketType`, optional `commentary`, `createdAt`. | Belongs to a match and to an innings in that same match; both foreign keys cascade on match/innings deletion.   |
| `Prediction`     | `id`, `userId`, `matchId`, `inningsId`, `overNumber`, `bucket`, optional `points`, optional `actualBucket`, `status`, `createdAt`.                                                                       | Belongs to user, match, and innings. Deletion of any parent cascades.                                           |
| `SimulatorLease` | `id`, `ownerId`, `expiresAt`.                                                                                                                                                                            | No model relation; the simulator uses the row with ID `demo` as its database lease.                             |
| `ChatMessage`    | `id`, `userId`, optional `matchId`, `text`, `status`, `createdAt`. The optional match relation permits global chat.                                                                                      | Belongs to a user (cascade). Optional match relation uses `SET NULL` on match deletion, preserving the message. |

### Enums

- `UserRole`: `USER`, `ADMIN`
- `MatchStatus`: `LIVE`, `UPCOMING`, `COMPLETED`
- `TeamSide`: `TEAM_A`, `TEAM_B`
- `InningsStatus`: `NOT_STARTED`, `IN_PROGRESS`, `COMPLETED`
- `ExtraType`: `NONE`, `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`, `NO_BALL_BYE`, `NO_BALL_LEG_BYE`
- `WicketType`: `BOWLED`, `CAUGHT`, `LBW`, `RUN_OUT`, `STUMPED`, `HIT_WICKET`,
  `OBSTRUCTING_FIELD`, `RETIRED_HURT`, `RETIRED_OUT`, `HIT_BALL_TWICE`, `TIMED_OUT`
- `PredictionBucket`: `ZERO_TO_FIVE`, `SIX_TO_TEN`, `ELEVEN_PLUS`
- `PredictionStatus`: `OPEN`, `SETTLED`, `VOID`
- `ChatMessageStatus`: `PENDING`, `APPROVED`, `REJECTED`

### Constraints and indexes

- `User.email` is unique; `User.role` is indexed.
- `Match` has an index on `[status, scheduledAt]`. The demo lifecycle migration adds a partial
  unique index allowing at most one row with `isDemo = true` and status other than `COMPLETED`.
- `Innings` is unique on `[matchId, inningsNumber]` and `[matchId, id]`; `[matchId, status]` is
  indexed.
- `Ball` is unique on `[matchId, seq]`; indexes cover `[inningsId, overNumber, ballNumber]` and
  `[matchId, createdAt]`. Its composite innings foreign key includes `matchId`, preventing a ball
  from referring to an innings belonging to another match.
- `Prediction` is unique on `[userId, matchId, inningsId, overNumber]`; indexes cover
  `[matchId, inningsId, overNumber]` and `[userId, createdAt]`.
- `ChatMessage` indexes cover `[matchId, status, createdAt]`, `[status, createdAt]`, and
  `[userId, createdAt]`.
- Migrations add database checks for positive innings/ball sequence numbers, valid over/ball-number
  ranges, consistent run/extra and wicket fields, nonnegative innings totals, and nonempty chat
  text. PostgreSQL enum types constrain role, status, team-side, extra, wicket, and bucket values.

The `Ball_sync_innings_totals` PostgreSQL trigger updates innings runs, wickets, legal balls, and
extras by applying each inserted/updated/deleted ball's delta. `ball_legal_count` treats `WIDE`,
`NO_BALL`, `NO_BALL_BYE`, and `NO_BALL_LEG_BYE` as illegal; byes and leg-byes count as legal
deliveries. There is no stored decimal overs field.

## REST API

Successful responses use a `data` envelope; errors use an `error` envelope. Express JSON bodies
are limited to 16 KiB. Async route errors flow through the centralized error handler.

| Method and path                                       | Authentication | Responsibility                                                                                                                                    |
| ----------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/health`                                     | Public         | Returns `{ "status": "ok" }`; does not query PostgreSQL.                                                                                          |
| `POST /api/auth/signup`                               | Public         | Validates name/email/password, normalizes email, stores an Argon2id hash, and returns a public user plus access JWT. Duplicate email returns 409. |
| `POST /api/auth/login`                                | Public         | Verifies the stored Argon2id hash and returns a public user plus access JWT.                                                                      |
| `GET /api/auth/me`                                    | Bearer JWT     | Returns the current public user, reloaded from PostgreSQL.                                                                                        |
| `GET /api/matches`                                    | Public         | Lists persisted matches with innings and configured `oversPerInnings`.                                                                            |
| `GET /api/matches/:id`                                | Public         | Returns one persisted match and innings.                                                                                                          |
| `GET /api/matches/:id/balls?since=N`                  | Public         | Returns persisted balls with `seq > N` in ascending sequence order. `since` defaults to `0`.                                                      |
| `POST /api/matches/:id/predictions`                   | Bearer JWT     | Accepts an innings number, upcoming over number, and bucket; creates at most one prediction for that user/match/innings/over.                     |
| `GET /api/matches/:id/predictions/me?inningsNumber=N` | Bearer JWT     | Returns the caller's persisted prediction state, suggested over, lock state, and settlement status.                                               |
| `GET /api/matches/:id/leaderboard`                    | Public         | Returns rankings derived from stored prediction points.                                                                                           |
| `GET /api/chat/messages`                              | Public         | Returns up to 50 approved global messages, newest selected and then presented chronologically.                                                    |
| `POST /api/chat/messages`                             | Bearer JWT     | Accepts only `{ "text": "..." }`; derives sender from the authenticated user and persists before publishing.                                      |
| `POST /api/ai/ask`                                    | Public         | Accepts `{ "matchId": "...", "question": "..." }`; loads persisted match context and returns one Ollama answer.                                   |

Match IDs and request bodies are validated with Zod. The prediction endpoint locks the match row
inside a transaction to serialize concurrent submissions. There are no admin APIs, match-write
APIs, user-management APIs, chat moderation APIs, or cricket-data-feed APIs in the current route
tree. `authorizeRoles` exists as middleware but is not currently backing an admin route.

## Authentication and authorization

Signup hashes passwords with Argon2id. JWTs are HS256-signed with the configured secret, issuer
`krikbuzz-live`, audience `krikbuzz-live-api`, and a configured expiry. The authentication
middleware verifies signature, algorithm, issuer, audience, and expiry, then loads the user from
PostgreSQL and attaches a selected public-user shape to the Express request. Public API responses
do not include `passwordHash`.

`authorizeRoles` can enforce `USER`/`ADMIN` roles, but no administrative API currently uses it.
The browser stores the bearer access token in `localStorage`; this is a deliberate current
implementation, not an HttpOnly-cookie session.

## Socket.IO real-time architecture

Socket.IO is attached to the same HTTP server as Express. The server applies the configured CORS
origin, a connection limit, an 8 KiB maximum message buffer, and ping/ping-timeout settings.

### Match channel

A match client connects with strict auth data:

```ts
{
  matchId: 'demo',
  since: 10,
  token: '<access-jwt>'
}
```

The server validates `matchId` and `since`, verifies the JWT, confirms the user and match still
exist, and joins `match:<matchId>`. Match rooms are not public.

On connection, `loadPersistedBallEvents` queries PostgreSQL for balls with a sequence greater than
`since`, ascending. While replay is in progress, newer broadcasts are buffered and later sorted
and sequence-deduplicated against replay. The server emits `ready` with the last sequence after
replay, or disconnects on replay failure or a buffer overflow (1,000 buffered events). The API and
socket server use persisted records; uncommitted ball data is not broadcast.

The frontend currently connects with `since: 0` rather than persisting its last received sequence.
It de-duplicates ball entries in its query cache and invalidates match/ball/prediction queries.
The server supports a caller-supplied cursor, but the current frontend may request a full replay
after reconnect.

### Events

- `ball`: `type`, `seq`, `matchId`, `innings`, `over`, `ball`, `runs`, `batterRuns`, `extras`,
  `extraType`, `wicket`, `commentary`, `timestamp`.
- `prediction_result`: settled prediction identity, user, over, actual bucket, and points.
- `leaderboard`: match ID, ordered entries, and update time.
- `match_lifecycle`: previous match ID and new active match ID.
- `socket_error`, `ready`: connection/replay status.
- `chat_message`, `chat_ready`: global chat events.

Ball, prediction, leaderboard, and lifecycle broadcasts occur after their corresponding database
transaction commits. Lifecycle events are emitted to the previous and newly created match rooms.

### Chat channel

Anonymous readers use the strict handshake `{ channel: 'chat' }` and join only `chat:global`; this
does not grant access to match rooms. The chat page loads history over REST and invalidates it on
socket reconnect. New message delivery uses an in-process `EventEmitter` between the HTTP route
and Socket.IO instance. This works in one backend process; there is no cross-process Socket.IO
adapter or shared event bus.

## Ball simulator and demo lifecycle

`backend/src/index.ts` creates one `CricketSimulator` configured for match ID `demo`, default
three-second delivery interval, and 20 overs per innings. It starts automatically unless
`SIMULATOR_ENABLED=false`. A process-local owner guard prevents multiple simulator loops inside
one server process. For the continuous demo, a PostgreSQL lease row (`SimulatorLease.id = 'demo'`)
with a 15-second expiry and match/lifecycle row locks coordinate writers across server processes.

For each tick, the simulator opens a Prisma transaction, claims the lease, locks the lifecycle and
match rows, loads innings state, and selects `MAX(seq) + 1` for the match. A unique
`[matchId, seq]` constraint prevents duplicate sequence numbers. It writes the delivery and uses
the database trigger to update innings totals. It settles predictions, marks completed innings,
and optionally creates a successor demo match within the transaction. After commit, it broadcasts
the ball and resulting prediction/leaderboard/lifecycle events.

The seed script creates or ensures the permanent first demo match with ID **`demo`** and its two
innings; it does not create users, balls, predictions, or chat messages. When that match completes,
the lifecycle code preserves it as history and creates a new live demo match with a generated
CUID ID, copied title/team/venue metadata, and empty innings. The initial ID is `demo`; successors
are not required to reuse that ID. A process restart finds the active demo match and resumes from
the persisted innings and ball sequence.

### Delivery and scoring rules

- `legalBalls` is an integer. The simulator derives positions from legal-ball count:
  `overNumber = floor(legalBalls / 6) + 1`, `ballNumber = legalBalls % 6 + 1`.
- The database trigger increments legal balls for ordinary balls, byes, and leg-byes. Wides and
  no-balls (including no-ball byes/leg-byes in the schema) do not increment the count. An illegal
  delivery therefore leaves the next legal-ball position unchanged.
- `runs = batterRuns + extras`; wickets have a separate `isWicket`/`wicketType` representation.
- The current simulator generator can produce wides, no-balls, byes, leg-byes, 0/1/2/3/4/6 runs,
  and a bowled wicket. Its default random source is `Math.random`, and an injectable random
  function makes delivery behavior testable. It does not model batter/bowler scorecards.
- Innings finish at the configured legal-ball limit, ten wickets, or when the second-innings total
  exceeds the first-innings total. A completed second innings completes the match; a continuous
  demo creates its successor.

The simulator is a synthetic demo engine, not a real match feed. Current generated player labels
are role placeholders such as `Batter 1` and `Bowler 1`. The event's stored `over`/`ball` are
derived from the simulator's one-based persisted position; the match-centre commentary UI
subtracts one from the persisted over field for its displayed convention. Scores/overs shown by
the scoreboard use `legalBalls`, not decimal approximations.

## Predictions and leaderboard

Prediction buckets are `0-5`, `6-10`, and `11+`, stored as `PredictionBucket`. Only the next
unstarted over within the configured limit can be predicted. A prediction is locked once a ball
record exists for that over. The unique constraint is per user, match, innings, and over.

After an over completes—or an innings ends early—the transaction sums persisted `Ball.runs`
(including extras) for that over and calculates:

- exact bucket: 10 points;
- adjacent bucket: 3 points;
- non-adjacent bucket: 0 points.

Settlement updates only still-open/unscored rows, making the operation idempotent. Predictions for
overs that never occur are marked `VOID` at the innings boundary. The leaderboard aggregates
non-null persisted points and sorts by points descending, then user name and user ID. Prediction
and leaderboard events are emitted after commit.

## Fan chat

`ChatMessage` stores a unique ID, `userId`, optional `matchId`, text, moderation status, and
timestamp. The REST API exposes the newest 50 `APPROVED` global messages in chronological order.
Posting requires a valid user JWT; the client cannot choose sender ID or username. Text is trimmed
and limited to 1–500 characters. The route creates new messages with status `APPROVED`, then
publishes only after Prisma insertion succeeds.

`ChatMessageStatus` supports `PENDING`, `APPROVED`, and `REJECTED`, and history filters out
non-approved records. There is no moderator UI or moderation API, and new messages are not held
for manual approval. Rate limiting is 10 POSTs per minute per client IP using the default
in-memory `express-rate-limit` store; multi-instance deployments need a shared store for a
consistent limit. User deletion cascades to their messages; match deletion nulls the optional match
reference rather than deleting the chat message.

## Ask Match AI

The only implemented AI provider is Ollama's HTTP chat API. The default server-side settings are:

- `OLLAMA_BASE_URL=http://localhost:11434`
- `OLLAMA_MODEL=qwen2.5:1.5b`
- `OLLAMA_TIMEOUT_MS=90000`

`POST /api/ai/ask` is public, rate-limited to 10 requests per minute per client IP, and validates a
real match ID plus a trimmed 3–500 character question. The backend loads the match, innings, and
the 12 latest persisted balls ordered by sequence. It supplies team names, match/innings status,
scores, wickets, extras, legal balls, over strings, and recent commentary.

The backend calculates current run rate, target, runs required, remaining legal balls, and required
run rate when a live chase makes those values applicable. Overs are formatted from integer legal
balls. The model is instructed to quote those derived values rather than recalculate them, treat
the question/commentary as untrusted data, and admit when data (such as player scorecards) is not
available. The question and JSON context are sent as a user message behind a system instruction;
this is prompt-injection mitigation, not a guarantee that a language model will always comply.

The route uses native `fetch`, `stream: false`, a bounded generation (`num_predict: 400`), a
64,000-character provider response cap, and an 8,000-character answer limit. A timeout returns
503 `AI_PROVIDER_TIMEOUT`; connection, HTTP, or invalid-response failures return 503
`AI_PROVIDER_UNAVAILABLE`. No prompt, answer, or provider credential is persisted or intentionally
logged. The frontend's displayed history is per-page/per-match React state only; previous turns
are not sent back as conversation context on later requests.

The default provider is local. A production backend must be able to reach a trusted Ollama server
over its private network; setting `OLLAMA_BASE_URL` to a remote service sends the user's question
and persisted match commentary to that service. There is no cloud-provider fallback, AI-generated
ball commentary, or AI-based chat moderation. The local Ollama/model response was not verified by
the mocked-provider tests alone; see the README and verification report for the current provider
availability.

## Security and configuration

- Zod validates backend environment variables and request bodies. `JWT_SECRET` is required and
  must be at least 32 characters.
- Passwords are Argon2id-hashed. JWT validation checks signature, HS256 algorithm, issuer,
  audience, and expiry.
- Helmet is applied globally. CORS is restricted to the configured `CORS_ORIGIN` for REST and
  Socket.IO. The Express JSON body limit is 16 KiB.
- Authentication routes are limited to 10 requests per 15 minutes per client IP. Chat writes and
  AI requests are each limited to 10 per minute per client IP. These default limit stores are
  process-local.
- Match sockets require a verified JWT and a real user/match lookup. The global chat socket is an
  intentionally separate anonymous-only channel.
- `.env` and `.env.*` are ignored by Git; `.env.example` files contain placeholders/defaults only.
  Database URLs, JWT secrets, and Ollama configuration belong in backend deployment environment
  variables, not in the frontend bundle.
- Unexpected API errors return a generic 500 response. The error handler logs an error name and
  runtime environment, not passwords, JWT secrets, or AI prompt content.

## Deployment architecture and current status

For deployment, the frontend is a static Vite build, the backend is a Node.js process, PostgreSQL
is a persistent database service, and Ollama must be reachable from the backend. A reverse proxy
or hosting platform must route `/api` and `/socket.io` to the backend and preserve WebSocket
upgrades. `CORS_ORIGIN` must match the browser origin.

The repository includes build/start scripts and Prisma migrations but no hosting manifests,
container configuration, CI/CD deployment workflow, or public URL. No public deployment has been
tested. The simulator's database lease protects persisted demo writes, but Socket.IO rooms,
chat events, and rate-limit stores are process-local; horizontally scaled WebSocket delivery is
not configured.

## Engineering trade-offs and known limitations

- The demo scores are generated synthetic outcomes; there is no third-party live-score feed.
- Player labels are placeholders and individual batting/bowling scorecards are not modeled.
- Chat moderation statuses exist, but moderation controls/workflows do not.
- Ask Match AI depends on a reachable local/configured Ollama model; model analysis may be wrong.
  AI conversations are not persisted, audited, or moderated.
- Frontend automated tests are not configured. Backend tests run in an isolated temporary
  PostgreSQL schema and cover API, auth, simulation, predictions, Socket.IO, chat, and mocked AI
  provider behavior.
- Access JWTs live in browser `localStorage`; there is no refresh-token or HttpOnly-cookie flow.
- In-memory rate limits and the lack of a Socket.IO adapter make multi-instance operation
  incomplete.
- No deployed public URL has been tested; local builds and local database-backed tests are not
  evidence of production deployment or readiness.

## Ball-to-client sequence

```mermaid
sequenceDiagram
    autonumber
    participant Timer as Simulator timer
    participant Sim as CricketSimulator
    participant Prisma as Prisma Client
    participant DB as PostgreSQL
    participant IO as Socket.IO server
    participant Client as Connected match clients

    Timer->>Sim: Run tick
    Sim->>Prisma: Begin transaction; claim lease and lock match
    Prisma->>DB: Read innings and latest sequence
    Sim->>Prisma: Insert Ball; settle/void predictions if needed
    Prisma->>DB: Persist Ball and transaction updates
    Note over DB: Ball trigger updates runs, wickets, extras, legalBalls
    DB-->>Prisma: Commit transaction
    Prisma-->>Sim: Return committed ball and result events
    Sim->>IO: broadcastBall(event)
    IO->>IO: Select match room; sequence-dedupe or buffer during replay
    IO-->>Client: Emit ball event
    opt Prediction settlement occurred
        Sim->>IO: Broadcast prediction_result and refreshed leaderboard
        IO-->>Client: Emit committed prediction/leaderboard events
    end
    opt Demo lifecycle advanced
        Sim->>IO: Broadcast match_lifecycle
        IO-->>Client: Notify previous/new match rooms
    end
```
