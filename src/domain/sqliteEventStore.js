import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { createBooking } from "./bookings.js";
import { fail } from "./errors.js";
import { createEvent } from "./events.js";
import { createBookingReference, createId } from "./ids.js";
import { recordMockPayment } from "./payments.js";
import { calculateRefund } from "./refundPolicy.js";
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  normalizeEmail,
  publicUser,
  validatePassword,
  verifyPassword,
} from "./auth.js";

class SqliteTicketingService {
  #database;
  #event;
  #idFactory;
  #referenceFactory;
  #clock;
  #holdDurationMs;
  #waitlistOfferDurationMs;

  constructor(
    database,
    event,
    {
      idFactory = createId,
      referenceFactory = createBookingReference,
      clock = Date.now,
      holdDurationMs = 5 * 60 * 1000,
      waitlistOfferDurationMs = 15 * 60 * 1000,
    } = {},
  ) {
    this.#database = database;
    this.#event = event;
    this.#idFactory = idFactory;
    this.#referenceFactory = referenceFactory;
    this.#clock = clock;
    this.#holdDurationMs = holdDurationMs;
    this.#waitlistOfferDurationMs = waitlistOfferDurationMs;
  }

  available(tierId) {
    const tier = this.#database
      .prepare(
        "SELECT available FROM ticket_tiers WHERE event_id = ? AND tier_id = ?",
      )
      .get(this.#event.id, tierId);
    if (!tier) {
      fail("TICKET_TIER_NOT_FOUND", `Ticket tier "${tierId}" does not exist.`);
    }
    return tier.available;
  }

  book({ tierId, attendeeName, quantity, attendeeUserId }) {
    const booking = createBooking({
      eventId: this.#event.id,
      tierId,
      attendeeName,
      quantity,
      idFactory: this.#idFactory,
      referenceFactory: this.#referenceFactory,
    });
    booking.attendeeUserId = attendeeUserId;
    booking.ticketId = this.#idFactory("ticket");

    const now = this.#clock();
    this.expireTimedReservations(now);
    return this.#transaction(() => {
      const reservation = this.#database
        .prepare(
          `UPDATE ticket_tiers
           SET available = available - ?
           WHERE event_id = ? AND tier_id = ? AND available >= ?`,
        )
        .run(quantity, this.#event.id, tierId, quantity);

      if (reservation.changes !== 1) {
        const tier = this.#database
          .prepare(
            "SELECT available FROM ticket_tiers WHERE event_id = ? AND tier_id = ?",
          )
          .get(this.#event.id, tierId);
        if (!tier) {
          fail("TICKET_TIER_NOT_FOUND", `Ticket tier "${tierId}" does not exist.`);
        }
        fail(
          "SOLD_OUT",
          `Only ${tier.available} ticket(s) remain in tier "${tierId}".`,
        );
      }

      try {
        this.#database
          .prepare(
            `INSERT INTO bookings
             (id, reference, event_id, tier_id, attendee_name, quantity,
              status, payment_status, attendee_user_id, created_at, hold_expires_at,
              ticket_id)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            booking.id,
            booking.reference,
            booking.eventId,
            booking.tierId,
            booking.attendeeName,
            booking.quantity,
            booking.status,
            booking.paymentStatus,
            attendeeUserId ?? null,
            now,
            now + this.#holdDurationMs,
            booking.ticketId,
          );
      } catch (error) {
        if (error.code === "ERR_SQLITE_ERROR" && /UNIQUE constraint failed/.test(error.message)) {
          fail(
            "DUPLICATE_BOOKING_REFERENCE",
            "Booking references must be unique.",
          );
        }
        throw error;
      }

      booking.createdAt = now;
      booking.holdExpiresAt = now + this.#holdDurationMs;
      return booking;
    });
  }

  findBooking(reference) {
    return (
      this.#database
        .prepare(
          `SELECT id, reference, event_id AS eventId, tier_id AS tierId,
                  attendee_name AS attendeeName, quantity, status,
                  payment_status AS paymentStatus,
                  attendee_user_id AS attendeeUserId,
                  checked_in AS checkedIn,
                  ticket_id AS ticketId,
                  created_at AS createdAt,
                  hold_expires_at AS holdExpiresAt,
                  expired_at AS expiredAt,
                  cancelled_at AS cancelledAt,
                  refund_amount_cents AS refundAmountCents
           FROM bookings WHERE reference = ? AND event_id = ?`,
        )
        .get(reference, this.#event.id) ?? undefined
    );
  }

  bookings() {
    return this.#database
      .prepare(
        `SELECT id, reference, event_id AS eventId, tier_id AS tierId,
                attendee_name AS attendeeName, quantity, status,
                payment_status AS paymentStatus,
                attendee_user_id AS attendeeUserId,
                checked_in AS checkedIn,
                ticket_id AS ticketId,
                created_at AS createdAt,
                hold_expires_at AS holdExpiresAt,
                expired_at AS expiredAt,
                cancelled_at AS cancelledAt,
                refund_amount_cents AS refundAmountCents
         FROM bookings WHERE event_id = ? ORDER BY sequence`,
      )
      .all(this.#event.id);
  }

  recordPayment(reference) {
    const now = this.#clock();
    this.expireTimedReservations(now);
    return this.#transaction(() => {
      const booking = this.findBooking(reference);
      if (!booking) {
        fail("BOOKING_NOT_FOUND", `Booking "${reference}" was not found.`);
      }
      if (booking.expiredAt) {
        fail("BOOKING_EXPIRED", "The checkout hold expired before payment was completed.");
      }
      recordMockPayment(booking);
      this.#database
        .prepare(
          `UPDATE bookings SET payment_status = 'paid', hold_expires_at = NULL
           WHERE reference = ? AND event_id = ? AND status = 'confirmed'
             AND payment_status = 'unpaid'`,
        )
        .run(reference, this.#event.id);
      return booking;
    });
  }

  cancel(reference) {
    const now = this.#clock();
    this.expireTimedReservations(now);
    return this.#transaction(() => {
      const booking = this.findBooking(reference);
      if (!booking) {
        fail("BOOKING_NOT_FOUND", `Booking "${reference}" was not found.`);
      }
      if (booking.expiredAt) {
        fail("BOOKING_EXPIRED", "This unpaid reservation has already expired.");
      }
      const startsAt = this.#event.startsAt
        ? Date.parse(this.#event.startsAt)
        : Number.POSITIVE_INFINITY;
      if (startsAt <= now) {
        fail("EVENT_ALREADY_STARTED", "Bookings cannot be cancelled after an event starts.");
      }
      const tier = this.#database
        .prepare(
          "SELECT price_cents AS priceCents FROM ticket_tiers WHERE event_id = ? AND tier_id = ?",
        )
        .get(this.#event.id, booking.tierId);
      const refund = booking.paymentStatus === "paid"
        ? calculateRefund({
            startsAt: this.#event.startsAt,
            totalCents: tier.priceCents * booking.quantity,
            now,
          })
        : { amountCents: 0, percentage: 0, policy: "unpaid" };

      const cancellation = this.#database
        .prepare(
          `UPDATE bookings
           SET status = 'cancelled', cancelled_at = ?, refund_amount_cents = ?,
               hold_expires_at = NULL
           WHERE reference = ? AND event_id = ? AND status = 'confirmed'`,
        )
        .run(now, refund.amountCents, reference, this.#event.id);
      if (cancellation.changes !== 1) {
        fail(
          "BOOKING_NOT_ACTIVE",
          "Only confirmed bookings can be cancelled.",
        );
      }

      this.#releaseInventory(booking.tierId, booking.quantity);

      this.#offerWaitlist(booking.tierId, now);
      const cancelledBooking = this.findBooking(reference);
      const available = this.available(booking.tierId);
      return {
        booking: cancelledBooking,
        available,
        refund: booking.paymentStatus === "paid"
          ? { ...refund, simulated: true }
          : undefined,
        nextWaitlistEntry: this.nextWaitlistEntry(booking.tierId),
      };
    });
  }

  checkIn(reference, ticketId) {
    return this.#transaction(() => {
      const booking = this.findBooking(reference);
      if (!booking) {
        fail("BOOKING_NOT_FOUND", `Booking "${reference}" was not found.`);
      }
      if (booking.status !== "confirmed" || booking.paymentStatus !== "paid") {
        fail("BOOKING_NOT_PAID", "Only paid, confirmed bookings can be checked in.");
      }
      if (booking.ticketId !== ticketId) {
        fail("INVALID_TICKET", "The signed ticket does not match this booking.");
      }
      if (booking.checkedIn) {
        fail("BOOKING_ALREADY_CHECKED_IN", "This booking has already been checked in.");
      }
      this.#database
        .prepare(
          `UPDATE bookings SET checked_in = 1
           WHERE reference = ? AND event_id = ? AND status = 'confirmed'
             AND payment_status = 'paid' AND checked_in = 0 AND ticket_id = ?`,
        )
        .run(reference, this.#event.id, ticketId);
      if (this.#database.prepare("SELECT changes() AS count").get().count !== 1) {
        fail("BOOKING_ALREADY_CHECKED_IN", "This booking has already been checked in.");
      }
      return this.findBooking(reference);
    });
  }

  joinWaitlist({ tierId, attendeeName, quantity, attendeeUserId }) {
    if (typeof attendeeName !== "string" || attendeeName.trim().length === 0) {
      fail("INVALID_ATTENDEE", "An attendee name is required.");
    }
    if (!Number.isSafeInteger(quantity) || quantity <= 0) {
      fail("INVALID_QUANTITY", "Ticket quantity must be a positive whole number.");
    }

    const now = this.#clock();
    this.expireTimedReservations(now);
    return this.#transaction(() => {
      const available = this.available(tierId);
      if (available >= quantity) {
        fail(
          "TICKETS_AVAILABLE",
          `Tickets are still available in tier "${tierId}".`,
        );
      }

      const position = this.#database
        .prepare(
          `SELECT COUNT(*) AS count FROM waitlist_entries
           WHERE event_id = ? AND tier_id = ? AND status = 'waiting'`,
        )
        .get(this.#event.id, tierId).count + 1;
      const entry = {
        id: this.#idFactory("waitlist"),
        eventId: this.#event.id,
        tierId,
        attendeeName: attendeeName.trim(),
        quantity,
        position,
        status: "waiting",
      };
      this.#database
        .prepare(
          `INSERT INTO waitlist_entries
           (id, event_id, tier_id, attendee_name, quantity, attendee_user_id)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          entry.id,
          entry.eventId,
          entry.tierId,
          entry.attendeeName,
          entry.quantity,
          attendeeUserId ?? null,
        );
      return entry;
    });
  }

  nextWaitlistEntry(tierId) {
    const entry = this.#database
      .prepare(
        `SELECT id, event_id AS eventId, tier_id AS tierId,
                attendee_name AS attendeeName, quantity, status,
                offer_expires_at AS offerExpiresAt
         FROM waitlist_entries
         WHERE event_id = ? AND tier_id = ?
           AND status IN ('waiting', 'offered')
         ORDER BY sequence LIMIT 1`,
      )
      .get(this.#event.id, tierId);
    if (!entry) {
      return undefined;
    }
    return { ...entry, position: 1 };
  }

  waitlist(tierId) {
    return this.#database
      .prepare(
        `SELECT id, event_id AS eventId, tier_id AS tierId,
                attendee_name AS attendeeName, quantity, status,
                offer_expires_at AS offerExpiresAt
         FROM waitlist_entries
         WHERE event_id = ? AND tier_id = ? AND status = 'waiting'
         ORDER BY sequence`,
      )
      .all(this.#event.id, tierId)
      .map((entry, index) => ({ ...entry, position: index + 1 }));
  }

  acceptWaitlistOffer(entryId, attendeeUserId) {
    const now = this.#clock();
    this.expireTimedReservations(now);
    return this.#transaction(() => {
      const offer = this.#database
        .prepare(
          `SELECT id, event_id AS eventId, tier_id AS tierId,
                  attendee_name AS attendeeName, quantity, status,
                  attendee_user_id AS attendeeUserId,
                  offer_expires_at AS offerExpiresAt
           FROM waitlist_entries WHERE id = ? AND event_id = ?`,
        )
        .get(entryId, this.#event.id);
      if (!offer || offer.attendeeUserId !== attendeeUserId) {
        fail("WAITLIST_OFFER_NOT_FOUND", "This waitlist offer is not available to your account.");
      }
      if (offer.status !== "offered" || offer.offerExpiresAt <= now) {
        fail("WAITLIST_OFFER_EXPIRED", "This waitlist offer has expired.");
      }

      const booking = createBooking({
        eventId: this.#event.id,
        tierId: offer.tierId,
        attendeeName: offer.attendeeName,
        quantity: offer.quantity,
        idFactory: this.#idFactory,
        referenceFactory: this.#referenceFactory,
      });
      booking.ticketId = this.#idFactory("ticket");
      this.#database
        .prepare(
          `INSERT INTO bookings
           (id, reference, event_id, tier_id, attendee_name, quantity,
            status, payment_status, attendee_user_id, created_at, hold_expires_at,
            ticket_id)
           VALUES (?, ?, ?, ?, ?, ?, 'confirmed', 'unpaid', ?, ?, ?, ?)`,
        )
        .run(
          booking.id,
          booking.reference,
          booking.eventId,
          booking.tierId,
          booking.attendeeName,
          booking.quantity,
          attendeeUserId,
          now,
          now + this.#holdDurationMs,
          booking.ticketId,
        );
      this.#database
        .prepare(
          `UPDATE waitlist_entries SET status = 'accepted'
           WHERE id = ? AND status = 'offered'`,
        )
        .run(entryId);
      booking.attendeeUserId = attendeeUserId;
      booking.createdAt = now;
      booking.holdExpiresAt = now + this.#holdDurationMs;
      return booking;
    });
  }

  expireTimedReservations(now = this.#clock()) {
    return this.#transaction(() => this.#expireTimedReservations(now));
  }

  #expireTimedReservations(now) {
    let expiredBookings = 0;
    let expiredOffers = 0;
    const bookings = this.#database
      .prepare(
        `SELECT reference, tier_id AS tierId, quantity
         FROM bookings
         WHERE event_id = ? AND status = 'confirmed'
           AND payment_status = 'unpaid'
           AND hold_expires_at IS NOT NULL AND hold_expires_at <= ?`,
      )
      .all(this.#event.id, now);
    for (const booking of bookings) {
      const result = this.#database
        .prepare(
          `UPDATE bookings SET status = 'cancelled', expired_at = ?,
                               cancelled_at = ?, hold_expires_at = NULL
           WHERE reference = ? AND status = 'confirmed'
             AND payment_status = 'unpaid'`,
        )
        .run(now, now, booking.reference);
      if (result.changes === 1) {
        this.#releaseInventory(booking.tierId, booking.quantity);
        expiredBookings += 1;
      }
    }

    const offers = this.#database
      .prepare(
        `SELECT id, tier_id AS tierId, quantity
         FROM waitlist_entries
         WHERE event_id = ? AND status = 'offered'
           AND offer_expires_at <= ?`,
      )
      .all(this.#event.id, now);
    for (const offer of offers) {
      const result = this.#database
        .prepare(
          `UPDATE waitlist_entries SET status = 'expired'
           WHERE id = ? AND status = 'offered'`,
        )
        .run(offer.id);
      if (result.changes === 1) {
        this.#releaseInventory(offer.tierId, offer.quantity);
        expiredOffers += 1;
      }
    }

    const tiers = new Set([
      ...bookings.map((booking) => booking.tierId),
      ...offers.map((offer) => offer.tierId),
    ]);
    for (const tierId of tiers) {
      this.#offerWaitlist(tierId, now);
    }
    return { expiredBookings, expiredOffers };
  }

  #offerWaitlist(tierId, now) {
    while (true) {
      const entry = this.#database
        .prepare(
          `SELECT id, quantity FROM waitlist_entries
           WHERE event_id = ? AND tier_id = ? AND status = 'waiting'
           ORDER BY sequence LIMIT 1`,
        )
        .get(this.#event.id, tierId);
      if (!entry || this.available(tierId) < entry.quantity) return;

      const reservation = this.#database
        .prepare(
          `UPDATE ticket_tiers SET available = available - ?
           WHERE event_id = ? AND tier_id = ? AND available >= ?`,
        )
        .run(entry.quantity, this.#event.id, tierId, entry.quantity);
      if (reservation.changes !== 1) return;
      this.#database
        .prepare(
          `UPDATE waitlist_entries
           SET status = 'offered', offer_expires_at = ?
           WHERE id = ? AND status = 'waiting'`,
        )
        .run(now + this.#waitlistOfferDurationMs, entry.id);
    }
  }

  #releaseInventory(tierId, quantity) {
    const release = this.#database
      .prepare(
        `UPDATE ticket_tiers SET available = available + ?
         WHERE event_id = ? AND tier_id = ? AND available + ? <= capacity`,
      )
      .run(quantity, this.#event.id, tierId, quantity);
    if (release.changes !== 1) {
      fail("INVALID_RELEASE", "Cannot release more tickets than were reserved.");
    }
  }

  #transaction(operation) {
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.#database.exec("COMMIT");
      return result;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }
}

export class SqliteEventStore {
  #database;
  #ticketingOptions;
  #closed = false;

  constructor(databasePath, { ticketingOptions } = {}) {
    if (typeof databasePath !== "string" || databasePath.length === 0) {
      throw new TypeError("A SQLite database path is required.");
    }
    if (databasePath !== ":memory:") {
      const absolutePath = resolve(databasePath);
      mkdirSync(dirname(absolutePath), { recursive: true });
      databasePath = absolutePath;
    }

    this.#database = new DatabaseSync(databasePath);
    this.#ticketingOptions = ticketingOptions;
    this.#database.exec("PRAGMA foreign_keys = ON");
    this.#database.exec("PRAGMA journal_mode = WAL");
    this.#migrate();
  }

  create(input) {
    this.#assertOpen();
    const event = createEvent(input);
    this.#transaction(() => {
      const existing = this.#database
        .prepare("SELECT id FROM events WHERE id = ?")
        .get(event.id);
      if (existing) {
        fail("DUPLICATE_EVENT_ID", `Event "${event.id}" already exists.`);
      }
      this.#database
        .prepare(
          `INSERT INTO events
           (id, name, description, venue, starts_at, category, currency,
            price_cents, published, organizer_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
        )
        .run(
          event.id,
          event.name,
          event.description,
          event.venue,
          event.startsAt ?? null,
          event.category,
          event.currency,
          event.priceCents,
          input.organizerId ?? null,
        );
      const insertTier = this.#database.prepare(
        `INSERT INTO ticket_tiers
         (event_id, tier_id, capacity, available, price_cents)
         VALUES (?, ?, ?, ?, ?)`,
      );
      for (const tier of event.ticketTiers) {
        insertTier.run(
          event.id,
          tier.id,
          tier.capacity,
          tier.capacity,
          tier.priceCents,
        );
      }
    });
    return this.find(event.id);
  }

  find(id) {
    this.#assertOpen();
    const row = this.#database
      .prepare(
        `SELECT id, name, description, venue, starts_at AS startsAt,
                category, currency, price_cents AS priceCents,
                organizer_id AS organizerId, published
         FROM events WHERE id = ?`,
      )
      .get(id);
    return row ? this.#recordFromRow(row) : undefined;
  }

  updateEvent(id, changes) {
    this.#assertOpen();
    const record = this.find(id);
    if (!record) {
      fail("EVENT_NOT_FOUND", `Event "${id}" was not found.`);
    }
    const updatedEvent = createEvent({
      ...record.event,
      ...changes,
      id,
      organizerId: record.event.organizerId,
    });

    this.#transaction(() => {
      const currentTiers = this.#database
        .prepare(
          `SELECT tier_id AS id, capacity, available
           FROM ticket_tiers WHERE event_id = ?`,
        )
        .all(id);
      const updatedTierIds = new Set(updatedEvent.ticketTiers.map((tier) => tier.id));
      for (const tier of currentTiers) {
        if (updatedTierIds.has(tier.id)) continue;
        const references = this.#database
          .prepare(
            `SELECT
               (SELECT COUNT(*) FROM bookings WHERE event_id = ? AND tier_id = ?) +
               (SELECT COUNT(*) FROM waitlist_entries WHERE event_id = ? AND tier_id = ?)
               AS count`,
          )
          .get(id, tier.id, id, tier.id);
        if (references.count > 0) {
          fail(
            "TICKET_TIER_IN_USE",
            `Ticket tier "${tier.id}" cannot be removed because it has booking or waitlist history.`,
          );
        }
        this.#database
          .prepare("DELETE FROM ticket_tiers WHERE event_id = ? AND tier_id = ?")
          .run(id, tier.id);
      }

      const updateEvent = this.#database.prepare(
        `UPDATE events
         SET name = ?, description = ?, venue = ?, starts_at = ?, category = ?,
             currency = ?, price_cents = ?
         WHERE id = ?`,
      );
      updateEvent.run(
        updatedEvent.name,
        updatedEvent.description,
        updatedEvent.venue,
        updatedEvent.startsAt ?? null,
        updatedEvent.category,
        updatedEvent.currency,
        updatedEvent.priceCents,
        id,
      );

      for (const tier of updatedEvent.ticketTiers) {
        const current = currentTiers.find((item) => item.id === tier.id);
        if (!current) {
          this.#database
            .prepare(
              `INSERT INTO ticket_tiers
               (event_id, tier_id, capacity, available, price_cents)
               VALUES (?, ?, ?, ?, ?)`,
            )
            .run(id, tier.id, tier.capacity, tier.capacity, tier.priceCents);
          continue;
        }
        const soldOrHeld = current.capacity - current.available;
        if (tier.capacity < soldOrHeld) {
          fail(
            "TICKETS_SOLD_EXCEED_CAPACITY",
            `Capacity for "${tier.id}" cannot be lower than its ${soldOrHeld} sold or reserved tickets.`,
          );
        }
        this.#database
          .prepare(
            `UPDATE ticket_tiers
             SET capacity = ?, available = ?, price_cents = ?
             WHERE event_id = ? AND tier_id = ?`,
          )
          .run(tier.capacity, tier.capacity - soldOrHeld, tier.priceCents, id, tier.id);
      }
    });
    return this.find(id);
  }

  publish(id) {
    this.#assertOpen();
    return this.#transaction(() => {
      const result = this.#database
        .prepare("UPDATE events SET published = 1 WHERE id = ? AND published = 0")
        .run(id);
      if (result.changes !== 1) {
        const existing = this.#database
          .prepare("SELECT published FROM events WHERE id = ?")
          .get(id);
        if (!existing) {
          fail("EVENT_NOT_FOUND", `Event "${id}" was not found.`);
        }
        fail("EVENT_ALREADY_PUBLISHED", `Event "${id}" is already published.`);
      }
      return this.find(id);
    });
  }

  publishedEvents() {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT id, name, description, venue, starts_at AS startsAt,
                category, currency, price_cents AS priceCents,
                organizer_id AS organizerId, published
         FROM events WHERE published = 1 ORDER BY rowid`,
      )
      .all()
      .map((row) => this.#recordFromRow(row));
  }

  organizerEvents(organizerId) {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT id, name, description, venue, starts_at AS startsAt,
                category, currency, price_cents AS priceCents,
                organizer_id AS organizerId, published
         FROM events WHERE organizer_id = ? ORDER BY rowid`,
      )
      .all(organizerId)
      .map((row) => this.#recordFromRow(row));
  }

  async createAccount({ name, email, password, role = "attendee" }) {
    this.#assertOpen();
    if (!["attendee", "organizer", "staff"].includes(role)) {
      fail("INVALID_ROLE", "Account role is not valid.");
    }
    if (
      typeof name !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > 100
    ) {
      fail("INVALID_NAME", "Name must be between 2 and 100 characters.");
    }
    const normalizedEmail = normalizeEmail(email);
    validatePassword(password);
    const passwordHash = await hashPassword(password);
    const user = {
      id: createId("user"),
      name: name.trim(),
      email: normalizedEmail,
      role,
      createdAt: new Date().toISOString(),
    };
    try {
      this.#database
        .prepare(
          `INSERT INTO users (id, name, email, password_hash, role, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(user.id, user.name, user.email, passwordHash, user.role, user.createdAt);
    } catch (error) {
      if (
        error.code === "ERR_SQLITE_ERROR" &&
        /UNIQUE constraint failed/.test(error.message)
      ) {
        fail("EMAIL_ALREADY_REGISTERED", "An account with this email already exists.");
      }
      throw error;
    }
    return publicUser(user);
  }

  async login({ email, password }) {
    this.#assertOpen();
    const normalizedEmail = normalizeEmail(email);
    if (
      typeof password !== "string" ||
      password.length === 0 ||
      password.length > 256
    ) {
      fail("INVALID_CREDENTIALS", "Email or password is incorrect.");
    }
    const row = this.#database
      .prepare(
        `SELECT id, name, email, password_hash AS passwordHash, role,
                created_at AS createdAt
         FROM users WHERE email = ?`,
      )
      .get(normalizedEmail);
    if (!row || !(await verifyPassword(password, row.passwordHash))) {
      fail("INVALID_CREDENTIALS", "Email or password is incorrect.");
    }
    const token = createSessionToken();
    const expiresAt = Date.now() + 7 * 24 * 60 * 60 * 1000;
    this.#database
      .prepare(
        "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
      )
      .run(hashSessionToken(token), row.id, expiresAt);
    return {
      token,
      expiresAt: new Date(expiresAt).toISOString(),
      user: publicUser(row),
    };
  }

  authenticate(token) {
    this.#assertOpen();
    if (typeof token !== "string" || token.length < 40 || token.length > 128) {
      return undefined;
    }
    const row = this.#database
      .prepare(
        `SELECT users.id, users.name, users.email, users.role,
                users.created_at AS createdAt
         FROM sessions JOIN users ON users.id = sessions.user_id
         WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
      )
      .get(hashSessionToken(token), Date.now());
    return row ? publicUser(row) : undefined;
  }

  logout(token) {
    this.#assertOpen();
    if (typeof token !== "string" || token.length < 40 || token.length > 128) {
      return false;
    }
    return (
      this.#database
        .prepare("DELETE FROM sessions WHERE token_hash = ?")
        .run(hashSessionToken(token)).changes === 1
    );
  }

  attendeeBookings(userId) {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT id, reference, event_id AS eventId, tier_id AS tierId,
                attendee_name AS attendeeName, quantity, status,
                payment_status AS paymentStatus, checked_in AS checkedIn,
                ticket_id AS ticketId, expired_at AS expiredAt,
                refund_amount_cents AS refundAmountCents
         FROM bookings WHERE attendee_user_id = ? ORDER BY sequence DESC`,
      )
      .all(userId);
  }

  organizerBookings(organizerId) {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT bookings.id, bookings.reference,
                bookings.event_id AS eventId, events.name AS eventName,
                events.starts_at AS startsAt, events.venue,
                bookings.tier_id AS tierId,
                bookings.attendee_name AS attendeeName, bookings.quantity,
                bookings.status, bookings.payment_status AS paymentStatus,
                bookings.checked_in AS checkedIn,
                bookings.expired_at AS expiredAt,
                bookings.refund_amount_cents AS refundAmountCents
         FROM bookings JOIN events ON events.id = bookings.event_id
         WHERE events.organizer_id = ? ORDER BY bookings.sequence DESC`,
      )
      .all(organizerId);
  }

  async createStaffAccount({ name, email, password, eventId, organizerId }) {
    this.#assertOpen();
    const event = this.#database
      .prepare("SELECT organizer_id AS organizerId FROM events WHERE id = ?")
      .get(eventId);
    if (!event) {
      fail("EVENT_NOT_FOUND", `Event "${eventId}" was not found.`);
    }
    if (event.organizerId !== organizerId) {
      fail("EVENT_FORBIDDEN", "You can only assign staff to your own events.");
    }
    if (
      typeof name !== "string" ||
      name.trim().length < 2 ||
      name.trim().length > 100
    ) {
      fail("INVALID_NAME", "Name must be between 2 and 100 characters.");
    }
    const normalizedEmail = normalizeEmail(email);
    validatePassword(password);
    const passwordHash = await hashPassword(password);
    const user = {
      id: createId("user"),
      name: name.trim(),
      email: normalizedEmail,
      role: "staff",
      createdAt: new Date().toISOString(),
    };
    try {
      this.#transaction(() => {
        this.#database
          .prepare(
            `INSERT INTO users (id, name, email, password_hash, role, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`,
          )
          .run(
            user.id,
            user.name,
            user.email,
            passwordHash,
            user.role,
            user.createdAt,
          );
        this.#database
          .prepare("INSERT INTO event_staff (event_id, user_id) VALUES (?, ?)")
          .run(eventId, user.id);
      });
    } catch (error) {
      if (
        error.code === "ERR_SQLITE_ERROR" &&
        /UNIQUE constraint failed/.test(error.message)
      ) {
        fail("EMAIL_ALREADY_REGISTERED", "An account with this email already exists.");
      }
      throw error;
    }
    return publicUser(user);
  }

  isStaffAssigned(userId, eventId) {
    this.#assertOpen();
    return Boolean(
      this.#database
        .prepare("SELECT 1 FROM event_staff WHERE event_id = ? AND user_id = ?")
        .get(eventId, userId),
    );
  }

  eventOwnerId(eventId) {
    this.#assertOpen();
    return this.#database
      .prepare("SELECT organizer_id AS organizerId FROM events WHERE id = ?")
      .get(eventId)?.organizerId;
  }

  close() {
    if (this.#closed) {
      return;
    }
    this.#database.close();
    this.#closed = true;
  }

  #recordFromRow(row) {
    const tiers = this.#database
      .prepare(
        `SELECT tier_id AS id, capacity, price_cents AS priceCents
         FROM ticket_tiers
         WHERE event_id = ? ORDER BY rowid`,
      )
      .all(row.id);
    const event = Object.freeze({
      id: row.id,
      name: row.name,
      description: row.description,
      venue: row.venue,
      startsAt: row.startsAt ?? undefined,
      category: row.category,
      currency: row.currency,
      priceCents: row.priceCents,
      organizerId: row.organizerId ?? undefined,
      ticketTiers: Object.freeze(
        tiers.map((tier) =>
          Object.freeze({
            id: tier.id,
            capacity: tier.capacity,
            priceCents: tier.priceCents,
          }),
        ),
      ),
    });
    return {
      event,
      published: row.published === 1,
      ticketing: new SqliteTicketingService(
        this.#database,
        event,
        this.#ticketingOptions,
      ),
    };
  }

  #migrate() {
    this.#database.exec(`
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        venue TEXT NOT NULL DEFAULT 'Venue to be announced',
        starts_at TEXT,
        category TEXT NOT NULL DEFAULT 'Live events',
        currency TEXT NOT NULL DEFAULT 'USD',
        price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
        organizer_id TEXT,
        published INTEGER NOT NULL DEFAULT 0 CHECK (published IN (0, 1))
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('organizer', 'attendee', 'staff')),
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS ticket_tiers (
        event_id TEXT NOT NULL,
        tier_id TEXT NOT NULL,
        capacity INTEGER NOT NULL CHECK (capacity >= 0),
        available INTEGER NOT NULL CHECK (available >= 0 AND available <= capacity),
        price_cents INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
        PRIMARY KEY (event_id, tier_id),
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS bookings (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        reference TEXT NOT NULL UNIQUE,
        event_id TEXT NOT NULL,
        tier_id TEXT NOT NULL,
        attendee_name TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        status TEXT NOT NULL CHECK (status IN ('confirmed', 'cancelled')),
        payment_status TEXT NOT NULL CHECK (payment_status IN ('unpaid', 'paid')),
        attendee_user_id TEXT,
        checked_in INTEGER NOT NULL DEFAULT 0 CHECK (checked_in IN (0, 1)),
        ticket_id TEXT UNIQUE,
        created_at INTEGER NOT NULL DEFAULT 0,
        hold_expires_at INTEGER,
        expired_at INTEGER,
        cancelled_at INTEGER,
        refund_amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (refund_amount_cents >= 0),
        FOREIGN KEY (attendee_user_id) REFERENCES users(id),
        FOREIGN KEY (event_id, tier_id)
          REFERENCES ticket_tiers(event_id, tier_id)
      );

      CREATE INDEX IF NOT EXISTS bookings_event_sequence
        ON bookings(event_id, sequence);

      CREATE TABLE IF NOT EXISTS waitlist_entries (
        sequence INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT NOT NULL UNIQUE,
        event_id TEXT NOT NULL,
        tier_id TEXT NOT NULL,
        attendee_name TEXT NOT NULL,
        quantity INTEGER NOT NULL CHECK (quantity > 0),
        attendee_user_id TEXT,
        status TEXT NOT NULL DEFAULT 'waiting'
          CHECK (status IN ('waiting', 'offered', 'accepted', 'expired')),
        offer_expires_at INTEGER,
        FOREIGN KEY (event_id, tier_id)
          REFERENCES ticket_tiers(event_id, tier_id),
        FOREIGN KEY (attendee_user_id) REFERENCES users(id)
      );

      CREATE INDEX IF NOT EXISTS waitlist_event_tier_sequence
        ON waitlist_entries(event_id, tier_id, sequence);

      CREATE TABLE IF NOT EXISTS event_staff (
        event_id TEXT NOT NULL,
        user_id TEXT NOT NULL,
        PRIMARY KEY (event_id, user_id),
        FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);
    this.#addColumnIfMissing("events", "description", "TEXT NOT NULL DEFAULT ''");
    this.#addColumnIfMissing(
      "events",
      "venue",
      "TEXT NOT NULL DEFAULT 'Venue to be announced'",
    );
    this.#addColumnIfMissing("events", "starts_at", "TEXT");
    this.#addColumnIfMissing(
      "events",
      "category",
      "TEXT NOT NULL DEFAULT 'Live events'",
    );
    this.#addColumnIfMissing("events", "currency", "TEXT NOT NULL DEFAULT 'USD'");
    this.#addColumnIfMissing(
      "events",
      "price_cents",
      "INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0)",
    );
    this.#addColumnIfMissing(
      "ticket_tiers",
      "price_cents",
      "INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0)",
    );
    this.#addColumnIfMissing("events", "organizer_id", "TEXT");
    this.#addColumnIfMissing("bookings", "attendee_user_id", "TEXT");
    this.#addColumnIfMissing(
      "bookings",
      "checked_in",
      "INTEGER NOT NULL DEFAULT 0 CHECK (checked_in IN (0, 1))",
    );
    this.#addColumnIfMissing("bookings", "ticket_id", "TEXT");
    this.#addColumnIfMissing("bookings", "created_at", "INTEGER NOT NULL DEFAULT 0");
    this.#addColumnIfMissing("bookings", "hold_expires_at", "INTEGER");
    this.#addColumnIfMissing("bookings", "expired_at", "INTEGER");
    this.#addColumnIfMissing("bookings", "cancelled_at", "INTEGER");
    this.#addColumnIfMissing(
      "bookings",
      "refund_amount_cents",
      "INTEGER NOT NULL DEFAULT 0 CHECK (refund_amount_cents >= 0)",
    );
    this.#addColumnIfMissing("waitlist_entries", "attendee_user_id", "TEXT");
    this.#addColumnIfMissing(
      "waitlist_entries",
      "status",
      "TEXT NOT NULL DEFAULT 'waiting'",
    );
    this.#addColumnIfMissing("waitlist_entries", "offer_expires_at", "INTEGER");
    const migratedHoldExpiry = Date.now() + 5 * 60 * 1000;
    this.#database
      .prepare(
        `UPDATE bookings SET created_at = ?, hold_expires_at = ?
         WHERE status = 'confirmed' AND payment_status = 'unpaid'
           AND hold_expires_at IS NULL`,
      )
      .run(Date.now(), migratedHoldExpiry);
    const ticketRows = this.#database
      .prepare("SELECT sequence FROM bookings WHERE ticket_id IS NULL")
      .all();
    const assignTicketId = this.#database.prepare(
      "UPDATE bookings SET ticket_id = ? WHERE sequence = ? AND ticket_id IS NULL",
    );
    for (const row of ticketRows) {
      assignTicketId.run(createId("ticket"), row.sequence);
    }
    this.#database.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS bookings_ticket_id
        ON bookings(ticket_id) WHERE ticket_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS bookings_unpaid_expiry
        ON bookings(status, payment_status, hold_expires_at);
      CREATE INDEX IF NOT EXISTS waitlist_offer_expiry
        ON waitlist_entries(status, offer_expires_at);
    `);
  }

  expireTimedReservations(now = Date.now()) {
    this.#assertOpen();
    const eventIds = this.#database
      .prepare("SELECT id FROM events ORDER BY rowid")
      .all()
      .map((row) => row.id);
    const totals = { expiredBookings: 0, expiredOffers: 0 };
    for (const eventId of eventIds) {
      const result = this.find(eventId).ticketing.expireTimedReservations(now);
      totals.expiredBookings += result.expiredBookings;
      totals.expiredOffers += result.expiredOffers;
    }
    return totals;
  }

  attendeeWaitlistOffers(userId, now = Date.now()) {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT entries.id, entries.event_id AS eventId,
                events.name AS eventName, events.starts_at AS startsAt,
                entries.tier_id AS tierId, entries.quantity,
                entries.offer_expires_at AS offerExpiresAt
         FROM waitlist_entries AS entries
         JOIN events ON events.id = entries.event_id
         WHERE entries.attendee_user_id = ? AND entries.status = 'offered'
           AND entries.offer_expires_at > ?
         ORDER BY entries.offer_expires_at`,
      )
      .all(userId, now);
  }

  waitlistOfferForAttendee(entryId, userId) {
    this.#assertOpen();
    return this.#database
      .prepare(
        `SELECT id, event_id AS eventId, tier_id AS tierId, status
         FROM waitlist_entries WHERE id = ? AND attendee_user_id = ?`,
      )
      .get(entryId, userId);
  }

  #addColumnIfMissing(table, column, definition) {
    const columns = this.#database.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some((entry) => entry.name === column)) {
      this.#database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  #transaction(operation) {
    this.#assertOpen();
    this.#database.exec("BEGIN IMMEDIATE");
    try {
      const result = operation();
      this.#database.exec("COMMIT");
      return result;
    } catch (error) {
      this.#database.exec("ROLLBACK");
      throw error;
    }
  }

  #assertOpen() {
    if (this.#closed) {
      throw new Error("The SQLite event store is closed.");
    }
  }
}
