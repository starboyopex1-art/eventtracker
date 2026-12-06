import { createEvent } from "../src/domain/events.js";
import { TicketingService } from "../src/domain/ticketing.js";

const event = createEvent({
  name: "Build 1 Live Session",
  ticketTiers: [{ id: "general", capacity: 3 }],
});
const ticketing = new TicketingService(event);

const ada = ticketing.book({
  tierId: "general",
  attendeeName: "Ada",
  quantity: 2,
});
console.log(`Ada booked 2 of 3 seats (${ada.reference}).`);

try {
  ticketing.book({
    tierId: "general",
    attendeeName: "Bayo",
    quantity: 2,
  });
} catch (error) {
  if (error.code !== "SOLD_OUT") {
    throw error;
  }
  console.log(`Bayo's request for 2 was refused: ${error.code}.`);
}

const chika = ticketing.book({
  tierId: "general",
  attendeeName: "Chika",
  quantity: 1,
});
console.log(`Chika booked the final seat (${chika.reference}).`);

const bayoWaitlist = ticketing.joinWaitlist({
  tierId: "general",
  attendeeName: "Bayo",
  quantity: 2,
});
ticketing.joinWaitlist({
  tierId: "general",
  attendeeName: "Dara",
  quantity: 1,
});
console.log("The event is sold out; Bayo and Dara joined the waitlist.");
console.log(
  `Looking up ${ada.reference}: ${ticketing.findBooking(ada.reference)?.attendeeName}.`,
);

const cancellation = ticketing.cancel(ada.reference);
console.log(
  `Ada cancelled; ${cancellation.available} seats are available again.`,
);
console.log(
  `Next waitlist entry: ${cancellation.nextWaitlistEntry?.attendeeName} (position ${bayoWaitlist.position}).`,
);
