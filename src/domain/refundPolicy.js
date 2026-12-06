const DAY_MS = 24 * 60 * 60 * 1000;

export function calculateRefund({ startsAt, totalCents, now = Date.now() }) {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) {
    throw new TypeError("A non-negative whole-cent total is required.");
  }
  if (!Number.isFinite(now)) {
    throw new TypeError("Refund calculation time must be a timestamp.");
  }

  const startsAtMs = startsAt ? Date.parse(startsAt) : Number.POSITIVE_INFINITY;
  const timeUntilEvent = startsAtMs - now;
  const percentage =
    timeUntilEvent < 0 ? 0
      : timeUntilEvent < DAY_MS ? 0
        : timeUntilEvent < 7 * DAY_MS ? 50
          : 100;

  return {
    amountCents: Math.floor((totalCents * percentage) / 100),
    percentage,
    policy:
      percentage === 100
        ? "full"
        : percentage === 50
          ? "partial"
          : "none",
  };
}
