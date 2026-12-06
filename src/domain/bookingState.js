import { fail } from "./errors.js";

const transitions = Object.freeze({
  confirmed: Object.freeze(["cancelled"]),
  cancelled: Object.freeze([]),
});

export function transitionBookingStatus(booking, nextStatus) {
  const allowedTransitions = transitions[booking.status];
  if (!allowedTransitions?.includes(nextStatus)) {
    fail(
      "BOOKING_NOT_ACTIVE",
      `A booking cannot transition from "${booking.status}" to "${nextStatus}".`,
    );
  }
  booking.status = nextStatus;
  return booking;
}
