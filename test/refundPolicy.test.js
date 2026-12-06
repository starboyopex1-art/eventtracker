import test from "node:test";
import assert from "node:assert/strict";
import { calculateRefund } from "../src/domain/refundPolicy.js";

const day = 24 * 60 * 60 * 1000;
const now = Date.parse("2026-12-06T12:00:00Z");

test("refund policy is full at seven days, half from one to seven days, and none inside 24 hours", () => {
  const startsAt = (offset) => new Date(now + offset).toISOString();

  assert.deepEqual(
    calculateRefund({ startsAt: startsAt(7 * day), totalCents: 1001, now }),
    { amountCents: 1001, percentage: 100, policy: "full" },
  );
  assert.deepEqual(
    calculateRefund({ startsAt: startsAt(day), totalCents: 1001, now }),
    { amountCents: 500, percentage: 50, policy: "partial" },
  );
  assert.deepEqual(
    calculateRefund({ startsAt: startsAt(day - 1), totalCents: 1001, now }),
    { amountCents: 0, percentage: 0, policy: "none" },
  );
  assert.deepEqual(
    calculateRefund({ startsAt: startsAt(-1), totalCents: 1001, now }),
    { amountCents: 0, percentage: 0, policy: "none" },
  );
});

test("an event without a scheduled start gets a full refund", () => {
  assert.deepEqual(
    calculateRefund({ totalCents: 750, now }),
    { amountCents: 750, percentage: 100, policy: "full" },
  );
});

test("refund policy rejects invalid totals and timestamps", () => {
  assert.throws(() => calculateRefund({ totalCents: -1, now }), TypeError);
  assert.throws(() => calculateRefund({ totalCents: 100, now: Number.NaN }), TypeError);
});
