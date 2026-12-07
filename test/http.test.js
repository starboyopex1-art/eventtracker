import test from "node:test";
import assert from "node:assert/strict";
import { createAppServer } from "../src/http/app.js";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";

async function withServer(run, options) {
  const server = createAppServer(options);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  try {
    const address = server.address();
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

async function postJson(baseUrl, path, body, headers = {}) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

function bearer(token) {
  return { Authorization: `Bearer ${token}` };
}

test("health route returns JSON and disables caching", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "application/json; charset=utf-8");
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("x-frame-options"), "DENY");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.deepEqual(await response.json(), { status: "ok" });
  });
});

test("root route serves the attendee discovery website", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(baseUrl);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.match(await response.text(), /Find your next live experience/);
  });
});

test("static stylesheet is served with its content type", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/styles.css`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/css/);
    assert.match(await response.text(), /event-card/);
  });
});

test("local event photos are served with an image content type", async () => {
  await withServer(async (baseUrl) => {
    for (const image of [
      "hero-concert.jpg",
      "live-music.jpg",
      "food-event.jpg",
      "arts-event.jpg",
      "cinema-event.jpg",
    ]) {
      const response = await fetch(`${baseUrl}/images/${image}`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /^image\/jpeg/);
      assert.ok((await response.arrayBuffer()).byteLength > 10_000);
    }
  });
});

test("browser modules are served as static JavaScript", async () => {
  await withServer(async (baseUrl) => {
    const app = await fetch(`${baseUrl}/app.js`);
    const client = await fetch(`${baseUrl}/api-client.js`);
    assert.equal(app.status, 200);
    assert.match(app.headers.get("content-type"), /javascript/);
    assert.match(await app.text(), /holdDurationSeconds/);
    assert.equal(client.status, 200);
    assert.match(client.headers.get("content-type"), /javascript/);
  });
});

test("unknown paths return 404 without exposing filesystem paths", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/missing`);
    assert.equal(response.status, 404);
    assert.equal(await response.text(), "Not Found");
    const traversal = await fetch(`${baseUrl}/..%5cpackage.json`);
    assert.equal(traversal.status, 404);
  });
});

test("unsupported methods return 405 and advertise allowed methods", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`, { method: "POST" });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
  });
});

test("head returns headers without a response body", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`, { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
  });
});

test("REST event creation, publishing, search, booking, mock payment, and cancellation work end to end", async () => {
  const store = new SqliteEventStore(":memory:");
  const organizer = await store.createAccount({
    name: "Organizer",
    email: "organizer@example.com",
    password: "a-secure-password",
    role: "organizer",
  });
  const attendee = await store.createAccount({
    name: "Ada",
    email: "ada@example.com",
    password: "another-secure-password",
  });
  const organizerAuth = bearer((await store.login({
    email: organizer.email,
    password: "a-secure-password",
  })).token);
  const attendeeAuth = bearer((await store.login({
    email: attendee.email,
    password: "another-secure-password",
  })).token);
  await withServer(async (baseUrl) => {
    const createdResponse = await postJson(baseUrl, "/api/events", {
      id: "summer-concert",
      name: "Summer Concert",
      ticketTiers: [{ id: "general", capacity: 2 }],
    }, organizerAuth);
    assert.equal(createdResponse.status, 201);
    const draft = await createdResponse.json();
    assert.equal(draft.published, false);
    assert.equal(draft.ticketTiers[0].available, 2);
    assert.equal(draft.name, "Summer Concert");

    const draftBooking = await postJson(
      baseUrl,
      "/api/events/summer-concert/bookings",
      { tierId: "general", attendeeName: "Ada", quantity: 1 },
      attendeeAuth,
    );
    assert.equal(draftBooking.status, 409);
    assert.equal((await draftBooking.json()).error.code, "EVENT_NOT_PUBLISHED");

    const publishedResponse = await postJson(
      baseUrl,
      "/api/events/summer-concert/publish",
      {},
      organizerAuth,
    );
    assert.equal(publishedResponse.status, 200);
    assert.equal((await publishedResponse.json()).published, true);

    const searchResponse = await fetch(
      `${baseUrl}/api/events?search=SUMMER&tierId=general&minCapacity=2`,
    );
    assert.equal(searchResponse.status, 200);
    const events = await searchResponse.json();
    assert.equal(events.length, 1);
    assert.equal(events[0].id, "summer-concert");

    const bookingResponse = await postJson(
      baseUrl,
      "/api/events/summer-concert/bookings",
      { tierId: "general", attendeeName: "Ada", quantity: 1 },
      attendeeAuth,
    );
    assert.equal(bookingResponse.status, 201);
    const booking = await bookingResponse.json();
    assert.equal(booking.paymentStatus, "unpaid");

    const paymentResponse = await postJson(
      baseUrl,
      `/api/bookings/${booking.reference}/pay`,
      {},
      attendeeAuth,
    );
    assert.equal(paymentResponse.status, 200);
    const payment = await paymentResponse.json();
    assert.deepEqual(payment.payment, { status: "succeeded", simulated: true });
    assert.equal(payment.booking.paymentStatus, "paid");

    const waitlistResponse = await postJson(
      baseUrl,
      "/api/events/summer-concert/waitlist",
      { tierId: "general", attendeeName: "Bayo", quantity: 2 },
      attendeeAuth,
    );
    assert.equal(waitlistResponse.status, 201);
    assert.equal((await waitlistResponse.json()).position, 1);

    const lookupResponse = await fetch(
      `${baseUrl}/api/bookings/${booking.reference}`,
      { headers: attendeeAuth },
    );
    assert.equal((await lookupResponse.json()).paymentStatus, "paid");

    const cancellationResponse = await fetch(
      `${baseUrl}/api/bookings/${booking.reference}`,
      { method: "DELETE", headers: attendeeAuth },
    );
    assert.equal(cancellationResponse.status, 200);
    const cancellation = await cancellationResponse.json();
    assert.equal(cancellation.booking.status, "cancelled");
    assert.equal(cancellation.available, 0);
    assert.equal(cancellation.refund.simulated, true);
    assert.equal(cancellation.refund.percentage, 100);
    assert.equal(cancellation.refund.amountCents, 0);
    assert.equal(cancellation.nextWaitlistEntry.status, "offered");
    assert.equal(cancellation.nextWaitlistEntry.attendeeName, "Ada");
  }, { store });
  store.close();
});

test("role authentication protects private bookings, organizer events, and staff check-in", async () => {
  const store = new SqliteEventStore(":memory:");
  const organizer = await store.createAccount({
    name: "Organizer",
    email: "roles-organizer@example.com",
    password: "organizer-password",
    role: "organizer",
  });
  const otherOrganizer = await store.createAccount({
    name: "Other Organizer",
    email: "other-organizer@example.com",
    password: "organizer-password",
    role: "organizer",
  });
  const organizerAuth = bearer((await store.login({
    email: organizer.email,
    password: "organizer-password",
  })).token);
  const otherOrganizerAuth = bearer((await store.login({
    email: otherOrganizer.email,
    password: "organizer-password",
  })).token);

  await withServer(async (baseUrl) => {
    const escalation = await postJson(baseUrl, "/api/auth/signup", {
      name: "Escalator",
      email: "escalator@example.com",
      password: "attendee-password",
      role: "organizer",
    });
    assert.equal(escalation.status, 400);
    assert.equal((await escalation.json()).error.code, "ROLE_NOT_ASSIGNABLE");

    const signup = await postJson(baseUrl, "/api/auth/signup", {
      name: "Attendee",
      email: "attendee@example.com",
      password: "attendee-password",
    });
    assert.equal(signup.status, 201);
    const attendeeSession = await signup.json();
    assert.equal(attendeeSession.user.role, "attendee");
    const attendeeAuth = bearer(attendeeSession.token);
    const duplicateSignup = await postJson(baseUrl, "/api/auth/signup", {
      name: "Another Name",
      email: "attendee@example.com",
      password: "attendee-password",
    });
    assert.equal(duplicateSignup.status, 409);
    assert.equal((await duplicateSignup.json()).error.code, "EMAIL_ALREADY_REGISTERED");
    const badLogin = await postJson(baseUrl, "/api/auth/login", {
      email: "attendee@example.com",
      password: "wrong-password",
    });
    assert.equal(badLogin.status, 401);

    const anonymousBookings = await fetch(`${baseUrl}/api/me/bookings`);
    assert.equal(anonymousBookings.status, 401);

    const created = await postJson(baseUrl, "/api/events", {
      id: "owned-event",
      name: "Owned Event",
      ticketTiers: [{ id: "general", capacity: 2 }],
    }, organizerAuth);
    assert.equal(created.status, 201);
    const draft = await created.json();
    assert.equal(Object.hasOwn(draft, "organizerId"), false);

    const unauthorizedPublish = await postJson(
      baseUrl,
      "/api/events/owned-event/publish",
      {},
      otherOrganizerAuth,
    );
    assert.equal(unauthorizedPublish.status, 403);
    await postJson(baseUrl, "/api/events/owned-event/publish", {}, organizerAuth);

    const bookingResponse = await postJson(
      baseUrl,
      "/api/events/owned-event/bookings",
      { tierId: "general", quantity: 1, attendeeName: "Not trusted" },
      attendeeAuth,
    );
    assert.equal(bookingResponse.status, 201);
    const booking = await bookingResponse.json();
    assert.equal(booking.attendeeName, "Attendee");
    const privateBookings = await fetch(`${baseUrl}/api/me/bookings`, {
      headers: attendeeAuth,
    });
    assert.equal((await privateBookings.json()).length, 1);
    const organizerBookings = await fetch(`${baseUrl}/api/organizer/bookings`, {
      headers: organizerAuth,
    });
    assert.equal((await organizerBookings.json()).length, 1);
    const otherOrganizerBookings = await fetch(`${baseUrl}/api/organizer/bookings`, {
      headers: otherOrganizerAuth,
    });
    assert.deepEqual(await otherOrganizerBookings.json(), []);

    const updatedEvent = await fetch(`${baseUrl}/api/events/owned-event`, {
      method: "PATCH",
      headers: { ...organizerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Owned Event Updated",
        description: "Event details can now be edited.",
        venue: "Lagos, Nigeria",
        category: "Live music",
        currency: "NGN",
        ticketTiers: [
          { id: "general", capacity: 4, priceCents: 320000 },
          { id: "vip", capacity: 2, priceCents: 680000 },
        ],
      }),
    });
    assert.equal(updatedEvent.status, 200);
    const updated = await updatedEvent.json();
    assert.equal(updated.name, "Owned Event Updated");
    assert.equal(updated.currency, "NGN");
    assert.equal(updated.ticketTiers.find((tier) => tier.id === "general").available, 3);
    assert.equal(updated.ticketTiers.find((tier) => tier.id === "general").priceCents, 320000);
    assert.equal(updated.ticketTiers.find((tier) => tier.id === "vip").available, 2);

    const unauthorizedEdit = await fetch(`${baseUrl}/api/events/owned-event`, {
      method: "PATCH",
      headers: { ...otherOrganizerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Unauthorized",
        venue: "Elsewhere",
        category: "Live music",
        currency: "NGN",
        ticketTiers: [{ id: "general", capacity: 4, priceCents: 100 }],
      }),
    });
    assert.equal(unauthorizedEdit.status, 403);

    const lowerCapacity = await fetch(`${baseUrl}/api/events/owned-event`, {
      method: "PATCH",
      headers: { ...organizerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Must Roll Back",
        venue: "Elsewhere",
        category: "Live music",
        currency: "NGN",
        ticketTiers: [{ id: "general", capacity: 0, priceCents: 100 }],
      }),
    });
    assert.equal(lowerCapacity.status, 409);

    const removeBookedTier = await fetch(`${baseUrl}/api/events/owned-event`, {
      method: "PATCH",
      headers: { ...organizerAuth, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Must Also Roll Back",
        venue: "Elsewhere",
        category: "Live music",
        currency: "NGN",
        ticketTiers: [{ id: "vip", capacity: 2, priceCents: 680000 }],
      }),
    });
    assert.equal(removeBookedTier.status, 409);

    const stillOwned = await fetch(`${baseUrl}/api/organizer/events`, {
      headers: organizerAuth,
    });
    const ownedEvents = await stillOwned.json();
    assert.equal(ownedEvents[0].name, "Owned Event Updated");
    assert.equal(ownedEvents[0].ticketTiers.length, 2);

    const staffCreated = await postJson(
      baseUrl,
      "/api/events/owned-event/staff",
      {
        name: "Door Staff",
        email: "door-staff@example.com",
        password: "staff-password",
      },
      organizerAuth,
    );
    assert.equal(staffCreated.status, 201);
    const unauthorizedStaff = await postJson(
      baseUrl,
      "/api/events/owned-event/staff",
      {
        name: "Not Allowed",
        email: "not-allowed@example.com",
        password: "staff-password",
      },
      otherOrganizerAuth,
    );
    assert.equal(unauthorizedStaff.status, 403);
    const staffLogin = await postJson(baseUrl, "/api/auth/login", {
      email: "door-staff@example.com",
      password: "staff-password",
    });
    const staffSession = await staffLogin.json();
    assert.equal(staffSession.user.role, "staff");
    const staffAuth = bearer(staffSession.token);
    store.create({
      id: "another-event",
      name: "Another Event",
      ticketTiers: [{ id: "general", capacity: 1 }],
      organizerId: organizer.id,
    });
    const unrelatedStaff = await store.createStaffAccount({
      name: "Other Door Staff",
      email: "other-door-staff@example.com",
      password: "other-staff-password",
      eventId: "another-event",
      organizerId: organizer.id,
    });
    const unrelatedStaffAuth = bearer((await store.login({
      email: unrelatedStaff.email,
      password: "other-staff-password",
    })).token);

    const paidResponse = await postJson(
      baseUrl,
      `/api/bookings/${booking.reference}/pay`,
      {},
      attendeeAuth,
    );
    assert.equal(paidResponse.status, 200);
    const paid = await paidResponse.json();
    assert.match(paid.booking.ticket.token, /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/);
    assert.match(paid.booking.ticket.qrDataUrl, /^data:image\/png;base64,/);
    const organizerBooking = await fetch(
      `${baseUrl}/api/bookings/${booking.reference}`,
      { headers: organizerAuth },
    );
    assert.equal(organizerBooking.status, 200);
    assert.equal(Object.hasOwn(await organizerBooking.json(), "ticket"), false);
    const otherAccount = await store.createAccount({
      name: "Second Attendee",
      email: "second-attendee@example.com",
      password: "second-password",
    });
    const otherAttendeeAuth = bearer((await store.login({
      email: otherAccount.email,
      password: "second-password",
    })).token);
    const stolenBooking = await fetch(
      `${baseUrl}/api/bookings/${booking.reference}`,
      { headers: otherAttendeeAuth },
    );
    assert.equal(stolenBooking.status, 403);

    const forgedCheckIn = await postJson(
      baseUrl, "/api/staff/check-in", { token: `${paid.booking.ticket.token}x` }, staffAuth,
    );
    assert.equal(forgedCheckIn.status, 400);
    const unassignedCheckIn = await postJson(baseUrl, "/api/staff/check-in", {
      token: paid.booking.ticket.token,
    }, unrelatedStaffAuth);
    assert.equal(unassignedCheckIn.status, 403);
    const checkIn = await postJson(baseUrl, "/api/staff/check-in", {
      token: paid.booking.ticket.token,
    }, staffAuth);
    assert.equal(checkIn.status, 200);
    assert.equal((await checkIn.json()).booking.checkedIn, 1);
    const duplicateCheckIn = await postJson(baseUrl, "/api/staff/check-in", {
      token: paid.booking.ticket.token,
    }, staffAuth);
    assert.equal(duplicateCheckIn.status, 409);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: attendeeAuth,
    });

    assert.equal(logout.status, 200);
    const invalidated = await fetch(`${baseUrl}/api/auth/me`, {
      headers: attendeeAuth,
    });
    assert.equal(invalidated.status, 401);
  }, { store });
  store.close();
});

test("API responses receive security headers and enforce a per-IP request limit", async () => {
  const store = new SqliteEventStore(":memory:");
  try {
    await withServer(async (baseUrl) => {
      const first = await fetch(`${baseUrl}/api/events`);
      assert.equal(first.status, 200);
      assert.equal(first.headers.get("x-frame-options"), "DENY");
      const second = await fetch(`${baseUrl}/api/events`);
      assert.equal(second.status, 429);
      assert.equal(second.headers.get("retry-after"), "60");
      assert.equal((await second.json()).error.code, "RATE_LIMITED");
    }, { apiRateLimit: 1, store });
  } finally {
    store.close();
  }
});

test("cancellation refunds follow the event-time policy and create expiring waitlist offers", async () => {
  const store = new SqliteEventStore(":memory:");
  const attendee = await store.createAccount({
    name: "Ada",
    email: "refund-attendee@example.com",
    password: "a-secure-password",
  });
  const session = await store.login({
    email: attendee.email,
    password: "a-secure-password",
  });
  const auth = bearer(session.token);
  const startsAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
  store.create({
    id: "refund-event",
    name: "Refund Event",
    startsAt,
    ticketTiers: [{ id: "general", capacity: 1, priceCents: 1250 }],
  });
  store.publish("refund-event");

  await withServer(async (baseUrl) => {
    const booked = await postJson(
      baseUrl,
      "/api/events/refund-event/bookings",
      { tierId: "general", quantity: 1 },
      auth,
    );
    const booking = await booked.json();
    await postJson(
      baseUrl,
      `/api/bookings/${booking.reference}/pay`,
      {},
      auth,
    );
    const joined = await postJson(
      baseUrl,
      "/api/events/refund-event/waitlist",
      { tierId: "general", quantity: 1 },
      auth,
    );
    assert.equal(joined.status, 201);

    const cancellation = await fetch(
      `${baseUrl}/api/bookings/${booking.reference}`,
      { method: "DELETE", headers: auth },
    );
    assert.equal(cancellation.status, 200);
    const result = await cancellation.json();
    assert.deepEqual(result.refund, {
      amountCents: 1250,
      percentage: 100,
      policy: "full",
      simulated: true,
      status: "succeeded",
    });
    assert.equal(result.nextWaitlistEntry.status, "offered");

    const offersResponse = await fetch(`${baseUrl}/api/me/waitlist-offers`, {
      headers: auth,
    });
    const offers = await offersResponse.json();
    assert.equal(offers.length, 1);
    assert.equal(offers[0].eventId, "refund-event");
    assert.ok(offers[0].offerExpiresAt > Date.now());

    const accepted = await postJson(
      baseUrl,
      `/api/waitlist/${offers[0].id}/accept`,
      {},
      auth,
    );
    assert.equal(accepted.status, 200);
    const acceptedBooking = (await accepted.json()).booking;
    assert.equal(acceptedBooking.paymentStatus, "unpaid");
    assert.ok(acceptedBooking.holdExpiresAt > Date.now());
    assert.equal(store.find("refund-event").ticketing.available("general"), 0);
    assert.deepEqual(await (await fetch(
      `${baseUrl}/api/me/waitlist-offers`,
      { headers: auth },
    )).json(), []);
  }, { store });
  store.close();
});

test("event listing hides drafts and supports sorting and capacity filters", async () => {
  const store = new SqliteEventStore(":memory:");
  const organizer = await store.createAccount({
    name: "Organizer",
    email: "listing-owner@example.com",
    password: "a-secure-password",
    role: "organizer",
  });
  const auth = bearer((await store.login({
    email: organizer.email,
    password: "a-secure-password",
  })).token);
  await withServer(async (baseUrl) => {
    await postJson(baseUrl, "/api/events", {
      id: "draft",
      name: "Draft Event",
      ticketTiers: [{ id: "general", capacity: 1 }],
    }, auth);
    await postJson(baseUrl, "/api/events", {
      id: "large",
      name: "Large Event",
      ticketTiers: [{ id: "general", capacity: 10 }],
    }, auth);
    await postJson(baseUrl, "/api/events/large/publish", {}, auth);

    const response = await fetch(
      `${baseUrl}/api/events?minCapacity=2&sortBy=capacity&sortDirection=desc`,
    );
    const events = await response.json();
    assert.equal(events.length, 1);
    assert.equal(events[0].id, "large");
  }, { store });
  store.close();
});

test("restored catalog hides prior movie demos without deleting their bookings", async () => {
  const store = new SqliteEventStore(":memory:");
  store.create({
    id: "agbara-nla-return",
    name: "Agbara Nla: The Return — Now Showing",
    venue: "Silverbird Cinemas, Nigeria",
    category: "Nigerian cinema",
    currency: "NGN",
    ticketTiers: [{ id: "premium-2d", capacity: 2 }],
  });
  store.publish("agbara-nla-return");
  const booking = store.find("agbara-nla-return").ticketing.book({
    tierId: "premium-2d",
    attendeeName: "Ada",
    quantity: 1,
  });
  seedDemoEvents(store);

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events`);
    const events = await response.json();
    assert.equal(response.status, 200);
    assert.equal(events.length, 6);
    assert.ok(events.every((event) => event.currency === "NGN"));
    assert.ok(events.every((event) => event.venue.includes("Nigeria")));
    assert.equal(
      store.find("agbara-nla-return").ticketing.findBooking(booking.reference).attendeeName,
      "Ada",
    );
  }, { store });
  store.close();
});

test("REST API reports malformed input, missing resources, and unsupported methods", async () => {
  const store = new SqliteEventStore(":memory:");
  const organizer = await store.createAccount({
    name: "Organizer",
    email: "validation-owner@example.com",
    password: "a-secure-password",
    role: "organizer",
  });
  const auth = bearer((await store.login({
    email: organizer.email,
    password: "a-secure-password",
  })).token);
  await withServer(async (baseUrl) => {
    const invalidJson = await fetch(`${baseUrl}/api/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...auth },
      body: "{invalid",
    });
    assert.equal(invalidJson.status, 400);
    assert.equal((await invalidJson.json()).error.code, "INVALID_JSON");

    const unsupportedType = await fetch(`${baseUrl}/api/events`, {
      method: "POST",
      headers: { "Content-Type": "text/plain", ...auth },
      body: "not json",
    });
    assert.equal(unsupportedType.status, 415);

    const invalidFilter = await fetch(
      `${baseUrl}/api/events?minCapacity=not-a-number`,
    );
    assert.equal(invalidFilter.status, 400);

    const missing = await fetch(`${baseUrl}/api/events/no-such-event/publish`, {
      method: "POST",
      headers: auth,
    });
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, "EVENT_NOT_FOUND");

    const wrongMethod = await fetch(`${baseUrl}/api/events`, {
      method: "DELETE",
    });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.headers.get("allow"), "GET, HEAD, POST");
  }, { store });
  store.close();
});
