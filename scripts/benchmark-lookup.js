import { performance } from "node:perf_hooks";

const recordCount = 100_000;
const lookupCount = 500;
const records = Array.from({ length: recordCount }, (_, index) => ({
  reference: `BK-${String(index).padStart(6, "0")}`,
  attendeeName: `Attendee ${index}`,
}));
const byReference = new Map(
  records.map((record) => [record.reference, record]),
);
const references = Array.from(
  { length: lookupCount },
  (_, index) => records[(index * 197) % recordCount].reference,
);

function timeLookups(lookup) {
  const start = performance.now();
  let checksum = 0;
  for (const reference of references) {
    const record = lookup(reference);
    if (!record) {
      throw new Error(`Missing benchmark record: ${reference}`);
    }
    checksum += record.attendeeName.length;
  }
  return { milliseconds: performance.now() - start, checksum };
}

const arrayResult = timeLookups((reference) =>
  records.find((record) => record.reference === reference),
);
const mapResult = timeLookups((reference) => byReference.get(reference));
if (arrayResult.checksum !== mapResult.checksum) {
  throw new Error("Array and Map lookups returned different results.");
}

console.log(`Records: ${recordCount.toLocaleString()}`);
console.log(`Lookups: ${lookupCount.toLocaleString()}`);
console.log(`Array.find: ${arrayResult.milliseconds.toFixed(2)} ms`);
console.log(`Map.get:    ${mapResult.milliseconds.toFixed(2)} ms`);
if (mapResult.milliseconds > 0) {
  console.log(
    `Map speedup: ${(arrayResult.milliseconds / mapResult.milliseconds).toFixed(1)}x`,
  );
}
