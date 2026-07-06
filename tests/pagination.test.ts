import { describe, it, expect } from "vitest";

import { testApp, createLink, type TestContext } from "./helpers.js";

async function listPage(ctx: TestContext, cursor: string | null, limit: number) {
  const query = cursor ? `?limit=${limit}&cursor=${cursor}` : `?limit=${limit}`;
  const res = await ctx.request.get(`/v1/links${query}`);
  expect(res.status).toBe(200);
  return res.body as {
    items: { code: string }[];
    nextCursor: string | null;
  };
}

async function walkAll(ctx: TestContext, limit: number): Promise<string[]> {
  const codes: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await listPage(ctx, cursor, limit);
    codes.push(...page.items.map((i) => i.code));
    cursor = page.nextCursor;
  } while (cursor);
  return codes;
}

describe("cursor pagination", () => {
  it("walks every link newest-first across pages with no gaps or repeats", async () => {
    const ctx = testApp();
    const created: string[] = [];
    for (let i = 0; i < 5; i++) {
      created.push((await createLink(ctx, `https://example.com/${i}`)).code);
    }
    const newestFirst = [...created].reverse();

    const seen = await walkAll(ctx, 2);

    expect(seen).toEqual(newestFirst);
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("reports nextCursor as null on the final page", async () => {
    const ctx = testApp();
    await createLink(ctx, "https://example.com/only");

    const page = await listPage(ctx, null, 20);

    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
  });

  it("does not skip or duplicate items when links change mid-pagination", async () => {
    const ctx = testApp();
    const codes: string[] = [];
    for (let i = 0; i < 5; i++) {
      codes.push((await createLink(ctx, `https://example.com/${i}`)).code);
    }
    // codes[4] is newest. Newest-first order: 4, 3, 2, 1, 0.

    const page1 = await listPage(ctx, null, 2);
    expect(page1.items.map((i) => i.code)).toEqual([codes[4], codes[3]]);

    // Between page requests: delete an as-yet-unseen middle item and insert a
    // brand new one. Cursor paging should absorb both cleanly.
    await ctx.request.delete(`/v1/links/${codes[2]}`);
    const inserted = await createLink(ctx, "https://example.com/new");

    const page2 = await listPage(ctx, page1.nextCursor, 2);
    const page2Codes = page2.items.map((i) => i.code);

    // The deleted item is legitimately gone; the two survivors older than the
    // cursor still show up, in order, exactly once.
    expect(page2Codes).toEqual([codes[1], codes[0]]);
    // The newly inserted link is newer than the cursor, so it belongs on an
    // earlier page and must not reappear here.
    expect(page2Codes).not.toContain(inserted.code);
    expect(page2Codes).not.toContain(codes[2]);
  });
});
