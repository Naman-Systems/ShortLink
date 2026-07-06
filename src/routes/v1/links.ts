import { Router, type Request } from "express";

import type { DB } from "../../db/schema.js";
import {
  deleteLinkByCode,
  getLinkByCode,
  insertLink,
  listLinks,
  type LinkRow,
} from "../../db/links.js";
import {
  decodeCursor,
  encodeCursor,
  InvalidCursorError,
} from "../../pagination/cursor.js";
import { idempotency, type IdempotencyOptions } from "../../middleware/idempotency.js";
import { generateCode } from "../../shortcode.js";
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE } from "../../config.js";

const CODE_COLLISION_RETRIES = 5;

export function linksRouter(
  db: DB,
  idempotencyOptions: Partial<IdempotencyOptions> = {},
): Router {
  const router = Router();

  router.post("/", idempotency(db, idempotencyOptions), (req, res) => {
    const url = parseUrl(req.body);
    if (!url) {
      res.status(400).json({
        error: "invalid_url",
        message: "Body must be JSON with a valid http(s) `url` string.",
      });
      return;
    }

    const link = createLink(db, url);
    res.status(201).json(serializeLink(link, req));
  });

  router.get("/", (req, res) => {
    const limit = parseLimit(req.query.limit);

    let cursor;
    try {
      cursor = req.query.cursor
        ? decodeCursor(String(req.query.cursor))
        : undefined;
    } catch (err) {
      if (err instanceof InvalidCursorError) {
        res.status(400).json({ error: "invalid_cursor", message: err.message });
        return;
      }
      throw err;
    }

    // Fetch one extra row to learn whether another page exists without a
    // second count query.
    const rows = listLinks(db, limit + 1, cursor);
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];

    res.json({
      items: page.map((row) => serializeLink(row, req)),
      nextCursor:
        hasMore && last
          ? encodeCursor({ createdAt: last.created_at, id: last.id })
          : null,
    });
  });

  router.get("/:code", (req, res) => {
    const link = getLinkByCode(db, req.params.code);
    if (!link) {
      res.status(404).json({ error: "not_found", message: "No link with that code." });
      return;
    }
    res.json(serializeLink(link, req));
  });

  router.delete("/:code", (req, res) => {
    const deleted = deleteLinkByCode(db, req.params.code);
    if (!deleted) {
      res.status(404).json({ error: "not_found", message: "No link with that code." });
      return;
    }
    res.status(204).end();
  });

  return router;
}

function createLink(db: DB, url: string): LinkRow {
  const createdAt = Date.now();
  for (let attempt = 0; attempt < CODE_COLLISION_RETRIES; attempt++) {
    try {
      return insertLink(db, generateCode(), url, createdAt);
    } catch (err) {
      if (isUniqueViolation(err) && attempt < CODE_COLLISION_RETRIES - 1) {
        continue;
      }
      throw err;
    }
  }
  throw new Error("could not generate a unique short code");
}

function serializeLink(link: LinkRow, req: Request): Record<string, unknown> {
  return {
    code: link.code,
    url: link.long_url,
    shortUrl: `${req.protocol}://${req.get("host")}/${link.code}`,
    createdAt: new Date(link.created_at).toISOString(),
  };
}

function parseUrl(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }
  const url = (body as Record<string, unknown>).url;
  if (typeof url !== "string") {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function parseLimit(raw: unknown): number {
  if (raw === undefined) {
    return DEFAULT_PAGE_SIZE;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    return DEFAULT_PAGE_SIZE;
  }
  return Math.min(value, MAX_PAGE_SIZE);
}

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    "code" in err &&
    (err as { code: unknown }).code === "SQLITE_CONSTRAINT_UNIQUE"
  );
}
