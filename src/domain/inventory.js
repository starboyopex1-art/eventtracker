import { fail } from "./errors.js";

function assertQuantity(quantity) {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    fail("INVALID_QUANTITY", "Ticket quantity must be a positive whole number.");
  }
}

export class Inventory {
  #tiers;

  constructor(ticketTiers) {
    this.#tiers = new Map(
      ticketTiers.map((tier) => [
        tier.id,
        { capacity: tier.capacity, available: tier.capacity },
      ]),
    );
  }

  available(tierId) {
    const tier = this.#getTier(tierId);
    return tier.available;
  }

  reserve(tierId, quantity) {
    assertQuantity(quantity);
    const tier = this.#getTier(tierId);
    if (quantity > tier.available) {
      fail(
        "SOLD_OUT",
        `Only ${tier.available} ticket(s) remain in tier "${tierId}".`,
      );
    }
    tier.available -= quantity;
    return tier.available;
  }

  release(tierId, quantity) {
    assertQuantity(quantity);
    const tier = this.#getTier(tierId);
    if (tier.available + quantity > tier.capacity) {
      fail("INVALID_RELEASE", "Cannot release more tickets than were reserved.");
    }
    tier.available += quantity;
    return tier.available;
  }

  #getTier(tierId) {
    const tier = this.#tiers.get(tierId);
    if (!tier) {
      fail("TICKET_TIER_NOT_FOUND", `Ticket tier "${tierId}" does not exist.`);
    }
    return tier;
  }
}
