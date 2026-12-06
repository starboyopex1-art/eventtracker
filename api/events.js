import { seedDemoEvents } from "../src/domain/demoEvents.js";
import { EventStore } from "../src/domain/eventStore.js";
import { createApiHandler } from "../src/http/api.js";

const eventStore = new EventStore();
seedDemoEvents(eventStore);

const demoStore = {
  expireTimedReservations() {},
  publishedEvents: () => eventStore.publishedEvents(),
};

const handleApi = createApiHandler(demoStore);

export default async function events(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    response.writeHead(405, {
      Allow: "GET, HEAD",
      "Content-Type": "application/json; charset=utf-8",
    });
    response.end(JSON.stringify({
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "The Vercel demo endpoint is read-only.",
      },
    }));
    return;
  }

  const url = new URL(request.url ?? "/api/events", "http://localhost");
  await handleApi(request, response, url);
}
