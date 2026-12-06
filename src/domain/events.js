import { fail } from "./errors.js";
import { createId } from "./ids.js";

export function createEvent({
  id = createId("event"),
  name,
  description = "",
  venue = "Venue to be announced",
  startsAt,
  category = "Live events",
  currency = "USD",
  priceCents = 0,
  ticketTiers,
}) {
  if (typeof name !== "string" || name.trim().length === 0) {
    fail("INVALID_EVENT", "An event name is required.");
  }

  if (!Array.isArray(ticketTiers) || ticketTiers.length === 0) {
    fail("INVALID_TICKET_TIERS", "At least one ticket tier is required.");
  }
  if (typeof description !== "string") {
    fail("INVALID_EVENT_DESCRIPTION", "Event description must be text.");
  }
  if (typeof venue !== "string" || venue.trim().length === 0) {
    fail("INVALID_EVENT_VENUE", "An event venue is required.");
  }
  if (typeof category !== "string" || category.trim().length === 0) {
    fail("INVALID_EVENT_CATEGORY", "An event category is required.");
  }
  if (!/^[A-Z]{3}$/.test(currency)) {
    fail("INVALID_CURRENCY", "Currency must be a three-letter uppercase code.");
  }
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
    fail("INVALID_PRICE", "Ticket price must be a non-negative whole number of cents.");
  }
  if (
    startsAt !== undefined &&
    (typeof startsAt !== "string" || Number.isNaN(Date.parse(startsAt)))
  ) {
    fail("INVALID_EVENT_DATE", "Event start time must be a valid date string.");
  }

  const tierIds = new Set();
  const normalizedTiers = ticketTiers.map((tier) => {
    if (!tier || typeof tier.id !== "string" || tier.id.length === 0) {
      fail("INVALID_TICKET_TIER", "Every ticket tier needs an id.");
    }
    if (tierIds.has(tier.id)) {
      fail("DUPLICATE_TICKET_TIER", `Ticket tier "${tier.id}" is duplicated.`);
    }
    if (!Number.isSafeInteger(tier.capacity) || tier.capacity < 0) {
      fail(
        "INVALID_CAPACITY",
        `Ticket tier "${tier.id}" must have a non-negative whole-number capacity.`,
      );
    }
    const tierPriceCents = tier.priceCents ?? priceCents;
    if (!Number.isSafeInteger(tierPriceCents) || tierPriceCents < 0) {
      fail(
        "INVALID_PRICE",
        `Ticket tier "${tier.id}" price must be a non-negative whole number of cents.`,
      );
    }

    tierIds.add(tier.id);
    return Object.freeze({
      id: tier.id,
      capacity: tier.capacity,
      priceCents: tierPriceCents,
    });
  });

  return Object.freeze({
    id,
    name: name.trim(),
    description: description.trim(),
    venue: venue.trim(),
    startsAt,
    category: category.trim(),
    currency,
    priceCents,
    ticketTiers: Object.freeze(normalizedTiers),
  });
}
