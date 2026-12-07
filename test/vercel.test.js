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
    assert.equal(events.length, 6);
    assert.equal(events[0].name, "Afterglow — Live in Concert");
    assert.equal(events[0].published, true);
    assert.equal(events[0].ticketTiers[0].available, events[0].ticketTiers[0].capacity);
    assert.ok(events.every((event) => event.venue.includes("Nigeria")));
    assert.ok(events.every((event) => event.currency === "NGN"));
    assert.equal(
      events.find((event) => event.id === "afterglow-live")
        .ticketTiers.find((tier) => tier.id === "standard").priceCents,
      320000,
    );
  });
});

test("Vercel API applies event search parameters", async () => {
  await withVercelApi(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events?search=rooftop`);
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).map((event) => event.id),
      ["blue-hour-film", "rooftop-sessions"],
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
      `${baseUrl}/api/events/paper-gardens/bookings`,
      {
        method: "POST",
        headers: { ...authorization, "Content-Type": "application/json" },
        body: JSON.stringify({ tierId: "workshop", quantity: 2 }),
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
    const workshop = events.find((event) => event.id === "paper-gardens")
      .ticketTiers.find((tier) => tier.id === "workshop");
    assert.equal(workshop.available, workshop.capacity - 2);
  });
});
