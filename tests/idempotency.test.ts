import { describe, it, expect } from "vitest";

import { testApp, freshKey } from "./helpers.js";

describe("idempotency", () => {
  it("replays the original response for a repeated key and same body", async () => {
    const ctx = testApp();
    const key = freshKey();
    const body = { url: "https://example.com/idem" };

    const first = await ctx.request.post("/v1/links").set("Idempotency-Key", key).send(body);
    const second = await ctx.request.post("/v1/links").set("Idempotency-Key", key).send(body);

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.body.code).toBe(first.body.code);
    expect(second.headers["idempotency-replayed"]).toBe("true");

    // Only one link was actually created.
    const list = await ctx.request.get("/v1/links");
    expect(list.body.items).toHaveLength(1);
  });

  it("ignores key order in the body when deciding sameness", async () => {
    const ctx = testApp();
    const key = freshKey();

    const first = await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", key)
      .send({ url: "https://example.com/x", note: "hi" });
    const second = await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", key)
      .send({ note: "hi", url: "https://example.com/x" });

    expect(second.status).toBe(201);
    expect(second.body.code).toBe(first.body.code);
  });

  it("returns 409 when the same key is reused with a different body", async () => {
    const ctx = testApp();
    const key = freshKey();

    await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", key)
      .send({ url: "https://example.com/one" });
    const conflict = await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", key)
      .send({ url: "https://example.com/two" });

    expect(conflict.status).toBe(409);
    expect(conflict.body.error).toBe("idempotency_key_conflict");
  });

  it("treats different keys with the same body as separate links", async () => {
    const ctx = testApp();
    const body = { url: "https://example.com/same" };

    const a = await ctx.request.post("/v1/links").set("Idempotency-Key", freshKey()).send(body);
    const b = await ctx.request.post("/v1/links").set("Idempotency-Key", freshKey()).send(body);

    expect(a.body.code).not.toBe(b.body.code);
    const list = await ctx.request.get("/v1/links");
    expect(list.body.items).toHaveLength(2);
  });

  it("treats an expired key as brand new", async () => {
    let clock = 1_000_000;
    const ctx = testApp({ idempotency: { ttlMs: 1000, now: () => clock } });
    const key = freshKey();
    const body = { url: "https://example.com/ttl" };

    const first = await ctx.request.post("/v1/links").set("Idempotency-Key", key).send(body);
    clock += 2000; // past the 1s TTL
    const second = await ctx.request.post("/v1/links").set("Idempotency-Key", key).send(body);

    expect(second.status).toBe(201);
    expect(second.body.code).not.toBe(first.body.code);
    expect(second.headers["idempotency-replayed"]).toBeUndefined();
  });
});
