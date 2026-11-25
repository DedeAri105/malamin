import { encodeCursor } from "@malamin/core";

export type Page<T> = {
  items: T[];
  next_cursor: string | null;
  has_more: boolean;
};

export function toPage<T>(
  rows: T[],
  limit: number,
  cursorOf: (row: T) => Record<string, string>
): Page<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  if (!hasMore || items.length === 0) {
    return { items, next_cursor: null, has_more: false };
  }
  const last = items[items.length - 1] as T;
  return { items, next_cursor: encodeCursor(cursorOf(last)), has_more: true };
}
