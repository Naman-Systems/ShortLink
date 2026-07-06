export const PORT = Number(process.env.PORT ?? 3000);

export const DB_PATH = process.env.DB_PATH ?? "shortlink.db";

// Short codes are base62 so they stay URL-safe and case-sensitive. Seven
// characters gives ~3.5 trillion combinations, plenty for a demo and small
// enough to stay short.
export const CODE_ALPHABET =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export const CODE_LENGTH = 7;

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 100;

// How long a cached idempotency response stays valid. After this the key is
// treated as never-seen, so a client can safely reuse it later.
export const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

// Token bucket: clients get `capacity` requests up front and earn more back at
// `refillPerSecond`. At 60 + 1/s a client can burst 60 then settle to 60/min.
export const RATE_LIMIT_CAPACITY = 60;
export const RATE_LIMIT_REFILL_PER_SECOND = 1;
