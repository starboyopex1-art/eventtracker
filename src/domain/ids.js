import { randomUUID } from "node:crypto";

export function createId(prefix = "id") {
  return `${prefix}_${randomUUID()}`;
}

export function createBookingReference() {
  return `BK-${randomUUID().replaceAll("-", "").slice(0, 10).toUpperCase()}`;
}
