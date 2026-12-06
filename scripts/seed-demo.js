import { fileURLToPath } from "node:url";
import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";

const databasePath =
  process.env.DATABASE_PATH ??
  fileURLToPath(new URL("../data/events.sqlite", import.meta.url));
const store = new SqliteEventStore(databasePath);

try {
  const { createdCount, publishedCount } = seedDemoEvents(store);
  console.log(
    `${createdCount} sample event(s) added. ${publishedCount} published events are available locally.`,
  );
} finally {
  store.close();
}
