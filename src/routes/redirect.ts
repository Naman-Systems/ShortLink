import { Router } from "express";

import type { DB } from "../db/schema.js";
import { getLinkByCode } from "../db/links.js";

/**
 * The public-facing short link: `GET /:code` sends the visitor to the long
 * URL. This one is deliberately *not* under `/v1` — the short links people
 * paste around are the product's stable surface and shouldn't carry an API
 * version in them.
 *
 * We use 302 rather than 301 so browsers don't cache the mapping forever;
 * that keeps the door open for future features (expiry, click counts) without
 * fighting stale caches during a demo.
 */
export function redirectRouter(db: DB): Router {
  const router = Router();

  router.get("/:code", (req, res) => {
    const link = getLinkByCode(db, req.params.code);
    if (!link) {
      res.status(404).json({ error: "not_found", message: "No link with that code." });
      return;
    }
    res.redirect(302, link.long_url);
  });

  return router;
}
