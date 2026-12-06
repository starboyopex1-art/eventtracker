import { createHmac, timingSafeEqual } from "node:crypto";

function encode(value) {
  return Buffer.from(value).toString("base64url");
}

export function signTicket(payload, secret) {
  if (typeof secret !== "string" || secret.length < 32) {
    throw new TypeError("Ticket signing secret must contain at least 32 characters.");
  }
  const body = encode(JSON.stringify(payload));
  const signature = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${signature}`;
}

export function verifyTicket(token, secret) {
  if (
    typeof token !== "string" ||
    token.length > 2048 ||
    !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/.test(token) ||
    typeof secret !== "string" ||
    secret.length < 32
  ) {
    return undefined;
  }

  const [body, signature] = token.split(".");
  const expected = createHmac("sha256", secret).update(body).digest();
  const actual = Buffer.from(signature, "base64url");
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return undefined;
  }

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (
      payload?.version !== 1 ||
      typeof payload.eventId !== "string" ||
      typeof payload.bookingReference !== "string" ||
      typeof payload.ticketId !== "string"
    ) {
      return undefined;
    }
    return payload;
  } catch {
    return undefined;
  }
}
