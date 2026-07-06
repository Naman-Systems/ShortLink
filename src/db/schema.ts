import Database from "better-sqlite3";

export type DB = Database.Database;

/**
 * Opens a SQLite database and makes sure the schema exists. Pass ":memory:"
 * (the default) for an isolated throwaway database — that is what the tests
 * use so each run starts clean.
 */
export function createDb(path = ":memory:"): DB {
  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  if (path !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  migrate(db);
  return db;
}

function migrate(db: DB): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS links (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      code       TEXT    NOT NULL UNIQUE,
      long_url   TEXT    NOT NULL,
      created_at INTEGER NOT NULL
    );

    -- The list endpoint sorts by (created_at, id) descending, so index that
    -- pair. id is the tiebreaker that keeps the sort total and stable.
    CREATE INDEX IF NOT EXISTS idx_links_created_id
      ON links (created_at DESC, id DESC);

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key             TEXT    PRIMARY KEY,
      request_hash    TEXT    NOT NULL,
      response_status INTEGER NOT NULL,
      response_body   TEXT    NOT NULL,
      created_at      INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rate_limit_buckets (
      client      TEXT PRIMARY KEY,
      tokens      REAL NOT NULL,
      last_refill INTEGER NOT NULL
    );
  `);
}
