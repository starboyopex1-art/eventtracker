import { fail } from "./errors.js";

function assertEvents(events) {
  if (!Array.isArray(events)) {
    fail("INVALID_EVENTS", "Events must be provided as an array.");
  }
}

function eventCapacity(event) {
  return event.ticketTiers.reduce((total, tier) => total + tier.capacity, 0);
}

export function searchEvents(events, query) {
  assertEvents(events);
  if (typeof query !== "string") {
    fail("INVALID_SEARCH_QUERY", "The event search query must be a string.");
  }

  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (normalizedQuery.length === 0) {
    return events.slice();
  }

  return events.filter((event) =>
    event.name.toLocaleLowerCase().includes(normalizedQuery),
  );
}

export function filterEvents(
  events,
  { ticketTierId, minCapacity, maxCapacity } = {},
) {
  assertEvents(events);

  if (ticketTierId !== undefined && typeof ticketTierId !== "string") {
    fail("INVALID_TICKET_TIER_FILTER", "Ticket tier filter must be a string.");
  }
  for (const [name, value] of [
    ["minCapacity", minCapacity],
    ["maxCapacity", maxCapacity],
  ]) {
    if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
      fail("INVALID_CAPACITY_FILTER", `${name} must be a non-negative integer.`);
    }
  }
  if (
    minCapacity !== undefined &&
    maxCapacity !== undefined &&
    minCapacity > maxCapacity
  ) {
    fail(
      "INVALID_CAPACITY_FILTER",
      "Minimum capacity cannot exceed maximum capacity.",
    );
  }

  return events.filter((event) => {
    if (
      ticketTierId !== undefined &&
      !event.ticketTiers.some((tier) => tier.id === ticketTierId)
    ) {
      return false;
    }
    const capacity = eventCapacity(event);
    return (
      (minCapacity === undefined || capacity >= minCapacity) &&
      (maxCapacity === undefined || capacity <= maxCapacity)
    );
  });
}

export function mergeSort(items, compare) {
  if (!Array.isArray(items)) {
    fail("INVALID_SORT_INPUT", "Items to sort must be provided as an array.");
  }
  if (typeof compare !== "function") {
    fail("INVALID_COMPARATOR", "A comparison function is required.");
  }
  if (items.length < 2) {
    return items.slice();
  }

  const middle = Math.floor(items.length / 2);
  const left = mergeSort(items.slice(0, middle), compare);
  const right = mergeSort(items.slice(middle), compare);
  const sorted = [];
  let leftIndex = 0;
  let rightIndex = 0;

  while (leftIndex < left.length && rightIndex < right.length) {
    if (compare(left[leftIndex], right[rightIndex]) <= 0) {
      sorted.push(left[leftIndex]);
      leftIndex += 1;
    } else {
      sorted.push(right[rightIndex]);
      rightIndex += 1;
    }
  }

  return sorted
    .concat(left.slice(leftIndex))
    .concat(right.slice(rightIndex));
}

export function createEventComparator({ by = "name", direction = "asc" } = {}) {
  if (!["name", "capacity"].includes(by)) {
    fail("INVALID_SORT_FIELD", `Events cannot be sorted by "${by}".`);
  }
  if (!["asc", "desc"].includes(direction)) {
    fail("INVALID_SORT_DIRECTION", 'Sort direction must be "asc" or "desc".');
  }

  const multiplier = direction === "asc" ? 1 : -1;
  return (left, right) => {
    const leftValue = by === "name" ? left.name : eventCapacity(left);
    const rightValue = by === "name" ? right.name : eventCapacity(right);
    let comparison;
    if (typeof leftValue === "string") {
      comparison = leftValue.localeCompare(rightValue, undefined, {
        sensitivity: "base",
      });
    } else {
      comparison = leftValue - rightValue;
    }
    return comparison * multiplier;
  };
}

export function sortEvents(events, options) {
  assertEvents(events);
  return mergeSort(events, createEventComparator(options));
}
