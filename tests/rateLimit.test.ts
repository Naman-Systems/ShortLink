import { describe, it, expect } from "vitest";

import { testApp } from "./helpers.js";

describe("rate limiting", () => {
  it("allows requests up to the bucket capacity then returns 429", async () => {
    let clock = 1_000_000;
    const ctx = testApp({
      rateLimit: { capacity: 3, refillPerSecond: 1, now: () => clock },
    });

    for (let i = 0; i < 3; i++) {
      const res = await ctx.request.get("/v1/links");
      expect(res.status).toBe(200);
      expect(res.headers["x-ratelimit-limit"]).toBe("3");
      expect(res.headers["x-ratelimit-remaining"]).toBe(String(2 - i));
    }

    const blocked = await ctx.request.get("/v1/links");
    expect(blocked.status).toBe(429);
    expect(blocked.body.error).toBe("rate_limit_exceeded");
    expect(blocked.headers["x-ratelimit-remaining"]).toBe("0");
    expect(blocked.headers["retry-after"]).toBeDefined();
  });

  it("refills tokens as time passes", async () => {
    let clock = 1_000_000;
    const ctx = testApp({
      rateLimit: { capacity: 2, refillPerSecond: 1, now: () => clock },
    });

    await ctx.request.get("/v1/links");
    await ctx.request.get("/v1/links");
    expect((await ctx.request.get("/v1/links")).status).toBe(429);

    clock += 1000; // one token back
    const afterWait = await ctx.request.get("/v1/links");
    expect(afterWait.status).toBe(200);
  });

  it("tracks separate buckets per api key", async () => {
    let clock = 1_000_000;
    const ctx = testApp({
      rateLimit: { capacity: 1, refillPerSecond: 1, now: () => clock },
    });

    const a1 = await ctx.request.get("/v1/links").set("X-API-Key", "alice");
    const a2 = await ctx.request.get("/v1/links").set("X-API-Key", "alice");
    const b1 = await ctx.request.get("/v1/links").set("X-API-Key", "bob");

    expect(a1.status).toBe(200);
    expect(a2.status).toBe(429);
    expect(b1.status).toBe(200);
  });
});
