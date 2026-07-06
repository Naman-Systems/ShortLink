# ShortLink

A small URL shortener REST API. Shortening a URL is the boring part — the
point of this project is the API plumbing around it: cursor-based pagination,
idempotency keys, per-client rate limiting, and versioned endpoints that can
grow a `/v2` without breaking `/v1`.

One resource (`links`), four concerns done properly. No auth, no analytics, no
custom domains — deliberately kept small.

```
  POST /v1/links ─────────▶ ┌───────────────────────────────┐
  (Idempotency-Key)         │           ShortLink            │
                            │                                 │
  GET  /v1/links  ────────▶ │  rate limit ─▶ idempotency ─▶   │
  (cursor paginated)        │  route handler ─▶ SQLite        │
                            │                                 │
  GET  /:code    ─────────▶ │  look up code ─▶ 302 redirect   │
  (public short link)       └───────────────┬─────────────────┘
                                            │
                                    ┌────────▼────────┐
                                    │  SQLite          │
                                    │  links           │
                                    │  idempotency_keys │
                                    │  rate_limit_buckets│
                                    └──────────────────┘
```

## Quickstart

You need Node.js 20+.

```bash
npm install
npm start          # listens on http://localhost:3000
```

By default it writes to a `shortlink.db` SQLite file in the project root. Set
`DB_PATH=:memory:` for a throwaway in-memory database, or `PORT` to change the
port.

Create a link (the `Idempotency-Key` header is required on create):

```bash
curl -X POST http://localhost:3000/v1/links \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: my-first-key' \
  -d '{"url":"https://example.com/a/very/long/path"}'
# → 201
# {"code":"Lm3sN0c","url":"https://example.com/a/very/long/path",
#  "shortUrl":"http://localhost:3000/Lm3sN0c","createdAt":"..."}
```

Follow the short link:

```bash
curl -i http://localhost:3000/Lm3sN0c
# → 302 Found, Location: https://example.com/a/very/long/path
```

List, fetch, delete:

```bash
curl 'http://localhost:3000/v1/links?limit=20'
curl http://localhost:3000/v1/links/Lm3sN0c
curl -X DELETE http://localhost:3000/v1/links/Lm3sN0c   # → 204
```

## Endpoints

| Method | Path             | What it does                                    |
|--------|------------------|-------------------------------------------------|
| POST   | `/v1/links`      | Create a short link (requires `Idempotency-Key`) |
| GET    | `/v1/links/:code`| Get one link's details                          |
| GET    | `/v1/links`      | List links, cursor-paginated (`?cursor=&limit=`) |
| DELETE | `/v1/links/:code`| Delete a link (`204` on success)                |
| GET    | `/:code`         | Public redirect to the long URL (**not** versioned) |

The redirect lives outside `/v1` on purpose: the short links people paste
around are the product's stable public surface, and shouldn't carry an API
version.

## Cursor-based pagination

`GET /v1/links?limit=20` returns the newest links first plus a `nextCursor`.
Pass that value back as `?cursor=...` to get the next page. `nextCursor` is
`null` on the last page.

```
{
  "items": [ { "code": "...", "url": "...", "shortUrl": "...", "createdAt": "..." } ],
  "nextCursor": "MTcyMDAwMDAwMC41"   // opaque — treat it as a black box
}
```

The cursor is base64url over the last item's `(created_at, id)` pair, but that
encoding is an implementation detail. Don't parse it; just echo it back.

Why a cursor and not `?offset=`? Because the list changes under you. With
offset paging, if a link is deleted between page 1 and page 2, everything
shifts up by one and you silently **skip** a row. A new link pushes everything
down and you see a **duplicate**. A cursor pins your position to a stable sort
key instead of a moving row count:

```
sorted newest-first:   E   D   C   B   A
page 1 (limit 2):     [E   D]                  nextCursor points just past D
                            │
  ...C gets deleted, F gets created...
                            │
page 2 (cursor, 2):        [B   A]             query is "rows older than D"
```

Deleting `C` doesn't skip `B`; creating `F` (newer than the cursor) doesn't
duplicate it onto page 2. The query is a single row-value comparison:

```sql
WHERE (created_at, id) < (:cursor_created_at, :cursor_id)
ORDER BY created_at DESC, id DESC
LIMIT :limit
```

`id` is the tiebreaker that keeps the order total even when several links share
the same millisecond timestamp. `tests/pagination.test.ts` deletes and inserts
links mid-walk and asserts nothing is skipped or repeated.

## Idempotency keys

`POST /v1/links` requires an `Idempotency-Key` header so that a retried request
(dropped connection, impatient client, flaky network) doesn't create two links.

```
first POST  (key K, body B) ─▶ create link, cache {status, body} under K
repeat POST (key K, body B) ─▶ replay the cached response, Idempotency-Replayed: true
repeat POST (key K, body B')─▶ 409 — same key, different body is a client bug
```

Keys expire after 24h; after that the key is treated as never-seen. The body
comparison hashes the JSON with sorted keys, so `{a,b}` and `{b,a}` count as
the same request.

## Rate limiting

Per-client **token bucket**. Each client (identified by the `X-API-Key` header,
falling back to IP) starts with a full bucket of 60 tokens and earns 1 token
back per second. Each request spends one token. Empty bucket → `429`, never a
silent drop.

Every response carries the standard headers:

```
X-RateLimit-Limit: 60        # bucket capacity
X-RateLimit-Remaining: 57    # tokens left
X-RateLimit-Reset: 3         # seconds until the bucket is full again
```

A `429` additionally sends `Retry-After` with the seconds until the next token.

Token bucket was chosen over a sliding window because it's easy to reason about
(capacity + refill rate) and easy to test with a fake clock — see
`tests/rateLimit.test.ts`.

## Versioning — how `/v2` would slot in

Every programmatic route lives under `/v1`, mounted as its own router in
`src/app.ts`:

```ts
const v1 = express.Router();
v1.use(rateLimit(db));
v1.use("/links", linksRouter(db));
app.use("/v1", v1);
```

Adding a `/v2` that, say, changes the response shape of `links` is purely
additive — `/v1` is never touched:

```ts
// src/routes/v2/links.ts  ← new file, old one stays put
app.use("/v1", v1);        // existing clients keep working
app.use("/v2", v2);        // new clients opt in
```

Routers can share the service/DB layer and only differ in their
request/response mapping, so a v2 is usually a thin new adapter over the same
`src/db` functions rather than a fork of everything. Existing clients pinned to
`/v1` are unaffected until they choose to migrate.

## Layout

```
src/
├── routes/
│   ├── v1/links.ts        create / get / list / delete
│   └── redirect.ts         GET /:code
├── middleware/
│   ├── idempotency.ts      cache + replay by Idempotency-Key
│   └── rateLimit.ts        token bucket per client
├── pagination/cursor.ts    opaque cursor encode / decode
├── db/
│   ├── schema.ts           SQLite connection + migrations
│   └── links.ts            link queries
├── shortcode.ts            base62 code generator
├── config.ts               tunables (limits, TTLs, code length)
├── app.ts                  wires middleware + routes onto Express
└── server.ts               entry point
```

Idempotency and rate-limit logic live in middleware, not in the route
handlers, so the handlers only deal with the resource itself.

## Tests

```bash
npm test
```

Vitest against a real in-memory SQLite database (no mocked DB): CRUD, the
redirect, the pagination-under-mutation case, idempotency replay/conflict/TTL,
and the rate-limit limit/refill/per-client behaviour.

## Choices

- **Express** over Fastify — nothing here needs Fastify's schema tooling.
- **SQLite** (`better-sqlite3`) over Postgres — one-file storage, zero setup for
  a demo-sized project. The `src/db` layer is small enough to swap for Postgres
  later if wanted.
- **Token bucket** over sliding window — simpler to explain and to test.
