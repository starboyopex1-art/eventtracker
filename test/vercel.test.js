import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import events from "../api/events.js";

async function withVercelEvents(run) {
  const server = createServer(events);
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

test("Vercel events function serves the seeded demo catalog", async () => {
  await withVercelEvents(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events?sortBy=name`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/json/);

    const events = await response.json();
    assert.equal(events.length, 6);
    assert.equal(events[0].name, "Afterglow — Live in Concert");
    assert.equal(events[0].published, true);
    assert.equal(events[0].ticketTiers[0].available, events[0].ticketTiers[0].capacity);
  });
});

test("Vercel events function applies API search parameters", async () => {
  await withVercelEvents(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events?search=rooftop`);
    assert.equal(response.status, 200);
    assert.deepEqual(
      (await response.json()).map((event) => event.id),
      ["blue-hour-film", "rooftop-sessions"],
    );
  });
});

test("Vercel events function is read-only", async () => {
  await withVercelEvents(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/events`, { method: "POST" });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get("allow"), "GET, HEAD");
    assert.deepEqual(await response.json(), {
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "The Vercel demo endpoint is read-only.",
      },
    });
  });
});
