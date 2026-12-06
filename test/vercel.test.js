import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createDemoApiHandler } from "../api/events.js";

async function withVercelApi(run) {
  const demoApi = createDemoApiHandler();
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.pathname.startsWith("/api/") && url.pathname !== "/api/events") {
      url.searchParams.set("__api_path", url.pathname.slice("/api/".length));
      url.pathname = "/api/events";
      request.url = `${url.pathname}${url.search}`;
    }
    demoApi.handler(request, response);
  });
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
    demoApi.close();
  }
}

test("Vercel API serves the seeded demo catalog", async () => {
  await withVercelApi(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events?sortBy=name`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/json/);

    const events = await response.json();
    assert.equal(events.length, 2);
    assert.deepEqual(
      events.map((event) => event.id).sort(),
      ["agbara-nla-return", "jagun-jagun-screening"],
    );
    assert.ok(events.every((event) => event.category === "Nigerian cinema"));
    assert.ok(events.every((event) => event.currency === "NGN"));
    assert.ok(events.every((event) => event.ticketTiers[0].available === event.ticketTiers[0].capacity));
    assert.ok(events.every((event) => !event.startsAt));
    const jagun = events.find((event) => event.id === "jagun-jagun-screening");
    assert.deepEqual(
      jagun.ticketTiers.map((tier) => tier.priceCents),
      [950000, 500000],
    );
  });
});

test("Vercel API applies event search parameters", async () => {
  await withVercelApi(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events?search=agbara`);
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).map((event) => event.id),
      ["agbara-nla-return"],
    );
  });
});

test("Vercel API supports attendee signup, reservation, payment, and booking lookup", async () => {
  await withVercelApi(async (baseUrl) => {
    const signupResponse = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "Demo Attendee",
        email: "demo-attendee@example.com",
        password: "Demo-password-123",
      }),
    });
    assert.equal(signupResponse.status, 201);
    const session = await signupResponse.json();
    assert.equal(session.user.role, "attendee");
    const authorization = { Authorization: `Bearer ${session.token}` };

    const reservationResponse = await fetch(
      `${baseUrl}/api/events/jagun-jagun-screening/bookings`,
      {
        method: "POST",
        headers: { ...authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ tierId: "premium-2d", quantity: 2 }),
      },
    );
    assert.equal(reservationResponse.status, 201);
    const reservation = await reservationResponse.json();
    assert.equal(reservation.status, "confirmed");
    assert.equal(reservation.paymentStatus, "unpaid");

    const bookingsResponse = await fetch(`${baseUrl}/api/me/bookings`, {
      headers: authorization,
    });
    assert.equal(bookingsResponse.status, 200);
    assert.equal((await bookingsResponse.json())[0].reference, reservation.reference);

    const paymentResponse = await fetch(
      `${baseUrl}/api/bookings/${encodeURIComponent(reservation.reference)}/pay`,
      {
        method: "POST",
        headers: { ...authorization, "Content-Type": "application/json" },
        body: "{}",
      },
    );
    assert.equal(paymentResponse.status, 200);
    const payment = await paymentResponse.json();
    assert.equal(payment.booking.paymentStatus, "paid");
    assert.match(payment.booking.ticket.qrDataUrl, /^data:image\/png;base64,/);

    const eventsResponse = await fetch(`${baseUrl}/api/events`);
    const events = await eventsResponse.json();
    const tickets = events.find((event) => event.id === "jagun-jagun-screening")
      .ticketTiers.find((tier) => tier.id === "premium-2d");
    assert.equal(tickets.available, tickets.capacity - 2);
  });
});
