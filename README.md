# ShortLink

> A small URL shortener with a browser interface and REST API, built to get the API plumbing right: cursor pagination, idempotency keys, per-client rate limiting, and versioned endpoints.

![Node.js](https://img.shields.io/badge/Node.js-20+-339933?logo=nodedotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white)
![Tests](https://img.shields.io/badge/tests-Vitest-6E9F18?logo=vitest&logoColor=white)

Shortening a URL is the boring part. The point of this project is everything around it: the four concerns that separate a toy endpoint from an API other people can safely build on. One resource (`links`), four concerns done properly. No auth, no analytics, no custom domains, deliberately kept small.

## Table of contents

- [Highlights](#highlights)
- [Architecture](#architecture)
- [Quickstart](#quickstart)
- [Web interface](#web-interface)
- [API reference](#api-reference)
- [Cursor-based pagination](#cursor-based-pagination)
- [Idempotency keys](#idempotency-keys)
- [Rate limiting](#rate-limiting)
- [Versioning: how `/v2` would slot in](#versioning-how-v2-would-slot-in)
- [Configuration](#configuration)
- [Project layout](#project-layout)
- [Tests](#tests)
- [Design choices](#design-choices)
- [Limitations](#limitations)

## Highlights

| Concern | What it does | Why it matters |
|---|---|---|
| **Cursor pagination** | Newest-first lists with an opaque `nextCursor` | No skipped or duplicated rows when data changes mid-walk |
| **Idempotency keys** | Retried `POST`s replay the original response | A flaky network can't create two links |
| **Rate limiting** | Per-client token bucket with standard headers | Fair usage, and a clear `429`, never a silent drop |
| **Versioning** | Everything programmatic lives under `/v1` | A `/v2` can ship without breaking existing clients |

![alt text](image.png)

## Architecture

```mermaid
flowchart LR
    C1["POST /v1/links<br/>(Idempotency-Key)"] --> RL
    C2["GET /v1/links<br/>(cursor paginated)"] --> RL
    subgraph API["ShortLink (Express)"]
        RL["Rate limit<br/>token bucket"] --> ID["Idempotency<br/>cache + replay"]
        ID --> H["Route handlers<br/>/v1/links"]
        R["GET /:code<br/>redirect"]
    end
    C3["GET /:code<br/>(public short link)"] --> R
    H --> DB[("SQLite<br/>links<br/>idempotency_keys<br/>rate_limit_buckets")]
    R --> DB
```

Rate limiting and idempotency are middleware, so route handlers only deal with the resource itself. The public redirect sits outside `/v1` and outside the rate limiter.

## Quickstart

You need **Node.js 20+**.

```bash
npm install
npm start          # listens on http://localhost:3000
```

Open **http://localhost:3000** in your browser to use the ShortLink form. If port `3000` is already in use, start the app on another port, for example `PORT=3001 npm start`, and open that port instead.

By default it writes to a `shortlink.db` SQLite file in the project root. See [Configuration](#configuration) to change that.

**Create a link** (the `Idempotency-Key` header is required):

```bash
curl -X POST http://localhost:3000/v1/links \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: my-first-key' \
  -d '{"url":"https://example.com/a/very/long/path"}'
```

```json
// 201 Created
{
  "code": "Lm3sN0c",
  "url": "https://example.com/a/very/long/path",
  "shortUrl": "http://localhost:3000/Lm3sN0c",
  "createdAt": "..."
}
```

**Follow the short link:**

```bash
curl -i http://localhost:3000/Lm3sN0c
# 302 Found
# Location: https://example.com/a/very/long/path
```

**List, fetch, delete:**

```bash
curl 'http://localhost:3000/v1/links?limit=20'
curl http://localhost:3000/v1/links/Lm3sN0c
curl -X DELETE http://localhost:3000/v1/links/Lm3sN0c   # 204 No Content
```

## Web interface

The home page (`GET /`) provides a simple form for creating short links without using `curl`. Enter a valid `http` or `https` URL and select **Get ShortLink**. The generated link appears below the form, where it can be opened or copied. The page sends requests to `POST /v1/links`, so it uses the same validation, rate limiting, and idempotency behavior as other API clients.

## API reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/` | Browser-based form for creating short links. |
| `POST` | `/v1/links` | Create a short link. Requires `Idempotency-Key`. |
| `GET` | `/v1/links/:code` | Get one link's details. |
| `GET` | `/v1/links` | List links, cursor-paginated (`?cursor=&limit=`). |
| `DELETE` | `/v1/links/:code` | Delete a link. `204` on success. |
| `GET` | `/:code` | Public redirect to the long URL. **Not versioned.** |

The redirect lives outside `/v1` on purpose: the short links people paste around are the product's stable public surface and shouldn't carry an API version.

**Status codes you'll see**

| Code | When |
|---|---|
| `201` | Link created |
| `204` | Link deleted |
| `302` | Redirect from `/:code` |
| `409` | Idempotency key reused with a different body |
| `429` | Rate limit exceeded (includes `Retry-After`) |

**Link object**

```json
{
  "code": "Lm3sN0c",
  "url": "https://example.com/a/very/long/path",
  "shortUrl": "http://localhost:3000/Lm3sN0c",
  "createdAt": "..."
}
```

## Cursor-based pagination

`GET /v1/links?limit=20` returns the newest links first plus a `nextCursor`. Pass it back as `?cursor=...` for the next page. `nextCursor` is `null` on the last page.

```json
{
  "items": [
    { "code": "...", "url": "...", "shortUrl": "...", "createdAt": "..." }
  ],
  "nextCursor": "MTcyMDAwMDAwMC41"
}
```

> The cursor is opaque. Internally it's base64url over the last item's `(created_at, id)` pair, but that's an implementation detail. Don't parse it, just echo it back.

### Why not `?offset=`?

Because the list changes under you. With offset paging, deleting a link between page 1 and page 2 shifts everything up and you silently **skip** a row. Creating one pushes everything down and you see a **duplicate**. A cursor pins your position to a stable sort key instead of a moving row count.

```
sorted newest-first:   E   D   C   B   A
page 1 (limit 2):     [E   D]                  nextCursor points just past D
                            │
  ...C gets deleted, F gets created...
                            │
page 2 (cursor, 2):        [B   A]             query is "rows older than D"
```

Deleting `C` doesn't skip `B`, and creating `F` (newer than the cursor) doesn't duplicate onto page 2. The whole thing is one row-value comparison:

```sql
WHERE (created_at, id) < (:cursor_created_at, :cursor_id)
ORDER BY created_at DESC, id DESC
LIMIT :limit
```

`id` is the tiebreaker that keeps the order total even when several links share the same millisecond timestamp. [`tests/pagination.test.ts`](tests/pagination.test.ts) deletes and inserts links mid-walk and asserts nothing is skipped or repeated.

## Idempotency keys

`POST /v1/links` requires an `Idempotency-Key` header so a retried request (dropped connection, impatient client, flaky network) doesn't create two links.

```mermaid
flowchart TD
    A["POST /v1/links<br/>Idempotency-Key: K"] --> B{"Key K seen<br/>in last 24h?"}
    B -- No --> C["Create link<br/>cache status + body under K"]
    C --> D["201 Created"]
    B -- Yes --> E{"Same body<br/>hash?"}
    E -- Yes --> F["Replay cached response<br/>Idempotency-Replayed: true"]
    E -- No --> G["409 Conflict<br/>same key, different body"]
```

- **Replay:** same key and same body returns the original response with `Idempotency-Replayed: true`.
- **Conflict:** same key with a different body is a client bug, so it gets a `409`.
- **Expiry:** keys expire after 24 hours; after that the key is treated as never seen.
- **Body comparison:** the JSON is hashed with sorted keys, so `{a, b}` and `{b, a}` count as the same request.

## Rate limiting

A per-client **token bucket**. Each client (identified by the `X-API-Key` header, falling back to IP) starts with a full bucket of **60 tokens** and earns **1 token back per second**. Each request spends one token. An empty bucket returns `429`, never a silent drop.

Every response carries the standard headers:

```
X-RateLimit-Limit: 60        # bucket capacity
X-RateLimit-Remaining: 57    # tokens left
X-RateLimit-Reset: 3         # seconds until the bucket is full again
```

A `429` additionally sends `Retry-After` with the number of seconds until the next token.

Token bucket was chosen over a sliding window because it's easy to reason about (capacity + refill rate) and easy to test with a fake clock. See [`tests/rateLimit.test.ts`](tests/rateLimit.test.ts).

## Versioning: how `/v2` would slot in

Every programmatic route lives under `/v1`, mounted as its own router in `src/app.ts`:

```ts
const v1 = express.Router();
v1.use(rateLimit(db));
v1.use("/links", linksRouter(db));
app.use("/v1", v1);
```

Adding a `/v2` that, say, changes the response shape of `links` is purely additive and never touches `/v1`:

```ts
// src/routes/v2/links.ts  <- new file, old one stays put
app.use("/v1", v1);        // existing clients keep working
app.use("/v2", v2);        // new clients opt in
```

Routers share the service and DB layer and differ only in request/response mapping, so a v2 is usually a thin adapter over the same `src/db` functions rather than a fork of everything. Clients pinned to `/v1` are unaffected until they choose to migrate.

## Configuration

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | Port the server listens on |
| `DB_PATH` | `shortlink.db` | SQLite file path. Use `:memory:` for a throwaway in-memory database |

Other tunables (rate-limit capacity and refill, idempotency TTL, short-code length) live in [`src/config.ts`](src/config.ts).

## Project layout

```
public/
└── index.html              browser UI for creating and copying short links
src/
├── routes/
│   ├── v1/links.ts          create / get / list / delete
│   └── redirect.ts          GET /:code
├── middleware/
│   ├── idempotency.ts       cache + replay by Idempotency-Key
│   └── rateLimit.ts         token bucket per client
├── pagination/cursor.ts     opaque cursor encode / decode
├── db/
│   ├── schema.ts            SQLite connection + migrations
│   └── links.ts             link queries
├── shortcode.ts             base62 code generator
├── config.ts                tunables (limits, TTLs, code length)
├── app.ts                   wires middleware + routes onto Express
└── server.ts                entry point
```

## Tests

```bash
npm test
```

Vitest against a **real in-memory SQLite database** (no mocked DB). Coverage:

- CRUD and the redirect
- Pagination under mutation (deletes and inserts mid-walk)
- Idempotency: replay, conflict, and TTL expiry
- Rate limiting: limit, refill, and per-client isolation (using a fake clock)

## Design choices

| Choice | Over | Reason |
|---|---|---|
| **Express** | Fastify | Nothing here needs Fastify's schema tooling |
| **SQLite** (`better-sqlite3`) | Postgres | One-file storage and zero setup for a demo-sized project. The `src/db` layer is small enough to swap later |
| **Token bucket** | Sliding window | Simpler to explain and to test |
| **Cursor** | Offset | Stable under concurrent inserts and deletes |
| **Unversioned redirect** | `/v1/:code` | Public short links must stay stable forever |

## Limitations

Scope is deliberately small. There is no authentication (`X-API-Key` only identifies a client for rate limiting), no analytics, no custom domains, and storage is a single SQLite file, so it runs as one instance.