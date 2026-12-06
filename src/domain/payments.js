import { fail } from "./errors.js";

export function recordMockPayment(booking) {
  if (booking.status !== "confirmed") {
    fail("BOOKING_NOT_ACTIVE", "Only confirmed bookings can be paid.");
  }
  if (booking.paymentStatus === "paid") {
    fail("PAYMENT_ALREADY_RECORDED", "Payment has already been recorded.");
  }

  booking.paymentStatus = "paid";
  return booking;
}
