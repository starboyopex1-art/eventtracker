import { SqliteEventStore } from "../src/domain/sqliteEventStore.js";
import { seedDemoEvents } from "../src/domain/demoEvents.js";
import { createApiHandler } from "../src/http/api.js";

export function createDemoApiHandler() {
  const store = new SqliteEventStore(":memory:");
  seedDemoEvents(store);
  const handleApi = createApiHandler(store);

  return {
    handler: async (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      await handleApi(request, response, url);
    },
    close: () => store.close(),
  };
}

const demoApi = createDemoApiHandler();

export default demoApi.handler;
