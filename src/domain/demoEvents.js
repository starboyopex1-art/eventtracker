export const demoEvents = [
  {
    id: "afterglow-live",
    name: "Afterglow — Live in Concert",
    description:
      "A warm night of live soul, big harmonies and the songs you’ll want to hear twice.",
    venue: "The Greenhouse, Lagos, Nigeria",
    startsAt: "2027-02-13T19:30:00",
    category: "Live music",
    currency: "NGN",
    ticketTiers: [
      { id: "standard", capacity: 120, priceCents: 320000 },
      { id: "front-row", capacity: 24, priceCents: 680000 },
    ],
  },
  {
    id: "sunday-table",
    name: "The Sunday Table",
    description:
      "A long-table supper club with a seasonal menu, good company and a little live jazz.",
    venue: "Juniper House, Victoria Island, Lagos, Nigeria",
    startsAt: "2027-01-24T17:00:00",
    category: "Food & drink",
    currency: "NGN",
    ticketTiers: [
      { id: "table-seat", capacity: 32, priceCents: 540000 },
      { id: "chef-counter", capacity: 8, priceCents: 820000 },
    ],
  },
  {
    id: "paper-gardens",
    name: "Paper Gardens: An Artful Afternoon",
    description:
      "Make something with your hands at a relaxed, beginner-friendly paper-flower workshop.",
    venue: "Eastside Studio, Yaba, Lagos, Nigeria",
    startsAt: "2027-01-17T13:00:00",
    category: "Arts & culture",
    currency: "NGN",
    ticketTiers: [
      { id: "workshop", capacity: 18, priceCents: 280000 },
      { id: "plus-kit", capacity: 12, priceCents: 390000 },
    ],
  },
  {
    id: "rooftop-sessions",
    name: "Rooftop Sessions: Golden Hour",
    description:
      "An intimate rooftop set with local artists, sunset views and room to dance.",
    venue: "Sol Rooftop, Lekki, Lagos, Nigeria",
    startsAt: "2027-02-06T18:00:00",
    category: "Live music",
    currency: "NGN",
    ticketTiers: [
      { id: "general", capacity: 75, priceCents: 250000 },
      { id: "lounge", capacity: 16, priceCents: 590000 },
    ],
  },
  {
    id: "little-night-market",
    name: "Little Night Market",
    description:
      "Local makers, late-night bites and a soundtrack from neighborhood DJs.",
    venue: "Foundry Yard, Lagos Island, Lagos, Nigeria",
    startsAt: "2027-01-30T16:00:00",
    category: "Food & drink",
    currency: "NGN",
    ticketTiers: [
      { id: "entry", capacity: 200, priceCents: 120000 },
      { id: "early-entry", capacity: 40, priceCents: 220000 },
    ],
  },
  {
    id: "blue-hour-film",
    name: "Blue Hour: Rooftop Cinema",
    description:
      "A classic film under the open sky, with a blanket, a drink and the city below.",
    venue: "Vista Deck, Abuja, Nigeria",
    startsAt: "2027-02-20T19:00:00",
    category: "Arts & culture",
    currency: "NGN",
    ticketTiers: [
      { id: "screening", capacity: 90, priceCents: 180000 },
      { id: "double-seat", capacity: 20, priceCents: 420000 },
    ],
  },
];

export const withdrawnDemoEventIds = Object.freeze([
  "agbara-nla-return",
  "jagun-jagun-screening",
]);

const legacyDemoLocations = Object.freeze({
  "afterglow-live": "The Greenhouse, Austin",
  "sunday-table": "Juniper House, Austin",
  "paper-gardens": "Eastside Studio, Austin",
  "rooftop-sessions": "Sol Rooftop, Austin",
  "little-night-market": "Foundry Yard, Austin",
  "blue-hour-film": "Vista Deck, Austin",
});

export function seedDemoEvents(store) {
  let createdCount = 0;
  for (const event of demoEvents) {
    const existing = store.find(event.id);
    if (!existing) {
      store.create(event);
      store.publish(event.id);
      createdCount += 1;
    } else {
      const updates = {};
      if (existing.event.venue === legacyDemoLocations[event.id]) {
        updates.venue = event.venue;
        updates.currency = event.currency;
      }
      let pricesChanged = false;
      const ticketTiers = existing.event.ticketTiers.map((tier) => {
        const sourceTier = event.ticketTiers.find((item) => item.id === tier.id);
        if (sourceTier && tier.priceCents === sourceTier.priceCents / 100) {
          pricesChanged = true;
          return { ...tier, priceCents: sourceTier.priceCents };
        }
        return tier;
      });
      if (pricesChanged) updates.ticketTiers = ticketTiers;
      if (Object.keys(updates).length > 0) {
        store.updateEvent(event.id, { ...existing.event, ...updates });
      }
      if (!existing.published) {
        store.publish(event.id);
      }
    }
  }
  return {
    createdCount,
    publishedCount: store.publishedEvents().filter(
      (record) => !withdrawnDemoEventIds.includes(record.event.id),
    ).length,
  };
}
