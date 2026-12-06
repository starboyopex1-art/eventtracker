import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { EventStore } from "../domain/eventStore.js";
import { createApiHandler } from "./api.js";

const securityHeaders = {
  "Content-Security-Policy":
    "default-src 'self'; base-uri 'self'; connect-src 'self'; font-src 'self' data:; form-action 'self'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Permissions-Policy": "camera=(self), geolocation=(), microphone=()",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

const publicDirectory = new URL("../../public/", import.meta.url);
const staticFiles = new Map([
  ["/", { file: "index.html", type: "text/html; charset=utf-8" }],
  ["/styles.css", { file: "styles.css", type: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", type: "text/javascript; charset=utf-8" }],
  ["/api-client.js", { file: "api-client.js", type: "text/javascript; charset=utf-8" }],
  ["/images/hero-concert.jpg", { file: "images/hero-concert.jpg", type: "image/jpeg" }],
  ["/images/live-music.jpg", { file: "images/live-music.jpg", type: "image/jpeg" }],
  ["/images/food-event.jpg", { file: "images/food-event.jpg", type: "image/jpeg" }],
  ["/images/arts-event.jpg", { file: "images/arts-event.jpg", type: "image/jpeg" }],
  ["/images/cinema-event.jpg", { file: "images/cinema-event.jpg", type: "image/jpeg" }],
  ["/images/nigerian-film-set.jpg", { file: "images/nigerian-film-set.jpg", type: "image/jpeg" }],
]);

function sendText(response, status, body, contentType) {
  response.writeHead(status, {
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
  });
  response.end(body);
}

export function createRequestHandler({
  store = new EventStore(),
  ticketSecret,
  apiRateLimit = 120,
  apiRateWindowMs = 60_000,
  clock = Date.now,
} = {}) {
  if (!Number.isSafeInteger(apiRateLimit) || apiRateLimit < 1) {
    throw new TypeError("apiRateLimit must be a positive whole number.");
  }
  if (!Number.isSafeInteger(apiRateWindowMs) || apiRateWindowMs < 1) {
    throw new TypeError("apiRateWindowMs must be a positive whole number.");
  }
  const handleApi = createApiHandler(store, { ticketSecret });
  const apiRequests = new Map();
  return async (request, response) => {
    for (const [name, value] of Object.entries(securityHeaders)) {
      response.setHeader(name, value);
    }
    const requestUrl = new URL(request.url ?? "/", "http://localhost");
    if (requestUrl.pathname === "/api" || requestUrl.pathname.startsWith("/api/")) {
      const now = clock();
      const key = request.socket.remoteAddress ?? "unknown";
      let limit = apiRequests.get(key);
      if (!limit || limit.expiresAt <= now) {
        limit = { count: 0, expiresAt: now + apiRateWindowMs };
        apiRequests.set(key, limit);
      }
      if (limit.count >= apiRateLimit) {
        response.writeHead(429, {
          "Content-Type": "application/json; charset=utf-8",
          "Retry-After": String(Math.max(1, Math.ceil((limit.expiresAt - now) / 1000))),
        });
        response.end(JSON.stringify({
          error: { code: "RATE_LIMITED", message: "Too many API requests. Try again shortly." },
        }));
        return;
      }
      limit.count += 1;
      await handleApi(request, response, requestUrl);
      return;
    }

    const isHealthCheck = requestUrl.pathname === "/health";
    const staticFile = staticFiles.get(requestUrl.pathname);

    if (!isHealthCheck && !staticFile) {
      sendText(response, 404, "Not Found", "text/plain; charset=utf-8");
      return;
    }

    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, {
        Allow: "GET, HEAD",
        "Content-Type": "text/plain; charset=utf-8",
        "X-Content-Type-Options": "nosniff",
      });
      response.end("Method Not Allowed");
      return;
    }

    if (isHealthCheck) {
      response.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      response.end(request.method === "HEAD" ? undefined : '{"status":"ok"}');
      return;
    }

    try {
      const body = await readFile(new URL(staticFile.file, publicDirectory));
      response.writeHead(200, {
        "Content-Type": staticFile.type,
        "X-Content-Type-Options": "nosniff",
      });
      response.end(request.method === "HEAD" ? undefined : body);
    } catch (error) {
      console.error(`Failed to serve ${staticFile.file}:`, error);
      sendText(
        response,
        500,
        "Internal Server Error",
        "text/plain; charset=utf-8",
      );
    }
  };
}

export function createAppServer(options) {
  return createServer(createRequestHandler(options));
}
