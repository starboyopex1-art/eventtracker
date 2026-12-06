import { fail } from "./errors.js";

export class BookingLog {
  #head = null;
  #tail = null;
  #size = 0;
  #byReference = new Map();

  get size() {
    return this.#size;
  }

  append(booking) {
    if (!booking || typeof booking.reference !== "string" || !booking.reference) {
      fail("INVALID_BOOKING", "A booking with a reference is required.");
    }
    if (this.#byReference.has(booking.reference)) {
      fail(
        "DUPLICATE_BOOKING_REFERENCE",
        `Booking reference "${booking.reference}" already exists.`,
      );
    }

    const node = { booking, next: null };
    if (this.#tail) {
      this.#tail.next = node;
    } else {
      this.#head = node;
    }
    this.#tail = node;
    this.#byReference.set(booking.reference, node);
    this.#size += 1;
    return booking;
  }

  findByReference(reference) {
    return this.#byReference.get(reference)?.booking;
  }

  toArray() {
    const bookings = [];
    for (let node = this.#head; node; node = node.next) {
      bookings.push(node.booking);
    }
    return bookings;
  }
}
