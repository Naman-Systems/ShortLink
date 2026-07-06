import type { DB } from "./schema.js";
import type { Cursor } from "../pagination/cursor.js";

export interface LinkRow {
  id: number;
  code: string;
  long_url: string;
  created_at: number;
}

export function insertLink(
  db: DB,
  code: string,
  longUrl: string,
  createdAt: number,
): LinkRow {
  const info = db
    .prepare("INSERT INTO links (code, long_url, created_at) VALUES (?, ?, ?)")
    .run(code, longUrl, createdAt);
  return {
    id: Number(info.lastInsertRowid),
    code,
    long_url: longUrl,
    created_at: createdAt,
  };
}

export function getLinkByCode(db: DB, code: string): LinkRow | undefined {
  return db
    .prepare("SELECT * FROM links WHERE code = ?")
    .get(code) as LinkRow | undefined;
}

export function deleteLinkByCode(db: DB, code: string): boolean {
  const info = db.prepare("DELETE FROM links WHERE code = ?").run(code);
  return info.changes > 0;
}

/**
 * Returns up to `limit` links newest-first. When `cursor` is given, only rows
 * strictly older than it are returned.
 *
 * The ordering key is the (created_at, id) pair. Using the row-value
 * comparison `(created_at, id) < (?, ?)` keeps paging stable: a row already
 * returned can never reappear, and rows inserted or deleted after the cursor
 * was minted don't shift the results of earlier pages. That is the whole point
 * of cursor paging over offset paging.
 */
export function listLinks(db: DB, limit: number, cursor?: Cursor): LinkRow[] {
  if (cursor) {
    return db
      .prepare(
        `SELECT * FROM links
         WHERE (created_at, id) < (?, ?)
         ORDER BY created_at DESC, id DESC
         LIMIT ?`,
      )
      .all(cursor.createdAt, cursor.id, limit) as LinkRow[];
  }
  return db
    .prepare(
      `SELECT * FROM links
       ORDER BY created_at DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as LinkRow[];
}
