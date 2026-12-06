import { fail } from "./errors.js";
import { createId, createBookingReference } from "./ids.js";
import { transitionBookingStatus } from "./bookingState.js";

export function createBooking({
  eventId,
  tierId,
  attendeeName,
  quantity,
  idFactory = createId,
  referenceFactory = createBookingReference,
}) {
  if (typeof attendeeName !== "string" || attendeeName.trim().length === 0) {
    fail("INVALID_ATTENDEE", "An attendee name is required.");
  }
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    fail("INVALID_QUANTITY", "Ticket quantity must be a positive whole number.");
  }

  return {
    id: idFactory("booking"),
    reference: referenceFactory(),
    eventId,
    tierId,
    attendeeName: attendeeName.trim(),
    quantity,
    status: "confirmed",
    paymentStatus: "unpaid",
  };
}

export function cancelBooking(booking) {
  return transitionBookingStatus(booking, "cancelled");
}
