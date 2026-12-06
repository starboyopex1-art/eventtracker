import { fail } from "./errors.js";
import { createEvent } from "./events.js";
import { TicketingService } from "./ticketing.js";

export class EventStore {
  #events = new Map();
  #ticketingOptions;

  constructor({ ticketingOptions } = {}) {
    this.#ticketingOptions = ticketingOptions;
  }

  create(input) {
    const event = createEvent(input);
    if (this.#events.has(event.id)) {
      fail("DUPLICATE_EVENT_ID", `Event "${event.id}" already exists.`);
    }

    const record = {
      event,
      published: false,
      ticketing: new TicketingService(event, this.#ticketingOptions),
    };
    this.#events.set(event.id, record);
    return this.#snapshot(record);
  }

  find(id) {
    const record = this.#events.get(id);
    return record ? this.#snapshot(record) : undefined;
  }

  publish(id) {
    const record = this.#events.get(id);
    if (!record) {
      fail("EVENT_NOT_FOUND", `Event "${id}" was not found.`);
    }
    if (record.published) {
      fail("EVENT_ALREADY_PUBLISHED", `Event "${id}" is already published.`);
    }

    record.published = true;
    return this.#snapshot(record);
  }

  publishedEvents() {
    return [...this.#events.values()]
      .filter((record) => record.published)
      .map((record) => this.#snapshot(record));
  }

  #snapshot(record) {
    return {
      event: record.event,
      published: record.published,
      ticketing: record.ticketing,
    };
  }
}
