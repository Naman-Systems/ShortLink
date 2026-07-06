import { describe, it, expect } from "vitest";

import { testApp, createLink, freshKey } from "./helpers.js";

describe("links CRUD", () => {
  it("creates a link and returns its code and short url", async () => {
    const ctx = testApp();

    const res = await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", freshKey())
      .send({ url: "https://example.com/some/long/path" });

    expect(res.status).toBe(201);
    expect(res.body.url).toBe("https://example.com/some/long/path");
    expect(res.body.code).toMatch(/^[0-9A-Za-z]{7}$/);
    expect(res.body.shortUrl).toContain(`/${res.body.code}`);
    expect(new Date(res.body.createdAt).toString()).not.toBe("Invalid Date");
  });

  it("fetches a link by its code", async () => {
    const ctx = testApp();
    const created = await createLink(ctx, "https://example.com/a");

    const res = await ctx.request.get(`/v1/links/${created.code}`);

    expect(res.status).toBe(200);
    expect(res.body.code).toBe(created.code);
    expect(res.body.url).toBe("https://example.com/a");
  });

  it("returns 404 for a code that does not exist", async () => {
    const ctx = testApp();

    const res = await ctx.request.get("/v1/links/nope123");

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });

  it("deletes a link and then reports it gone", async () => {
    const ctx = testApp();
    const created = await createLink(ctx, "https://example.com/b");

    const del = await ctx.request.delete(`/v1/links/${created.code}`);
    expect(del.status).toBe(204);

    const after = await ctx.request.get(`/v1/links/${created.code}`);
    expect(after.status).toBe(404);
  });

  it("returns 404 when deleting a code that does not exist", async () => {
    const ctx = testApp();

    const res = await ctx.request.delete("/v1/links/missing");

    expect(res.status).toBe(404);
  });

  it("rejects a body without a valid http url", async () => {
    const ctx = testApp();

    const res = await ctx.request
      .post("/v1/links")
      .set("Idempotency-Key", freshKey())
      .send({ url: "not-a-url" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("invalid_url");
  });

  it("requires an Idempotency-Key header to create", async () => {
    const ctx = testApp();

    const res = await ctx.request
      .post("/v1/links")
      .send({ url: "https://example.com/c" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("idempotency_key_required");
  });
});
