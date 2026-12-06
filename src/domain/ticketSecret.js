import { randomBytes } from "node:crypto";
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export function loadTicketSigningSecret(filePath) {
  if (typeof filePath !== "string" || filePath.length === 0) {
    throw new TypeError("A local ticket signing key path is required.");
  }
  const absolutePath = resolve(filePath);
  mkdirSync(dirname(absolutePath), { recursive: true });

  if (!existsSync(absolutePath)) {
    const secret = randomBytes(32);
    try {
      const descriptor = openSync(absolutePath, "wx", 0o600);
      try {
        writeFileSync(descriptor, secret);
      } finally {
        closeSync(descriptor);
      }
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
  }

  const secret = readFileSync(absolutePath);
  if (secret.length !== 32) {
    throw new Error(`Ticket signing key at "${absolutePath}" must be exactly 32 bytes.`);
  }
  return secret.toString("base64url");
}
