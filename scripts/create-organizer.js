import { fileURLToPath } from "node:url";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";

const { ORGANIZER_NAME, ORGANIZER_EMAIL, ORGANIZER_PASSWORD } = process.env;
if (!ORGANIZER_NAME || !ORGANIZER_EMAIL || !ORGANIZER_PASSWORD) {
  throw new Error(
    "Set ORGANIZER_NAME, ORGANIZER_EMAIL, and ORGANIZER_PASSWORD in the environment.",
  );
}

const databasePath =
  process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/events.sqlite", import.meta.url));
const store = new SqliteEventStore(databasePath);

try {
  const user = await store.createAccount({
    name: ORGANIZER_NAME,
    email: ORGANIZER_EMAIL,
    password: ORGANIZER_PASSWORD,
    role: "organizer",
  });
  console.log(`Organizer account created for ${user.email}.`);
} finally {
  store.close();
}
