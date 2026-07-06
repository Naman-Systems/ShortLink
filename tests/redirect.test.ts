import { describe, it, expect } from "vitest";

import { testApp, createLink } from "./helpers.js";

describe("redirect", () => {
  it("redirects a short code to its long url", async () => {
    const ctx = testApp();
    const created = await createLink(ctx, "https://example.com/destination");

    const res = await ctx.request.get(`/${created.code}`).redirects(0);

    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://example.com/destination");
  });

  it("returns 404 for an unknown short code", async () => {
    const ctx = testApp();

    const res = await ctx.request.get("/doesnotexist").redirects(0);

    expect(res.status).toBe(404);
    expect(res.body.error).toBe("not_found");
  });
});
