import type { Request, Response, NextFunction, RequestHandler } from "express";

import type { DB } from "../db/schema.js";
import {
  RATE_LIMIT_CAPACITY,
  RATE_LIMIT_REFILL_PER_SECOND,
} from "../config.js";

export interface RateLimitOptions {
  capacity: number;
  refillPerSecond: number;
  now: () => number;
}

interface Bucket {
  client: string;
  tokens: number;
  last_refill: number;
}

/**
 * Per-client token bucket. Each client starts full and earns tokens back over
 * time; a request costs one token. When the bucket is empty the request is
 * rejected with 429 instead of being silently dropped.
 *
 * The bucket lives in SQLite so the limit survives a restart and so the whole
 * thing is easy to test with a fake clock. `client` is the API key if present,
 * otherwise the caller's IP.
 */
export function rateLimit(db: DB, options: Partial<RateLimitOptions> = {}): RequestHandler {
  const capacity = options.capacity ?? RATE_LIMIT_CAPACITY;
  const refillPerSecond = options.refillPerSecond ?? RATE_LIMIT_REFILL_PER_SECOND;
  const now = options.now ?? Date.now;

  const select = db.prepare("SELECT * FROM rate_limit_buckets WHERE client = ?");
  const upsert = db.prepare(
    `INSERT INTO rate_limit_buckets (client, tokens, last_refill)
     VALUES (@client, @tokens, @last_refill)
     ON CONFLICT(client) DO UPDATE SET tokens = @tokens, last_refill = @last_refill`,
  );

  return (req: Request, res: Response, next: NextFunction): void => {
    const client = clientKey(req);
    const at = now();

    const existing = select.get(client) as Bucket | undefined;
    const tokens = existing
      ? refill(existing.tokens, existing.last_refill, at, capacity, refillPerSecond)
      : capacity;

    res.setHeader("X-RateLimit-Limit", capacity);

    if (tokens < 1) {
      upsert.run({ client, tokens, last_refill: at });
      const retryAfter = Math.ceil((1 - tokens) / refillPerSecond);
      res.setHeader("X-RateLimit-Remaining", 0);
      res.setHeader("X-RateLimit-Reset", secondsUntilFull(tokens, capacity, refillPerSecond));
      res.setHeader("Retry-After", retryAfter);
      res.status(429).json({
        error: "rate_limit_exceeded",
        message: "Too many requests. Slow down and retry after the reset window.",
      });
      return;
    }

    const remaining = tokens - 1;
    upsert.run({ client, tokens: remaining, last_refill: at });
    res.setHeader("X-RateLimit-Remaining", Math.floor(remaining));
    res.setHeader("X-RateLimit-Reset", secondsUntilFull(remaining, capacity, refillPerSecond));
    next();
  };
}

function clientKey(req: Request): string {
  const apiKey = req.header("X-API-Key");
  if (apiKey && apiKey.length > 0) {
    return `key:${apiKey}`;
  }
  return `ip:${req.ip ?? "unknown"}`;
}

function refill(
  tokens: number,
  lastRefill: number,
  at: number,
  capacity: number,
  refillPerSecond: number,
): number {
  const elapsedSeconds = Math.max(0, (at - lastRefill) / 1000);
  return Math.min(capacity, tokens + elapsedSeconds * refillPerSecond);
}

// Seconds until the bucket refills to capacity — this is what X-RateLimit-Reset
// reports, so clients know when they're guaranteed a clean slate again.
function secondsUntilFull(tokens: number, capacity: number, refillPerSecond: number): number {
  if (tokens >= capacity) {
    return 0;
  }
  return Math.ceil((capacity - tokens) / refillPerSecond);
}
