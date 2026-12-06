import express, { type Express } from "express";
import { resolve } from "node:path";

import type { DB } from "./db/schema.js";
import { rateLimit, type RateLimitOptions } from "./middleware/rateLimit.js";
import type { IdempotencyOptions } from "./middleware/idempotency.js";
import { linksRouter } from "./routes/v1/links.js";
import { redirectRouter } from "./routes/redirect.js";

export interface AppOptions {
  rateLimit?: Partial<RateLimitOptions>;
  idempotency?: Partial<IdempotencyOptions>;
}

/**
 * Wires the app together from a database handle. Kept separate from server.ts
 * so tests can spin up an app on an in-memory database without opening a port.
 */
export function createApp(db: DB, options: AppOptions = {}): Express {
  const app = express();
  // Behind a proxy req.ip should reflect the real client, which the rate
  // limiter keys on.
  app.set("trust proxy", true);
  app.use(express.json());

  // The versioned API. Everything the client calls programmatically lives
  // here; a future /v2 would mount alongside this line and leave /v1 untouched.
  const v1 = express.Router();
  v1.use(rateLimit(db, options.rateLimit));
  v1.use("/links", linksRouter(db, options.idempotency));
  app.use("/v1", v1);

  app.use(express.static(resolve(process.cwd(), "public")));

  // The bare short-link redirect is unversioned and public.
  app.use(redirectRouter(db));

  app.use((_req, res) => {
    res.status(404).json({ error: "not_found", message: "Unknown route." });
  });

  return app;
}
