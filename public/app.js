import {
  apiRequest,
  ApiError,
  clearSession,
  getSession,
  saveSession,
} from "./api-client.js";

const savedReferencesKey = "gather.bookingReferences";
const holdDurationSeconds = 5 * 60;
const eventGrid = document.querySelector("#event-grid");
const eventFilters = document.querySelector("#event-filters");
const categoryChips = document.querySelector("#category-chips");
const themeToggle = document.querySelector("#theme-toggle");
const searchInput = document.querySelector("#search-input");
const categoryFilter = document.querySelector("#category-filter");
const sortFilter = document.querySelector("#sort-filter");
const resultsCount = document.querySelector("#results-count");
const emptyState = document.querySelector("#empty-state");
const eventDialog = document.querySelector("#event-dialog");
const reserveForm = document.querySelector("#reserve-form");
const waitlistForm = document.querySelector("#waitlist-form");
const tierSelect = document.querySelector("#tier-select");
const ticketQuantity = document.querySelector("#ticket-quantity");
const attendeeName = document.querySelector("#attendee-name");
const bookingMessage = document.querySelector("#booking-message");
const paymentMessage = document.querySelector("#payment-message");
const bookingList = document.querySelector("#booking-list");
const lookupMessage = document.querySelector("#lookup-message");
const toast = document.querySelector("#toast");

let events = [];
let selectedEvent;
let currentBooking;
let countdownInterval;
let secondsRemaining = holdDurationSeconds;
let toastTimeout;
let currentUser = getSession()?.user;
let authMode = "login";
let editingEventId;

function formatMoney(cents, currency = "USD") {
  return new Intl.NumberFormat(currency === "NGN" ? "en-NG" : undefined, {
    style: "currency",
    currency,
    minimumFractionDigits: currency === "NGN" ? 0 : undefined,
    maximumFractionDigits: currency === "NGN" ? 0 : undefined,
  }).format(cents / 100);
}

function formatEventDate(value, options = {}) {
  if (!value) {
    return "Date to be announced";
  }
  const dateString = value.slice(0, 10);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(dateString)
    ? new Date(`${dateString}T12:00:00Z`)
    : new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Date to be announced";
  }
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...options,
  }).format(date);
}

function getStoredReferences() {
  try {
    const stored = JSON.parse(localStorage.getItem(savedReferencesKey) ?? "[]");
    return Array.isArray(stored)
      ? [...new Set(stored.filter((value) => typeof value === "string"))]
      : [];
  } catch {
    showToast("Your browser could not access saved tickets. Keep your booking reference somewhere safe.");
    return [];
  }
}

function saveReference(reference) {
  try {
    const references = getStoredReferences();
    localStorage.setItem(
      savedReferencesKey,
      JSON.stringify([...new Set([reference, ...references])]),
    );
  } catch {
    showToast("Booking completed. Save your reference so you can look it up later.");
  }
}

function setMessage(element, message, { success = false } = {}) {
  element.textContent = message;
  element.classList.toggle("success", success);
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => toast.classList.remove("visible"), 5000);
}

function applyTheme(theme, persist = false) {
  const isDark = theme === "dark";
  document.documentElement.dataset.theme = isDark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]').content =
    isDark ? "#15131d" : "#f6f7f3";
  themeToggle.setAttribute("aria-pressed", String(isDark));
  themeToggle.setAttribute(
    "aria-label",
    `Switch to ${isDark ? "light" : "dark"} mode`,
  );
  themeToggle.querySelector(".theme-toggle-icon").textContent = isDark ? "☀" : "☾";
  document.querySelector("#theme-toggle-label").textContent = isDark ? "Light" : "Dark";

  if (persist) {
    try {
      localStorage.setItem("gather.theme", isDark ? "dark" : "light");
    } catch {
      showToast("Theme changed, but this browser could not save your preference.");
    }
  }
}

function errorMessage(error) {
  if (error instanceof ApiError) {
    if (error.code === "AUTHENTICATION_REQUIRED" && !currentUser) {
      document.querySelector("#account-dialog").showModal();
    }
    if (error.code === "SOLD_OUT") {
      return "Those tickets just sold out. Please choose another ticket type or join the waitlist.";
    }
    if (error.code === "EVENT_NOT_FOUND") {
      return "We couldn’t find that event. Refresh the list and try again.";
    }
    return error.message;
  }
  return "We couldn’t reach the local server. Check that it’s running, then try again.";
}

function getPalette(index) {
  return `palette-${(index % 6) + 1}`;
}

function eventPhoto(event) {
  const category = event.category.toLowerCase();
  const name = event.name.toLowerCase();
  if (name.includes("cinema") || name.includes("film")) {
    return "/images/cinema-event.jpg";
  }
  if (category.includes("food") || category.includes("drink")) {
    return "/images/food-event.jpg";
  }
  if (category.includes("art") || category.includes("culture")) {
    return "/images/arts-event.jpg";
  }
  return "/images/live-music.jpg";
}

function createArtwork(className, index, event) {
  const artwork = document.createElement("div");
  artwork.className = `${className} ${getPalette(index)}`;
  artwork.setAttribute("aria-hidden", "true");
  const image = document.createElement("img");
  image.className = "event-photo";
  image.src = eventPhoto(event);
  image.alt = "";
  image.loading = "lazy";
  image.decoding = "async";
  artwork.append(image);
  return artwork;
}

function eventPrice(event) {
  const prices = event.ticketTiers.map((tier) => tier.priceCents ?? event.priceCents ?? 0);
  return prices.length ? Math.min(...prices) : 0;
}

function createEventCard(event, index) {
  const article = document.createElement("article");
  article.className = "event-card";

  const artwork = createArtwork("event-card-art", index, event);
  const category = document.createElement("span");
  category.className = "event-type";
  category.textContent = event.category;
  artwork.append(category);
  if (event.startsAt) {
    const dateString = event.startsAt.slice(0, 10);
    const eventDate = /^\d{4}-\d{2}-\d{2}$/.test(dateString)
      ? new Date(`${dateString}T12:00:00Z`)
      : new Date(event.startsAt);
    if (!Number.isNaN(eventDate.getTime())) {
      const dateBadge = document.createElement("span");
      dateBadge.className = "event-date-badge";
      const month = document.createElement("small");
      month.textContent = new Intl.DateTimeFormat(undefined, { month: "short" })
        .format(eventDate);
      const day = document.createElement("strong");
      day.textContent = String(eventDate.getDate());
      dateBadge.append(month, day);
      artwork.append(dateBadge);
    }
  }

  const body = document.createElement("div");
  body.className = "event-card-body";
  const date = document.createElement("p");
  date.className = "event-card-date";
  date.textContent = formatEventDate(event.startsAt, {
    weekday: "short",
    year: undefined,
  });
  const title = document.createElement("h3");
  title.textContent = event.name;
  const venue = document.createElement("p");
  venue.className = "event-card-venue";
  venue.textContent = event.venue;
  const bottom = document.createElement("div");
  bottom.className = "event-card-bottom";
  const price = document.createElement("span");
  price.className = "event-price";
  price.textContent = `From ${formatMoney(eventPrice(event), event.currency)}`;
  const priceNote = document.createElement("small");
  priceNote.textContent = " / ticket";
  price.append(priceNote);
  const openButton = document.createElement("button");
  openButton.className = "event-card-button";
  openButton.type = "button";
  openButton.dataset.eventId = event.id;
  openButton.textContent = "Get tickets →";
  const availability = document.createElement("p");
  const hasAvailability = event.ticketTiers.some((tier) => tier.available > 0);
  availability.className = `event-card-availability${hasAvailability ? "" : " sold-out"}`;
  availability.textContent = hasAvailability ? "Tickets available" : "Join the waitlist";
  bottom.append(price, openButton);
  body.append(date, title, venue, availability, bottom);
  article.append(artwork, body);
  return article;
}

function updateCategories() {
  const selected = categoryFilter.value;
  const categories = [...new Set(events.map((event) => event.category))].sort((a, b) =>
    a.localeCompare(b),
  );
  categoryFilter.replaceChildren(new Option("All experiences", ""));
  for (const category of categories) {
    categoryFilter.add(new Option(category, category));
  }
  if (categories.includes(selected)) {
    categoryFilter.value = selected;
  }
  const categoryOptions = [
    { label: "All events", value: "" },
    ...categories.map((category) => ({ label: category, value: category })),
  ];
  categoryChips.replaceChildren(
    ...categoryOptions.map(({ label, value }) => {
      const button = document.createElement("button");
      button.className = "category-chip";
      button.type = "button";
      button.dataset.category = value;
      button.textContent = label;
      button.setAttribute("aria-pressed", String(value === categoryFilter.value));
      return button;
    }),
  );
}

function sortEventsForDisplay(list) {
  const sorted = list.slice();
  if (sortFilter.value === "name") {
    sorted.sort((a, b) => a.name.localeCompare(b.name));
  } else if (sortFilter.value === "price") {
    sorted.sort((a, b) => eventPrice(a) - eventPrice(b) || a.name.localeCompare(b.name));
  } else {
    sorted.sort(
      (a, b) =>
        (a.startsAt ? Date.parse(a.startsAt) : Number.MAX_SAFE_INTEGER) -
          (b.startsAt ? Date.parse(b.startsAt) : Number.MAX_SAFE_INTEGER) ||
        a.name.localeCompare(b.name),
    );
  }
  return sorted;
}

function renderEvents() {
  const category = categoryFilter.value;
  for (const chip of categoryChips.querySelectorAll(".category-chip")) {
    chip.setAttribute("aria-pressed", String(chip.dataset.category === category));
  }
  const filtered = events.filter((event) => !category || event.category === category);
  const sorted = sortEventsForDisplay(filtered);
  eventGrid.replaceChildren(...sorted.map(createEventCard));
  eventGrid.setAttribute("aria-busy", "false");
  emptyState.hidden = sorted.length !== 0;
  emptyState.querySelector("h3").textContent = "No plans found. Yet.";
  emptyState.querySelector("p").textContent =
    "Try another search, or clear your filters and see what’s on.";
  resultsCount.textContent = `${sorted.length} ${sorted.length === 1 ? "event" : "events"} to book`;
}

async function loadEvents() {
  eventGrid.setAttribute("aria-busy", "true");
  resultsCount.textContent = "Finding good things…";
  try {
    const query = new URLSearchParams();
    const search = searchInput.value.trim();
    if (search) {
      query.set("search", search);
    }
    query.set("sortBy", "name");
    events = await apiRequest(`/api/events?${query}`);
    if (selectedEvent) {
      selectedEvent = events.find((event) => event.id === selectedEvent.id) ?? selectedEvent;
    }
    updateCategories();
    renderEvents();
  } catch (error) {
    eventGrid.replaceChildren();
    eventGrid.setAttribute("aria-busy", "false");
    emptyState.hidden = false;
    emptyState.querySelector("h3").textContent = "We couldn’t load events.";
    emptyState.querySelector("p").textContent = errorMessage(error);
    resultsCount.textContent = "Event list unavailable";
  }
}

function updateSelectedTier() {
  if (!selectedEvent) {
    return;
  }
  const tier = selectedEvent.ticketTiers.find((item) => item.id === tierSelect.value);
  if (!tier) {
    return;
  }
  const available = tier.available;
  const soldOut = available === 0;
  const quantity = Number(ticketQuantity.value) || 1;
  document.querySelector("#reserve-button").disabled = soldOut;
  ticketQuantity.max = String(Math.max(1, Math.min(available, 10)));
  if (quantity > available && available > 0) {
    ticketQuantity.value = String(available);
  }
  document.querySelector("#tier-availability").textContent = soldOut
    ? "Sold out — join the waitlist to be next in line."
    : `${available} ${available === 1 ? "ticket" : "tickets"} left · ${formatMoney(tier.priceCents, selectedEvent.currency)} each`;
  document.querySelector("#tier-availability").classList.toggle("sold-out", soldOut);
  reserveForm.hidden = false;
  document.querySelector("#waitlist-stage").hidden = !soldOut;
}

function showEventDialog(event) {
  selectedEvent = event;
  currentBooking = undefined;
  reserveForm.reset();
  waitlistForm.reset();
  reserveForm.hidden = false;
  waitlistForm.hidden = true;
  document.querySelector("#reserve-stage").hidden = false;
  document.querySelector("#waitlist-stage").hidden = true;
  document.querySelector("#payment-stage").hidden = true;
  document.querySelector("#success-stage").hidden = true;
  document.querySelector("#dialog-title").textContent = event.name;
  document.querySelector("#dialog-category").textContent = event.category;
  document.querySelector("#dialog-description").textContent =
    event.description || "A great night out is waiting. Pick your tickets and make it yours.";
  document.querySelector("#dialog-date").textContent = formatEventDate(event.startsAt);
  document.querySelector("#dialog-venue").textContent = event.venue;

  const artwork = document.querySelector("#dialog-art");
  artwork.className = `dialog-event-art ${getPalette(events.indexOf(event))}`;
  const image = document.createElement("img");
  image.className = "event-photo";
  image.src = eventPhoto(event);
  image.alt = "";
  image.decoding = "async";
  artwork.replaceChildren(image);
  const options = event.ticketTiers.map((tier) => {
    const option = new Option(
      `${tier.id} · ${formatMoney(tier.priceCents, event.currency)} · ${tier.available} left`,
      tier.id,
    );
    return option;
  });
  tierSelect.replaceChildren(...options);
  ticketQuantity.value = "1";
  document.querySelector("#waitlist-quantity").value = "1";
  setMessage(bookingMessage, "");
  setMessage(document.querySelector("#waitlist-message"), "");
  setMessage(paymentMessage, "");
  updateSelectedTier();
  eventDialog.showModal();
  document.querySelector("#dialog-title").focus?.();
}

function addReferenceToSaved(reference) {
  const references = getStoredReferences();
  if (!references.includes(reference)) {
    saveReference(reference);
  }
}

function startCountdown(expiresAt = Date.now() + holdDurationSeconds * 1000) {
  clearInterval(countdownInterval);
  const expiration = Number(expiresAt);
  secondsRemaining = Math.max(0, Math.ceil((expiration - Date.now()) / 1000));
  updateCountdown();
  countdownInterval = setInterval(async () => {
    secondsRemaining = Math.max(0, Math.ceil((expiration - Date.now()) / 1000));
    updateCountdown();
    if (secondsRemaining <= 0) {
      clearInterval(countdownInterval);
      await expireBookingHold();
    }
  }, 1000);
}

function updateCountdown() {
  const minutes = Math.floor(secondsRemaining / 60);
  const seconds = secondsRemaining % 60;
  document.querySelector("#countdown").textContent =
    `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

async function expireBookingHold() {
  if (!currentBooking) {
    return;
  }
  const expiredReference = currentBooking.reference;
  try {
    await apiRequest(`/api/bookings/${encodeURIComponent(expiredReference)}`, {
      method: "DELETE",
    });
    currentBooking = undefined;
    document.querySelector("#payment-stage").hidden = true;
    document.querySelector("#reserve-stage").hidden = false;
    setMessage(bookingMessage, "Your checkout timer ended, so we released the tickets. You can try again.");
    showToast("Checkout expired — tickets have been released.");
    await loadEvents();
  } catch (error) {
    if (error instanceof ApiError && error.code === "BOOKING_EXPIRED") {
      currentBooking = undefined;
      document.querySelector("#payment-stage").hidden = true;
      document.querySelector("#reserve-stage").hidden = false;
      setMessage(bookingMessage, "Your checkout hold expired, so the tickets have been released.");
      await loadEvents();
      await loadSavedBookings();
      return;
    }
    setMessage(paymentMessage, errorMessage(error));
  }
}

async function releaseCurrentBooking({ closeDialog = false } = {}) {
  clearInterval(countdownInterval);
  if (currentBooking && currentBooking.paymentStatus !== "paid") {
    try {
      await apiRequest(`/api/bookings/${encodeURIComponent(currentBooking.reference)}`, {
        method: "DELETE",
      });
      currentBooking = undefined;
      await loadEvents();
    } catch (error) {
      if (error instanceof ApiError && error.code === "BOOKING_EXPIRED") {
        currentBooking = undefined;
        await loadEvents();
        await loadSavedBookings();
      } else {
        showToast(`Could not release the reserved tickets: ${errorMessage(error)}`);
        return;
      }
    }
  }
  if (currentUser?.role === "attendee") {
    await loadSavedBookings();
  }
  if (closeDialog && eventDialog.open) {
    eventDialog.close();
  }
}

function showPaymentStage(booking) {
  currentBooking = booking;
  document.querySelector("#reserve-stage").hidden = true;
  document.querySelector("#payment-stage").hidden = false;
  document.querySelector("#payment-total").textContent = formatMoney(
    selectedEvent.ticketTiers.find((tier) => tier.id === booking.tierId).priceCents *
      booking.quantity,
    selectedEvent.currency,
  );
  setMessage(paymentMessage, "");
  startCountdown(booking.holdExpiresAt);
  document.querySelector("#pay-button").focus();
}

function createBookingCard(booking, event, { canCancel = true } = {}) {
  const article = document.createElement("article");
  article.className = "booking-card";
  const top = document.createElement("div");
  top.className = "booking-card-top";
  const title = document.createElement("h3");
  title.textContent = event?.name ?? "Event booking";
  const status = document.createElement("span");
  status.className = `status-pill ${booking.status === "cancelled" ? "cancelled" : ""}`;
  status.textContent = booking.expiredAt
    ? "expired"
    : booking.checkedIn
      ? "checked in"
      : booking.status === "confirmed"
        ? booking.paymentStatus
        : booking.status;
  top.append(title, status);
  const dateVenue = document.createElement("p");
  dateVenue.textContent = event
    ? `${formatEventDate(event.startsAt)} · ${event.venue}`
    : `Event ${booking.eventId}`;
  const reference = document.createElement("p");
  reference.className = "booking-reference";
  reference.textContent = booking.reference;
  const ticketImage = booking.ticket?.qrDataUrl
    ? document.createElement("img")
    : undefined;
  if (ticketImage) {
    ticketImage.className = "ticket-qr";
    ticketImage.src = booking.ticket.qrDataUrl;
    ticketImage.alt = `Signed QR ticket for booking ${booking.reference}`;
    ticketImage.width = 180;
    ticketImage.height = 180;
  }
  const bottom = document.createElement("div");
  bottom.className = "booking-card-bottom";
  const detail = document.createElement("p");
  detail.textContent = `${booking.quantity} ${booking.quantity === 1 ? "ticket" : "tickets"} · ${booking.tierId}`;
  bottom.append(detail);

  if (canCancel && booking.status === "confirmed") {
    const cancelButton = document.createElement("button");
    cancelButton.className = "text-button";
    cancelButton.type = "button";
    cancelButton.dataset.cancelReference = booking.reference;
    cancelButton.textContent = "Cancel booking";
    bottom.append(cancelButton);
  }

  article.append(top, dateVenue, reference);
  if (ticketImage) article.append(ticketImage);
  article.append(bottom);
  return article;
}

async function loadSavedBookings() {
  bookingList.replaceChildren();
  document.querySelector("#waitlist-offers").replaceChildren();
  if (currentUser?.role !== "attendee") {
    return;
  }
  const bookings = await apiRequest("/api/me/bookings");
  for (const booking of bookings) {
    try {
      const event = await apiRequest(`/api/events/${encodeURIComponent(booking.eventId)}`);
      bookingList.append(createBookingCard(booking, event));
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
      bookingList.append(createBookingCard(booking));
    }
  }
  await loadWaitlistOffers();
}

async function loadWaitlistOffers() {
  const container = document.querySelector("#waitlist-offers");
  container.replaceChildren();
  if (currentUser?.role !== "attendee") return;
  const offers = await apiRequest("/api/me/waitlist-offers");
  for (const offer of offers) {
    const article = document.createElement("article");
    article.className = "booking-card";
    const title = document.createElement("h3");
    title.textContent = offer.eventName;
    const details = document.createElement("p");
    const expiry = new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(offer.offerExpiresAt));
    details.textContent =
      `${offer.quantity} ${offer.quantity === 1 ? "ticket" : "tickets"} · ${offer.tierId} · offer expires ${expiry}`;
    const accept = document.createElement("button");
    accept.className = "button button-dark";
    accept.type = "button";
    accept.dataset.acceptOffer = offer.id;
    accept.textContent = "Accept offer and check out";
    article.append(title, details, accept);
    container.append(article);
  }
}

function renderAccount() {
  const signedIn = Boolean(currentUser);
  document.querySelector("#account-button").textContent = signedIn
    ? `${currentUser.name} · Sign out`
    : "Sign in";
  document.querySelector("#my-tickets").hidden =
    signedIn && currentUser.role !== "attendee";
  document.querySelector("#lookup-form").hidden = currentUser?.role !== "attendee";
  document.querySelector("#waitlist-offer-panel").hidden =
    currentUser?.role !== "attendee";
  document.querySelector("#tickets-account-hint").textContent =
    currentUser?.role === "attendee"
      ? "Your private bookings, available wherever you sign in."
      : "Sign in as an attendee to see your private bookings.";
  document.querySelector("#organizer-dashboard").hidden =
    currentUser?.role !== "organizer";
  document.querySelector("#staff-dashboard").hidden =
    currentUser?.role !== "staff";
  document.querySelector("#attendee-name").value = currentUser?.name ?? "";
  document.querySelector("#waitlist-name").value = currentUser?.name ?? "";
  document.querySelector("#staff-form").hidden = currentUser?.role !== "organizer";
}

async function loadOrganizerEvents() {
  const container = document.querySelector("#organizer-events");
  const select = document.querySelector("#staff-form select[name=eventId]");
  container.replaceChildren();
  if (currentUser?.role !== "organizer") return;
  const organizerEvents = await apiRequest("/api/organizer/events");
  const organizerBookings = await apiRequest("/api/organizer/bookings");
  select.replaceChildren(...organizerEvents.map((event) => new Option(
    `${event.name}${event.published ? " · published" : " · draft"}`,
    event.id,
  )));
  for (const event of organizerEvents) {
    const article = document.createElement("article");
    article.className = "booking-card";
    const title = document.createElement("h3");
    title.textContent = event.name;
    const details = document.createElement("p");
    details.textContent = `${event.id} · ${event.published ? "Published" : "Draft"} · ${event.ticketTiers.reduce((sum, tier) => sum + tier.capacity, 0)} tickets`;
    article.append(title, details);
    const edit = document.createElement("button");
    edit.className = "button button-outline";
    edit.type = "button";
    edit.textContent = "Edit event";
    edit.addEventListener("click", () => populateEventForm(event));
    article.append(edit);
    if (!event.published) {
      const publish = document.createElement("button");
      publish.className = "button button-outline";
      publish.type = "button";
      publish.textContent = "Publish event";
      publish.addEventListener("click", async () => {
        try {
          await apiRequest(`/api/events/${encodeURIComponent(event.id)}/publish`, {
            method: "POST",
            body: {},
          });
          await loadOrganizerEvents();
          await loadEvents();
        } catch (error) {
          setMessage(document.querySelector("#organizer-message"), errorMessage(error));
        }
      });
      article.append(publish);
    }
    container.append(article);
  }
  const bookingsContainer = document.querySelector("#organizer-bookings");
  bookingsContainer.replaceChildren(
    ...organizerBookings.map((booking) =>
      createBookingCard(
        booking,
        { name: booking.eventName, startsAt: booking.startsAt, venue: booking.venue },
        { canCancel: false },
      ),
    ),
  );
}

const eventForm = document.querySelector("#create-event-form");
const eventTierList = document.querySelector("#event-ticket-tiers");

function addEventTier(tier = {}) {
  const row = document.createElement("fieldset");
  row.className = "ticket-tier-row";
  const heading = document.createElement("legend");
  heading.textContent = "Ticket tier";
  const fields = document.createElement("div");
  fields.className = "form-row";

  const definitions = [
    { name: "tierId", label: "Tier name / ID", value: tier.id ?? "", required: true },
    { name: "capacity", label: "Capacity", value: tier.capacity ?? "", type: "number", min: 0, step: 1, required: true },
    { name: "price", label: "Price", value: tier.priceCents === undefined ? "" : tier.priceCents / 100, type: "number", min: 0, step: "0.01", required: true },
  ];
  for (const definition of definitions) {
    const label = document.createElement("label");
    label.textContent = definition.label;
    if (definition.name === "price") label.dataset.tierPrice = "true";
    const input = document.createElement("input");
    input.name = definition.name;
    input.value = String(definition.value);
    input.required = definition.required;
    if (definition.type) input.type = definition.type;
    if (definition.min !== undefined) input.min = String(definition.min);
    if (definition.step !== undefined) input.step = String(definition.step);
    label.append(input);
    fields.append(label);
  }

  const remove = document.createElement("button");
  remove.className = "button button-outline";
  remove.type = "button";
  remove.textContent = "Remove tier";
  remove.addEventListener("click", () => row.remove());
  row.append(heading, fields, remove);
  eventTierList.append(row);
  updateTierPriceLabels();
}

function updateTierPriceLabels() {
  const currency = eventForm.elements.currency.value || "currency";
  for (const label of eventTierList.querySelectorAll("[data-tier-price]")) {
    label.firstChild.textContent = `Price (${currency})`;
  }
}

function resetEventForm() {
  editingEventId = undefined;
  eventForm.reset();
  eventForm.elements.currency.value = "NGN";
  eventTierList.replaceChildren();
  addEventTier({ id: "general", priceCents: 0 });
  document.querySelector("#event-form-title").textContent = "Create an event";
  document.querySelector("#event-form-submit").textContent = "Save draft";
  document.querySelector("#event-form-cancel").hidden = true;
}

function populateEventForm(event) {
  editingEventId = event.id;
  eventForm.elements.name.value = event.name;
  eventForm.elements.category.value = event.category;
  eventForm.elements.venue.value = event.venue;
  eventForm.elements.startsAt.value = event.startsAt?.slice(0, 16) ?? "";
  eventForm.elements.currency.value = event.currency;
  eventForm.elements.description.value = event.description;
  eventTierList.replaceChildren();
  for (const tier of event.ticketTiers) addEventTier(tier);
  document.querySelector("#event-form-title").textContent = `Edit ${event.name}`;
  document.querySelector("#event-form-submit").textContent = "Save event changes";
  document.querySelector("#event-form-cancel").hidden = false;
  document.querySelector("#organizer-message").textContent = "";
  updateTierPriceLabels();
  eventForm.scrollIntoView({ behavior: "smooth", block: "start" });
}

eventForm.elements.currency.addEventListener("input", updateTierPriceLabels);
document.querySelector("#add-ticket-tier").addEventListener("click", () => {
  addEventTier();
});

document.querySelector("#event-form-cancel").addEventListener("click", resetEventForm);

async function refreshAccount() {
  const session = getSession();
  if (!session?.token) {
    currentUser = undefined;
  } else {
    try {
      const result = await apiRequest("/api/auth/me");
      currentUser = result.user;
      saveSession({ ...session, user: result.user });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSession();
        currentUser = undefined;
      } else {
        throw error;
      }
    }
  }
  renderAccount();
  if (currentUser?.role === "attendee") {
    await loadSavedBookings();
  }
  if (currentUser?.role === "organizer") {
    await loadOrganizerEvents();
  }
}

async function lookupBooking(reference) {
  const booking = await apiRequest(`/api/bookings/${encodeURIComponent(reference.trim())}`);
  addReferenceToSaved(booking.reference);
  const event = await apiRequest(`/api/events/${encodeURIComponent(booking.eventId)}`);
  const existing = [...bookingList.querySelectorAll(".booking-reference")].some(
    (node) => node.textContent === booking.reference,
  );
  if (!existing) {
    bookingList.prepend(createBookingCard(booking, event));
  }
}

eventFilters.addEventListener("submit", (event) => {
  event.preventDefault();
  loadEvents();
});

categoryFilter.addEventListener("change", renderEvents);
categoryChips.addEventListener("click", (event) => {
  const chip = event.target.closest(".category-chip");
  if (!chip) return;
  categoryFilter.value = chip.dataset.category;
  renderEvents();
});
sortFilter.addEventListener("change", renderEvents);
document.querySelector("#clear-filters").addEventListener("click", () => {
  searchInput.value = "";
  categoryFilter.value = "";
  sortFilter.value = "date";
  loadEvents();
});

eventGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-event-id]");
  if (!button) {
    return;
  }
  const selected = events.find((item) => item.id === button.dataset.eventId);
  if (selected) {
    showEventDialog(selected);
  }
});

document.querySelector("#close-dialog").addEventListener("click", () => {
  releaseCurrentBooking({ closeDialog: true });
});

eventDialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  releaseCurrentBooking({ closeDialog: true });
});

tierSelect.addEventListener("change", updateSelectedTier);
ticketQuantity.addEventListener("input", updateSelectedTier);

reserveForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!selectedEvent) {
    return;
  }
  const reserveButton = document.querySelector("#reserve-button");
  reserveButton.disabled = true;
  setMessage(bookingMessage, "");
  try {
    const booking = await apiRequest(
      `/api/events/${encodeURIComponent(selectedEvent.id)}/bookings`,
      {
        method: "POST",
        body: {
          tierId: tierSelect.value,
          attendeeName: attendeeName.value,
          quantity: Number(ticketQuantity.value),
        },
      },
    );
    showPaymentStage(booking);
    await loadEvents();
  } catch (error) {
    setMessage(bookingMessage, errorMessage(error));
    await loadEvents();
  } finally {
    updateSelectedTier();
  }
});

waitlistForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = waitlistForm.querySelector("button");
  button.disabled = true;
  try {
    const entry = await apiRequest(
      `/api/events/${encodeURIComponent(selectedEvent.id)}/waitlist`,
      {
        method: "POST",
        body: {
          tierId: tierSelect.value,
          attendeeName: document.querySelector("#waitlist-name").value,
          quantity: Number(document.querySelector("#waitlist-quantity").value),
        },
      },
    );
    setMessage(
      document.querySelector("#waitlist-message"),
      `You’re on the waitlist at position ${entry.position}. Your place in the event queue is saved.`,
      { success: true },
    );
    showToast(`Waitlist joined · position ${entry.position}`);
  } catch (error) {
    setMessage(document.querySelector("#waitlist-message"), errorMessage(error));
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#pay-button").addEventListener("click", async (event) => {
  if (!currentBooking) {
    return;
  }
  const button = event.currentTarget;
  button.disabled = true;
  clearInterval(countdownInterval);
  try {
    const result = await apiRequest(
      `/api/bookings/${encodeURIComponent(currentBooking.reference)}/pay`,
      { method: "POST", body: {} },
    );
    currentBooking = result.booking;
    saveReference(currentBooking.reference);
    document.querySelector("#payment-stage").hidden = true;
    document.querySelector("#success-stage").hidden = false;
    document.querySelector("#success-reference").textContent =
      `Your booking reference is ${currentBooking.reference}. Your ticket is saved in “My tickets” on this device.`;
    await loadSavedBookings();
    await loadEvents();
  } catch (error) {
    setMessage(paymentMessage, errorMessage(error));
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#release-button").addEventListener("click", () => {
  releaseCurrentBooking({ closeDialog: true });
});

document.querySelector("#done-button").addEventListener("click", () => {
  clearInterval(countdownInterval);
  currentBooking = undefined;
  eventDialog.close();
  document.querySelector("#my-tickets").scrollIntoView({ behavior: "smooth" });
});

document.querySelector("#lookup-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  setMessage(lookupMessage, "");
  try {
    await lookupBooking(document.querySelector("#booking-reference").value);
    document.querySelector("#booking-reference").value = "";
    setMessage(lookupMessage, "Booking found and saved to this device.", { success: true });
  } catch (error) {
    setMessage(lookupMessage, errorMessage(error));
  }
});

bookingList.addEventListener("click", async (event) => {
  const button = event.target.closest("[data-cancel-reference]");
  if (!button || !window.confirm(
    "Cancel this booking? Refunds are simulated: 100% at least 7 days before the event, 50% from 1 to 7 days, and no refund within 24 hours.",
  )) {
    return;
  }
  button.disabled = true;
  try {
    const result = await apiRequest(
      `/api/bookings/${encodeURIComponent(button.dataset.cancelReference)}`,
      { method: "DELETE" },
    );
    const message = result.refund
      ? `Booking cancelled. Simulated refund: ${formatMoney(
          result.refund.amountCents,
          events.find((item) => item.id === result.booking.eventId)?.currency ?? "USD",
        )} (${result.refund.percentage}%).`
      : "Booking cancelled. Your tickets were released.";
    setMessage(lookupMessage, message, { success: true });
    showToast(result.refund
      ? `Cancelled · ${formatMoney(
          result.refund.amountCents,
          events.find((item) => item.id === result.booking.eventId)?.currency ?? "USD",
        )} simulated refund`
      : "Cancelled · tickets released");
    await loadSavedBookings();
    await loadEvents();
  } catch (error) {
    setMessage(lookupMessage, errorMessage(error));
  }
});

document.querySelector("#waitlist-offers").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-accept-offer]");
  if (!button) return;
  button.disabled = true;
  try {
    const result = await apiRequest(
      `/api/waitlist/${encodeURIComponent(button.dataset.acceptOffer)}/accept`,
      { method: "POST", body: {} },
    );
    selectedEvent =
      events.find((item) => item.id === result.booking.eventId) ??
      await apiRequest(`/api/events/${encodeURIComponent(result.booking.eventId)}`);
    eventDialog.showModal();
    showPaymentStage(result.booking);
    await loadSavedBookings();
    await loadEvents();
  } catch (error) {
    showToast(errorMessage(error));
    await loadWaitlistOffers();
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#account-button").addEventListener("click", async () => {
  if (currentUser) {
    try {
      await apiRequest("/api/auth/logout", { method: "POST", body: {} });
    } catch (error) {
      showToast(`Could not confirm sign-out with the server: ${errorMessage(error)}`);
    } finally {
      clearSession();
      currentUser = undefined;
      renderAccount();
      bookingList.replaceChildren();
    }
    return;
  }
  document.querySelector("#account-dialog").showModal();
});

themeToggle.addEventListener("click", () => {
  const nextTheme = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
  applyTheme(nextTheme, true);
});

document.querySelector("#close-account-dialog").addEventListener("click", () => {
  document.querySelector("#account-dialog").close();
});

function setAuthMode(mode) {
  authMode = mode;
  const isSignup = mode === "signup";
  const isOrganizer = mode === "organizer";
  const nameLabel = document.querySelector("#auth-name-label");
  const nameInput = nameLabel.querySelector("input");
  nameLabel.hidden = !isSignup;
  nameInput.required = isSignup;
  document.querySelector("#auth-submit").textContent = isSignup
    ? "Create attendee account"
    : isOrganizer
      ? "Sign in as organizer"
      : "Sign in";
  document.querySelector("#auth-context").textContent = isSignup
    ? "Create an attendee account to book and manage your tickets."
    : isOrganizer
      ? "Use the organizer account credentials provided for this site."
      : "Sign in to your attendee or assigned staff account.";
  document.querySelector("#auth-form [name=password]").autocomplete =
    isSignup ? "new-password" : "current-password";
  setMessage(document.querySelector("#auth-message"), "");
}

document.querySelectorAll("[data-auth-mode]").forEach((button) => {
  button.addEventListener("click", () => {
    setAuthMode(button.dataset.authMode);
  });
});

document.querySelector("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const payload = {
    email: data.get("email"),
    password: data.get("password"),
  };
  if (authMode === "signup") payload.name = data.get("name");
  const button = document.querySelector("#auth-submit");
  button.disabled = true;
  try {
    const session = await apiRequest(`/api/auth/${authMode === "signup" ? "signup" : "login"}`, {
      method: "POST",
      body: payload,
    });
    if (authMode === "organizer" && session.user.role !== "organizer") {
      setMessage(
        document.querySelector("#auth-message"),
        "That account is not an organizer account. Choose the attendee / staff sign-in option instead.",
      );
      return;
    }
    saveSession(session);
    currentUser = session.user;
    document.querySelector("#account-dialog").close();
    await refreshAccount();
    showToast(`Signed in as ${currentUser.name}.`);
  } catch (error) {
    setMessage(document.querySelector("#auth-message"), errorMessage(error));
  } finally {
    button.disabled = false;
  }
});

eventForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(eventForm);
  const ticketTiers = [...eventTierList.querySelectorAll(".ticket-tier-row")].map((row) => {
    const values = Object.fromEntries(
      [...row.querySelectorAll("input")].map((input) => [input.name, input.value]),
    );
    const price = Number(values.price);
    return {
      id: values.tierId.trim(),
      capacity: Number(values.capacity),
      priceCents: Math.round(price * 100),
      price,
    };
  });
  if (
    ticketTiers.length === 0 ||
    ticketTiers.some((tier) =>
      !tier.id ||
      !Number.isSafeInteger(tier.capacity) ||
      !Number.isFinite(tier.price) ||
      tier.price < 0 ||
      !Number.isSafeInteger(tier.priceCents)
    )
  ) {
    setMessage(document.querySelector("#organizer-message"), "Add at least one valid ticket tier with a whole-number capacity and a valid price.");
    return;
  }
  try {
    const startsAt = data.get("startsAt");
    const saved = await apiRequest(
      editingEventId
        ? `/api/events/${encodeURIComponent(editingEventId)}`
        : "/api/events",
      {
        method: editingEventId ? "PATCH" : "POST",
        body: {
          name: data.get("name"),
          category: data.get("category"),
          venue: data.get("venue"),
          description: data.get("description"),
          currency: data.get("currency"),
          ...(startsAt ? { startsAt: new Date(startsAt).toISOString() } : {}),
          ticketTiers: ticketTiers.map(({ id, capacity, priceCents }) => ({
            id,
            capacity,
            priceCents,
          })),
        },
      },
    );
    setMessage(
      document.querySelector("#organizer-message"),
      editingEventId ? `Event updated: ${saved.name}.` : `Draft saved: ${saved.name}. Publish it when it is ready.`,
      { success: true },
    );
    resetEventForm();
    await loadOrganizerEvents();
    await loadEvents();
  } catch (error) {
    setMessage(document.querySelector("#organizer-message"), errorMessage(error));
  }
});

resetEventForm();

document.querySelector("#staff-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const eventId = data.get("eventId");
  try {
    const result = await apiRequest(`/api/events/${encodeURIComponent(eventId)}/staff`, {
      method: "POST",
      body: {
        name: data.get("name"),
        email: data.get("email"),
        password: data.get("password"),
      },
    });
    setMessage(
      document.querySelector("#staff-message"),
      `Staff account ${result.user.email} created and assigned to this event.`,
      { success: true },
    );
    form.reset();
    await loadOrganizerEvents();
  } catch (error) {
    setMessage(document.querySelector("#staff-message"), errorMessage(error));
  }
});

const checkInForm = document.querySelector("#check-in-form");
checkInForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const data = new FormData(event.currentTarget);
  try {
    const result = await apiRequest(
      "/api/staff/check-in",
      { method: "POST", body: { token: data.get("token").trim() } },
    );
    setMessage(
      document.querySelector("#check-in-message"),
      `${result.booking.reference} checked in successfully.`,
      { success: true },
    );
    checkInForm.elements.token.value = "";
  } catch (error) {
    setMessage(document.querySelector("#check-in-message"), errorMessage(error));
  }
});

document.querySelector("#start-scanner").addEventListener("click", async (event) => {
  const video = document.querySelector("#ticket-camera");
  const message = document.querySelector("#check-in-message");
  if (!("BarcodeDetector" in window) || !navigator.mediaDevices?.getUserMedia) {
    setMessage(message, "QR camera scanning is unavailable in this browser. Paste the signed ticket code instead.");
    return;
  }
  const button = event.currentTarget;
  button.disabled = true;
  let stream;
  try {
    const detector = new BarcodeDetector({ formats: ["qr_code"] });
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: "environment" },
    });
    video.srcObject = stream;
    video.hidden = false;
    await video.play();
    setMessage(message, "Camera ready. Hold the ticket QR code in view.");
    while (!video.hidden && video.srcObject === stream) {
      const codes = await detector.detect(video);
      if (codes[0]?.rawValue) {
        checkInForm.elements.token.value = codes[0].rawValue;
        video.hidden = true;
        stream.getTracks().forEach((track) => track.stop());
        video.srcObject = null;
        checkInForm.requestSubmit();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  } catch (error) {
    setMessage(message, `Could not start QR scanning: ${error.message}`);
  } finally {
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
    video.hidden = true;
    button.disabled = false;
  }
});

try {
  const savedTheme = localStorage.getItem("gather.theme");
  applyTheme(savedTheme === "light" ? "light" : "dark");
} catch {
  applyTheme("dark");
}

loadEvents();
refreshAccount().catch((error) => showToast(errorMessage(error)));
