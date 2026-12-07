import { DomainError } from "../domain/errors.js";
import { randomBytes } from "node:crypto";
import QRCode from "qrcode";
import { withdrawnDemoEventIds } from "../domain/demoEvents.js";
import { signTicket, verifyTicket } from "../domain/signedTickets.js";
import {
  filterEvents,
  searchEvents,
  sortEvents,
} from "../domain/eventCatalog.js";

const JSON_TYPE = "application/json; charset=utf-8";
const MAX_BODY_BYTES = 1_048_576;
const statusByError = new Map([
  ["INVALID_EVENT", 400],
  ["INVALID_TICKET_TIERS", 400],
  ["INVALID_TICKET_TIER", 400],
  ["DUPLICATE_TICKET_TIER", 400],
  ["INVALID_CAPACITY", 400],
  ["INVALID_EVENT_DESCRIPTION", 400],
  ["INVALID_EVENT_VENUE", 400],
  ["INVALID_EVENT_CATEGORY", 400],
  ["INVALID_CURRENCY", 400],
  ["INVALID_PRICE", 400],
  ["TICKET_TIER_IN_USE", 409],
  ["INVALID_EVENT_DATE", 400],
  ["INVALID_CAPACITY_FILTER", 400],
  ["INVALID_SEARCH_QUERY", 400],
  ["INVALID_TICKET_TIER_FILTER", 400],
  ["INVALID_SORT_FIELD", 400],
  ["INVALID_SORT_DIRECTION", 400],
  ["INVALID_PATH", 400],
  ["INVALID_ATTENDEE", 400],
  ["INVALID_QUANTITY", 400],
  ["INVALID_EMAIL", 400],
  ["INVALID_PASSWORD", 400],
  ["INVALID_NAME", 400],
  ["INVALID_ROLE", 400],
  ["ROLE_NOT_ASSIGNABLE", 400],
  ["INVALID_CREDENTIALS", 401],
  ["EVENT_FORBIDDEN", 403],
  ["TICKET_TIER_NOT_FOUND", 404],
  ["EVENT_NOT_FOUND", 404],
  ["BOOKING_NOT_FOUND", 404],
  ["DUPLICATE_EVENT_ID", 409],
  ["EVENT_ALREADY_PUBLISHED", 409],
  ["EVENT_NOT_PUBLISHED", 409],
  ["SOLD_OUT", 409],
  ["TICKETS_SOLD_EXCEED_CAPACITY", 409],
  ["TICKETS_AVAILABLE", 409],
  ["DUPLICATE_BOOKING_REFERENCE", 409],
  ["BOOKING_NOT_ACTIVE", 409],
  ["PAYMENT_ALREADY_RECORDED", 409],
  ["EMAIL_ALREADY_REGISTERED", 409],
  ["BOOKING_NOT_PAID", 409],
  ["BOOKING_ALREADY_CHECKED_IN", 409],
  ["BOOKING_EXPIRED", 409],
  ["EVENT_ALREADY_STARTED", 409],
  ["WAITLIST_OFFER_EXPIRED", 409],
  ["WAITLIST_OFFER_NOT_FOUND", 404],
]);

function sendJson(request, response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": JSON_TYPE,
    "X-Content-Type-Options": "nosniff",
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

function sendError(request, response, status, code, message, headers = {}) {
  const body = JSON.stringify({ error: { code, message } });
  response.writeHead(status, {
    ...headers,
    "Content-Type": JSON_TYPE,
    "X-Content-Type-Options": "nosniff",
  });
  response.end(request.method === "HEAD" ? undefined : body);
}

function methodNotAllowed(allow) {
  const error = new Error("Method not allowed for this API route.");
  error.status = 405;
  error.code = "METHOD_NOT_ALLOWED";
  error.allow = allow;
  return error;
}

async function readJsonBody(request) {
  const contentType = request.headers["content-type"] ?? "";
  if (!/^application\/json(?:\s*;|$)/i.test(contentType)) {
    const error = new Error("Content-Type must be application/json.");
    error.status = 415;
    error.code = "UNSUPPORTED_MEDIA_TYPE";
    throw error;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Request body exceeds the 1 MB limit.");
      error.status = 413;
      error.code = "PAYLOAD_TOO_LARGE";
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || Array.isArray(value) || typeof value !== "object") {
      throw new SyntaxError("JSON body must be an object.");
    }
    return value;
  } catch {
    const error = new Error("Request body must be a valid JSON object.");
    error.status = 400;
    error.code = "INVALID_JSON";
    throw error;
  }
}

function parseCapacityQuery(searchParams, name) {
  const raw = searchParams.get(name);
  if (raw === null) {
    return undefined;
  }
  if (!/^(0|[1-9]\d*)$/.test(raw)) {
    throw new DomainError(
      "INVALID_CAPACITY_FILTER",
      `${name} must be a non-negative integer.`,
    );
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new DomainError(
      "INVALID_CAPACITY_FILTER",
      `${name} must be a non-negative integer.`,
    );
  }
  return value;
}

function presentEvent(record) {
  const event = { ...record.event };
  delete event.organizerId;
  return {
    ...event,
    published: record.published,
    ticketTiers: record.event.ticketTiers.map((tier) => ({
      ...tier,
      available: record.ticketing.available(tier.id),
    })),
  };
}

function getUser(request, store, requiredRole) {
  const authorization = request.headers.authorization ?? "";
  const match = /^Bearer ([A-Za-z0-9_-]{40,128})$/.exec(authorization);
  const user = match ? store.authenticate(match[1]) : undefined;
  if (!user) {
    const error = new Error("Sign in to continue.");
    error.status = 401;
    error.code = "AUTHENTICATION_REQUIRED";
    throw error;
  }
  if (requiredRole && user.role !== requiredRole) {
    const error = new Error(`This action requires the ${requiredRole} role.`);
    error.status = 403;
    error.code = "ROLE_FORBIDDEN";
    throw error;
  }
  return user;
}

function assertEventOwner(store, eventId, user) {
  if (store.eventOwnerId(eventId) !== user.id) {
    const error = new Error("You can only manage events that you created.");
    error.status = 403;
    error.code = "EVENT_FORBIDDEN";
    throw error;
  }
}

function findBooking(store, reference) {
  for (const record of store.publishedEvents()) {
    const booking = record.ticketing.findBooking(reference);
    if (booking) {
      return { record, booking };
    }
  }
  return undefined;
}

async function presentBooking(booking, ticketSecret, { includeTicket = true } = {}) {
  if (
    !includeTicket ||
    booking.status !== "confirmed" ||
    booking.paymentStatus !== "paid" ||
    booking.checkedIn
  ) {
    return booking;
  }
  const token = signTicket(
    {
      version: 1,
      eventId: booking.eventId,
      bookingReference: booking.reference,
      ticketId: booking.ticketId,
    },
    ticketSecret,
  );
  return {
    ...booking,
    ticket: {
      token,
      qrDataUrl: await QRCode.toDataURL(token, {
        errorCorrectionLevel: "M",
        margin: 2,
        width: 240,
      }),
    },
  };
}

function routeSegments(pathname) {
  return pathname.split("/").filter(Boolean).map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      throw new DomainError("INVALID_PATH", "The request path is invalid.");
    }
  });
}

async function dispatch(request, response, url, store, ticketSecret) {
  store.expireTimedReservations();
  const segments = routeSegments(url.pathname);
  const [apiPrefix, resource, resourceId, action] = segments;
  if (apiPrefix !== "api") {
    throw new DomainError("NOT_FOUND", "API route not found.");
  }

  if (resource === "auth" && segments.length === 3) {
    if (resourceId === "signup") {
      if (request.method !== "POST") throw methodNotAllowed("POST");
      const body = await readJsonBody(request);
      if (Object.hasOwn(body, "role")) {
        const error = new Error("Public sign-up creates attendee accounts only.");
        error.status = 400;
        error.code = "ROLE_NOT_ASSIGNABLE";
        throw error;
      }
      const user = await store.createAccount({ ...body, role: "attendee" });
      const session = await store.login({ email: body.email, password: body.password });
      sendJson(request, response, 201, { ...session, user });
      return;
    }
    if (resourceId === "login") {
      if (request.method !== "POST") throw methodNotAllowed("POST");
      sendJson(request, response, 200, await store.login(await readJsonBody(request)));
      return;
    }
    if (resourceId === "me") {
      if (request.method !== "GET") throw methodNotAllowed("GET");
      sendJson(request, response, 200, { user: getUser(request, store) });
      return;
    }
    if (resourceId === "logout") {
      if (request.method !== "POST") throw methodNotAllowed("POST");
      const user = getUser(request, store);
      const token = request.headers.authorization.slice("Bearer ".length);
      store.logout(token);
      sendJson(request, response, 200, { success: true, userId: user.id });
      return;
    }
  }

  if (resource === "me" && resourceId === "bookings" && segments.length === 3) {
    if (request.method !== "GET") throw methodNotAllowed("GET");
    const user = getUser(request, store, "attendee");
    const bookings = await Promise.all(
      store.attendeeBookings(user.id).map((booking) =>
        presentBooking(booking, ticketSecret),
      ),
    );
    sendJson(request, response, 200, bookings);
    return;
  }

  if (
    resource === "me" &&
    resourceId === "waitlist-offers" &&
    segments.length === 3
  ) {
    if (request.method !== "GET") throw methodNotAllowed("GET");
    const user = getUser(request, store, "attendee");
    sendJson(request, response, 200, store.attendeeWaitlistOffers(user.id));
    return;
  }

  if (
    resource === "waitlist" &&
    resourceId &&
    action === "accept" &&
    segments.length === 4
  ) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "attendee");
    const offer = store.waitlistOfferForAttendee(resourceId, user.id);
    if (!offer) {
      throw new DomainError(
        "WAITLIST_OFFER_NOT_FOUND",
        "This waitlist offer is not available to your account.",
      );
    }
    const record = store.find(offer.eventId);
    if (!record) {
      throw new DomainError("EVENT_NOT_FOUND", `Event "${offer.eventId}" was not found.`);
    }
    sendJson(request, response, 200, {
      booking: record.ticketing.acceptWaitlistOffer(resourceId, user.id),
    });
    return;
  }

  if (
    resource === "organizer" &&
    ["events", "bookings"].includes(resourceId) &&
    segments.length === 3
  ) {
    if (request.method !== "GET") throw methodNotAllowed("GET");
    const user = getUser(request, store, "organizer");
    const records =
      resourceId === "events"
        ? store.organizerEvents(user.id).map(presentEvent)
        : store.organizerBookings(user.id);
    sendJson(request, response, 200, records);
    return;
  }

  if (resource === "events" && segments.length === 2) {
    if (request.method === "POST") {
      const user = getUser(request, store, "organizer");
      const body = await readJsonBody(request);
      const record = store.create({ ...body, organizerId: user.id });
      sendJson(request, response, 201, presentEvent(record));
      return;
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const published = store.publishedEvents().filter(
        (record) => !withdrawnDemoEventIds.includes(record.event.id),
      );
      const searched = searchEvents(
        published.map((record) => record.event),
        url.searchParams.get("search") ?? "",
      );
      const filtered = filterEvents(searched, {
        ticketTierId: url.searchParams.get("tierId") ?? undefined,
        minCapacity: parseCapacityQuery(url.searchParams, "minCapacity"),
        maxCapacity: parseCapacityQuery(url.searchParams, "maxCapacity"),
      });
      const sorted = sortEvents(filtered, {
        by: url.searchParams.get("sortBy") ?? "name",
        direction: url.searchParams.get("sortDirection") ?? "asc",
      });
      const records = new Map(published.map((record) => [record.event.id, record]));
      sendJson(request, response, 200, sorted.map((event) => presentEvent(records.get(event.id))));
      return;
    }
    throw methodNotAllowed("GET, HEAD, POST");
  }

  if (resource === "events" && resourceId && segments.length === 3) {
    const record = store.find(resourceId);
    const user = request.headers.authorization ? getUser(request, store) : undefined;
    if (
      !record ||
      (!record.published && record.event.organizerId !== user?.id)
    ) {
      throw new DomainError("EVENT_NOT_FOUND", `Event "${resourceId}" was not found.`);
    }
    if (request.method === "PATCH") {
      const organizer = getUser(request, store, "organizer");
      assertEventOwner(store, resourceId, organizer);
      const body = await readJsonBody(request);
      const updated = store.updateEvent(resourceId, {
        name: body.name,
        description: body.description,
        venue: body.venue,
        startsAt: body.startsAt || undefined,
        category: body.category,
        currency: body.currency,
        ticketTiers: body.ticketTiers,
      });
      sendJson(request, response, 200, presentEvent(updated));
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      throw methodNotAllowed("GET, HEAD, PATCH");
    }
    sendJson(request, response, 200, presentEvent(record));
    return;
  }

  if (resource === "events" && resourceId && action === "publish" && segments.length === 4) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "organizer");
    if (!store.find(resourceId)) {
      throw new DomainError("EVENT_NOT_FOUND", `Event "${resourceId}" was not found.`);
    }
    assertEventOwner(store, resourceId, user);
    sendJson(request, response, 200, presentEvent(store.publish(resourceId)));
    return;
  }

  if (resource === "events" && resourceId && action === "staff" && segments.length === 4) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "organizer");
    const body = await readJsonBody(request);
    const staff = await store.createStaffAccount({
      ...body,
      eventId: resourceId,
      organizerId: user.id,
    });
    sendJson(request, response, 201, { user: staff });
    return;
  }

  if (
    resource === "staff" &&
    resourceId === "check-in" &&
    segments.length === 3
  ) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "staff");
    const { token } = await readJsonBody(request);
    const ticket = verifyTicket(token, ticketSecret);
    if (!ticket) {
      throw new DomainError("INVALID_TICKET", "The ticket signature is invalid.");
    }
    if (!store.isStaffAssigned(user.id, ticket.eventId)) {
      const error = new Error("You are not assigned to this event.");
      error.status = 403;
      error.code = "EVENT_FORBIDDEN";
      throw error;
    }
    const record = store.find(ticket.eventId);
    if (!record) {
      throw new DomainError("EVENT_NOT_FOUND", `Event "${ticket.eventId}" was not found.`);
    }
    const booking = record.ticketing.findBooking(ticket.bookingReference);
    if (!booking) {
      throw new DomainError("BOOKING_NOT_FOUND", "Booking was not found for this event.");
    }
    sendJson(request, response, 200, {
      booking: record.ticketing.checkIn(ticket.bookingReference, ticket.ticketId),
    });
    return;
  }

  if (
    resource === "events" &&
    resourceId &&
    ["bookings", "waitlist"].includes(action) &&
    segments.length === 4
  ) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "attendee");
    const record = store.find(resourceId);
    if (!record) {
      throw new DomainError("EVENT_NOT_FOUND", `Event "${resourceId}" was not found.`);
    }
    if (!record.published) {
      throw new DomainError(
        "EVENT_NOT_PUBLISHED",
        "Bookings are only available for published events.",
      );
    }
    const input = await readJsonBody(request);
    const result =
      action === "bookings"
        ? record.ticketing.book({
            ...input,
            attendeeName: user.name,
            attendeeUserId: user.id,
          })
        : record.ticketing.joinWaitlist({
            ...input,
            attendeeName: user.name,
            attendeeUserId: user.id,
          });
    sendJson(request, response, 201, result);
    return;
  }

  if (resource === "bookings" && resourceId && segments.length === 3) {
    const user = getUser(request, store);
    const result = findBooking(store, resourceId);
    if (!result) {
      throw new DomainError("BOOKING_NOT_FOUND", `Booking "${resourceId}" was not found.`);
    }
    const ownsBooking = result.booking.attendeeUserId === user.id;
    const managesEvent =
      user.role === "organizer" &&
      store.eventOwnerId(result.booking.eventId) === user.id;
    if (!ownsBooking && !managesEvent) {
      const error = new Error("This booking belongs to another account.");
      error.status = 403;
      error.code = "BOOKING_FORBIDDEN";
      throw error;
    }
    if (request.method === "GET" || request.method === "HEAD") {
      sendJson(
        request,
        response,
        200,
        await presentBooking(result.booking, ticketSecret, {
          includeTicket: ownsBooking,
        }),
      );
      return;
    }
    if (request.method === "DELETE") {
      if (user.role !== "attendee" || !ownsBooking) {
        const error = new Error("Only the attendee can cancel this booking.");
        error.status = 403;
        error.code = "BOOKING_FORBIDDEN";
        throw error;
      }
      const cancellation = result.record.ticketing.cancel(resourceId);
      sendJson(request, response, 200, {
        ...cancellation,
        ...(cancellation.refund
          ? {
              refund: {
                ...cancellation.refund,
                status: "succeeded",
              },
            }
          : {}),
      });
      return;
    }
    throw methodNotAllowed("GET, HEAD, DELETE");
  }

  if (
    resource === "bookings" &&
    resourceId &&
    action === "pay" &&
    segments.length === 4
  ) {
    if (request.method !== "POST") throw methodNotAllowed("POST");
    const user = getUser(request, store, "attendee");
    const result = findBooking(store, resourceId);
    if (!result) {
      throw new DomainError("BOOKING_NOT_FOUND", `Booking "${resourceId}" was not found.`);
    }
    if (result.booking.attendeeUserId !== user.id) {
      const error = new Error("This booking belongs to another account.");
      error.status = 403;
      error.code = "BOOKING_FORBIDDEN";
      throw error;
    }
    const booking = result.record.ticketing.recordPayment(resourceId);
    sendJson(request, response, 200, {
      booking: await presentBooking(booking, ticketSecret),
      payment: { status: "succeeded", simulated: true },
    });
    return;
  }

  throw new DomainError("NOT_FOUND", "API route not found.");
}

export function createApiHandler(
  store,
  { ticketSecret = randomBytes(32).toString("base64url") } = {},
) {
  if (!store) {
    throw new TypeError("An event store dependency is required.");
  }
  if (typeof ticketSecret !== "string" || ticketSecret.length < 32) {
    throw new TypeError("A ticket signing secret with at least 32 characters is required.");
  }
  return async (request, response, url) => {
    try {
      await dispatch(request, response, url, store, ticketSecret);
    } catch (error) {
      if (error.status) {
        sendError(request, response, error.status, error.code, error.message,
          error.allow ? { Allow: error.allow } : {},
        );
        return;
      }
      if (error instanceof DomainError) {
        const status =
          statusByError.get(error.code) ??
          (error.code === "NOT_FOUND" ? 404 : 400);
        sendError(request, response, status, error.code, error.message);
        return;
      }
      console.error("API request failed:", error);
      sendError(
        request,
        response,
        500,
        "INTERNAL_ERROR",
        "An internal server error occurred.",
      );
    }
  };
}
