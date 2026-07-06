import request from "supertest";
import type { Express } from "express";

import { createDb, type DB } from "../src/db/schema.js";
import { createApp, type AppOptions } from "../src/app.js";

export interface TestContext {
  db: DB;
  app: Express;
  request: ReturnType<typeof request>;
}

export function testApp(options: AppOptions = {}): TestContext {
  const db = createDb(":memory:");
  const app = createApp(db, options);
  return { db, app, request: request(app) };
}

let keyCounter = 0;
export function freshKey(): string {
  keyCounter += 1;
  return `key-${keyCounter}-${Math.random().toString(36).slice(2)}`;
}

/** Creates a link through the API and returns the response body. */
export async function createLink(
  ctx: TestContext,
  url: string,
): Promise<{ code: string; url: string; shortUrl: string; createdAt: string }> {
  const res = await ctx.request
    .post("/v1/links")
    .set("Idempotency-Key", freshKey())
    .send({ url });
  if (res.status !== 201) {
    throw new Error(`createLink expected 201, got ${res.status}: ${res.text}`);
  }
  return res.body;
}
