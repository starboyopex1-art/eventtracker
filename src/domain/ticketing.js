import { DomainError, fail } from "./errors.js";
import { createBooking, cancelBooking } from "./bookings.js";
import { BookingLog } from "./bookingLog.js";
import { Inventory } from "./inventory.js";
import { createId, createBookingReference } from "./ids.js";
import { WaitlistQueue } from "./waitlistQueue.js";
import { recordMockPayment } from "./payments.js";

export class TicketingService {
  #event;
  #inventory;
  #bookingLog = new BookingLog();
  #waitlistsByTier = new Map();
  #idFactory;
  #referenceFactory;

  constructor(
    event,
    {
      idFactory = createId,
      referenceFactory = createBookingReference,
    } = {},
  ) {
    this.#event = event;
    this.#inventory = new Inventory(event.ticketTiers);
    this.#idFactory = idFactory;
    this.#referenceFactory = referenceFactory;
  }

  book({ tierId, attendeeName, quantity }) {
    this.#assertTier(tierId);
    this.#inventory.reserve(tierId, quantity);

    try {
      const booking = createBooking({
        eventId: this.#event.id,
        tierId,
        attendeeName,
        quantity,
        idFactory: this.#idFactory,
        referenceFactory: this.#referenceFactory,
      });
      this.#bookingLog.append(booking);
      return { ...booking };
    } catch (error) {
      this.#inventory.release(tierId, quantity);
      throw error;
    }
  }

  findBooking(reference) {
    const booking = this.#bookingLog.findByReference(reference);
    return booking ? { ...booking } : undefined;
  }

  bookings() {
    return this.#bookingLog.toArray().map((booking) => ({ ...booking }));
  }

  recordPayment(reference) {
    const booking = this.#bookingLog.findByReference(reference);
    if (!booking) {
      fail("BOOKING_NOT_FOUND", `Booking "${reference}" was not found.`);
    }
    return { ...recordMockPayment(booking) };
  }

  cancel(reference) {
    const booking = this.#bookingLog.findByReference(reference);
    if (!booking) {
      fail("BOOKING_NOT_FOUND", `Booking "${reference}" was not found.`);
    }

    cancelBooking(booking);
    const available = this.#inventory.release(booking.tierId, booking.quantity);
    return {
      booking: { ...booking },
      available,
      nextWaitlistEntry: this.nextWaitlistEntry(booking.tierId),
    };
  }

  joinWaitlist({ tierId, attendeeName, quantity }) {
    this.#assertTier(tierId);
    if (typeof attendeeName !== "string" || attendeeName.trim().length === 0) {
      fail("INVALID_ATTENDEE", "An attendee name is required.");
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      fail("INVALID_QUANTITY", "Ticket quantity must be a positive whole number.");
    }
    if (this.#inventory.available(tierId) >= quantity) {
      fail(
        "TICKETS_AVAILABLE",
        `Tickets are still available in tier "${tierId}".`,
      );
    }

    const queue = this.#getWaitlist(tierId);
    const entry = Object.freeze({
      id: this.#idFactory("waitlist"),
      eventId: this.#event.id,
      tierId,
      attendeeName: attendeeName.trim(),
      quantity,
      position: queue.size + 1,
    });
    queue.enqueue(entry);
    return { ...entry };
  }

  nextWaitlistEntry(tierId) {
    this.#assertTier(tierId);
    const entry = this.#waitlistsByTier.get(tierId)?.peek();
    return entry ? { ...entry } : undefined;
  }

  waitlist(tierId) {
    this.#assertTier(tierId);
    return (this.#waitlistsByTier.get(tierId)?.toArray() ?? []).map(
      (entry, index) => ({ ...entry, position: index + 1 }),
    );
  }

  available(tierId) {
    this.#assertTier(tierId);
    return this.#inventory.available(tierId);
  }

  #getWaitlist(tierId) {
    let queue = this.#waitlistsByTier.get(tierId);
    if (!queue) {
      queue = new WaitlistQueue();
      this.#waitlistsByTier.set(tierId, queue);
    }
    return queue;
  }

  #assertTier(tierId) {
    if (!this.#event.ticketTiers.some((tier) => tier.id === tierId)) {
      throw new DomainError(
        "TICKET_TIER_NOT_FOUND",
        `Ticket tier "${tierId}" does not exist.`,
      );
    }
  }
}
