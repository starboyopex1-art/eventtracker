export const demoEvents = [
  {
    id: "agbara-nla-return",
    name: "Agbara Nla: The Return — Now Showing",
    description:
      "Silverbird lists weekday showtime windows for this Nigerian film, but schedules can change and exact dates must be confirmed with the cinema. Demo prices use Filmhouse's published general ticket categories; they are not a quote for a specific screening.",
    venue: "Silverbird Cinemas, Nigeria — confirm branch and showtime",
    category: "Nigerian cinema",
    currency: "NGN",
    ticketTiers: [
      { id: "premium-2d", capacity: 80, priceCents: 950000 },
      { id: "pop-wednesday", capacity: 40, priceCents: 500000 },
    ],
  },
  {
    id: "jagun-jagun-screening",
    name: "Jagun Jagun — Special Screening (Demo)",
    description:
      "A demo listing for a Nigerian film screening. No upcoming dated cinema showtime was found, so venue and date are unconfirmed. Demo prices use Filmhouse's published general ticket categories and are not confirmed prices for this title.",
    venue: "Nigeria — screening venue and date to be confirmed",
    category: "Nigerian cinema",
    currency: "NGN",
    ticketTiers: [
      { id: "premium-2d", capacity: 80, priceCents: 950000 },
      { id: "pop-wednesday", capacity: 40, priceCents: 500000 },
    ],
  },
];

export const retiredDemoEventIds = Object.freeze([
  "afterglow-live",
  "sunday-table",
  "paper-gardens",
  "rooftop-sessions",
  "little-night-market",
  "blue-hour-film",
]);

export function seedDemoEvents(store) {
  let createdCount = 0;
  for (const event of demoEvents) {
    const existing = store.find(event.id);
    if (!existing) {
      store.create(event);
      store.publish(event.id);
      createdCount += 1;
    } else if (!existing.published) {
      store.publish(event.id);
    }
  }
  return {
    createdCount,
    publishedCount: store.publishedEvents().filter(
      (record) => !retiredDemoEventIds.includes(record.event.id),
    ).length,
  };
}
