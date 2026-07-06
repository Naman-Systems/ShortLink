# Setup

Get ShortLink from a fresh clone to a running, curl-able API. Target: under
5 minutes.

## Prerequisites

- Node.js 20 or newer (`node --version`)
- npm (ships with Node)

No database server needed — storage is a single SQLite file created
automatically on first run.

## 1. Install

```bash
git clone git@github.com:NamanBharsakale/shortlink.git
cd shortlink
npm install
```

## 2. Run

```bash
npm start          # http://localhost:3000
```

For development with auto-reload:

```bash
npm run dev
```

### Configuration

Everything is optional and set via environment variables:

| Variable  | Default        | Meaning                                        |
|-----------|----------------|------------------------------------------------|
| `PORT`    | `3000`         | HTTP port                                      |
| `DB_PATH` | `shortlink.db` | SQLite file path; use `:memory:` for throwaway |

```bash
PORT=8080 DB_PATH=/var/data/shortlink.db npm start
```

## 3. Verify it works

```bash
# create a link
curl -X POST http://localhost:3000/v1/links \
  -H 'Content-Type: application/json' \
  -H 'Idempotency-Key: setup-check-1' \
  -d '{"url":"https://example.com"}'

# follow the returned code (replace CODE)
curl -i http://localhost:3000/CODE     # → 302 to https://example.com

# list links
curl 'http://localhost:3000/v1/links?limit=10'
```

## 4. Run the tests

```bash
npm test
```

20 tests across CRUD, redirect, cursor pagination under concurrent
mutation, idempotency replay/conflict/expiry, and rate limiting — all
against a real in-memory SQLite database.

## Deploying v1

- `npm start` runs the server directly via `tsx`; alternatively `npm run
  build` compiles to `dist/` with `tsc` for a plain-Node deployment.
- Point `DB_PATH` at a persistent disk location — the SQLite file **is**
  the database. Back it up like one.
- Run behind a reverse proxy that terminates TLS. The rate limiter falls
  back to the client IP when no `X-API-Key` header is sent, so make sure
  the proxy forwards real client IPs.
- Rate limit, idempotency-key TTL, and short-code length are tunable in
  `src/config.ts`.

## Troubleshooting

- **`better-sqlite3` fails to install** — it compiles a native module;
  make sure build tools are present (`build-essential` on Debian/Ubuntu,
  Xcode CLT on macOS) and that Node is 20+.
- **Port already in use** — set `PORT` to something free.
- **Database locked errors** — two processes are pointing at the same
  `DB_PATH`; run a single instance per database file.
