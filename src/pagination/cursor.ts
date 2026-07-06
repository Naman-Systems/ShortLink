export interface Cursor {
  createdAt: number;
  id: number;
}

export class InvalidCursorError extends Error {
  constructor() {
    super("cursor is not a valid pagination token");
    this.name = "InvalidCursorError";
  }
}

/**
 * Encodes the cursor as opaque base64url. Clients should treat the result as a
 * meaningless token — the fact that it wraps (created_at, id) is an internal
 * detail we can change later without breaking anyone who just echoes back
 * whatever `nextCursor` we handed them.
 */
export function encodeCursor(cursor: Cursor): string {
  const raw = `${cursor.createdAt}.${cursor.id}`;
  return Buffer.from(raw, "utf-8").toString("base64url");
}

export function decodeCursor(token: string): Cursor {
  let raw: string;
  try {
    raw = Buffer.from(token, "base64url").toString("utf-8");
  } catch {
    throw new InvalidCursorError();
  }

  const [createdAtPart, idPart] = raw.split(".");
  const createdAt = Number(createdAtPart);
  const id = Number(idPart);
  if (!Number.isInteger(createdAt) || !Number.isInteger(id)) {
    throw new InvalidCursorError();
  }
  return { createdAt, id };
}
