import { createHash } from "node:crypto";
import type { Request, Response, NextFunction, RequestHandler } from "express";

import type { DB } from "../db/schema.js";
import { IDEMPOTENCY_TTL_MS } from "../config.js";

export interface IdempotencyOptions {
  ttlMs: number;
  now: () => number;
}

interface StoredResponse {
  key: string;
  request_hash: string;
  response_status: number;
  response_body: string;
  created_at: number;
}

/**
 * Makes POST retries safe. The client sends an `Idempotency-Key` header; the
 * first request with that key runs normally and we cache the response body and
 * status against it. Any repeat with the same key replays that stored response
 * instead of creating a second link.
 *
 * If a repeat reuses the key but sends a different body, that's almost always a
 * client bug (a new request wearing an old key), so we reject it with 409
 * rather than silently returning the wrong resource.
 *
 * Keys expire after `ttlMs`; a stale key is treated as brand new.
 *
 * This assumes route handlers finish synchronously (our SQLite writes do), so
 * two requests sharing a key don't interleave between the lookup here and the
 * write below. A multi-process deployment would need a reserved-key row to
 * close that window.
 */
export function idempotency(db: DB, options: Partial<IdempotencyOptions> = {}): RequestHandler {
  const ttlMs = options.ttlMs ?? IDEMPOTENCY_TTL_MS;
  const now = options.now ?? Date.now;

  const select = db.prepare("SELECT * FROM idempotency_keys WHERE key = ?");
  const remove = db.prepare("DELETE FROM idempotency_keys WHERE key = ?");
  const insert = db.prepare(
    `INSERT INTO idempotency_keys
       (key, request_hash, response_status, response_body, created_at)
     VALUES (@key, @request_hash, @response_status, @response_body, @created_at)`,
  );

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = req.header("Idempotency-Key");
    if (!key) {
      res.status(400).json({
        error: "idempotency_key_required",
        message: "This endpoint requires an Idempotency-Key header.",
      });
      return;
    }

    const requestHash = hashBody(req.body);
    const at = now();
    const existing = select.get(key) as StoredResponse | undefined;

    if (existing) {
      const expired = at - existing.created_at >= ttlMs;
      if (!expired) {
        if (existing.request_hash !== requestHash) {
          res.status(409).json({
            error: "idempotency_key_conflict",
            message:
              "This Idempotency-Key was already used with a different request body.",
          });
          return;
        }
        res.setHeader("Idempotency-Replayed", "true");
        res.status(existing.response_status).json(JSON.parse(existing.response_body));
        return;
      }
      remove.run(key);
    }

    const sendJson = res.json.bind(res);
    res.json = (body: unknown): Response => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        insert.run({
          key,
          request_hash: requestHash,
          response_status: res.statusCode,
          response_body: JSON.stringify(body),
          created_at: at,
        });
      }
      return sendJson(body);
    };
    next();
  };
}

// Hash with sorted keys so that {a,b} and {b,a} count as the same request.
function hashBody(body: unknown): string {
  return createHash("sha256").update(stableStringify(body)).digest("hex");
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a < b ? -1 : a > b ? 1 : 0,
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
}
