// The page object: one instance per page load, shared by the page's own forms and by the
// assistant's actions (site-actions.js), so both follow exactly the same rules.
import { CARRIERS, SNAPSHOT } from "../data/carriers.js";
import { quoteCarrier, validateQuoteInput, DESTINATIONS, TIMINGS, ROUTES, ROUTE_TIMINGS } from "./pricing.js";
import { DESTINATION_LABELS, TIMING_LABELS, ROUTE_LABELS, describeSource, presentLine, quoteParcel, codFees, carrierOverview } from "./quote-service.js";
import { Ledger } from "./ledger.js";
import { rsd, humanDate, belgradeToday } from "./format.js";

export { DESTINATION_LABELS };

/** Readable names of the statuses a quote line can have. */
/** The partner site with the carriers' general terms; the page links to it as #rules-site-link. */
export const RULES_SITE = Object.freeze({ name: "Pouzece Rules", link: "https://pouzece-rules.github.io/" });

const STATUS_LABELS = Object.freeze({
  priced: "Priced",
  not_allowed: "Not possible",
  no_public_data: "No published data",
  not_on_route: "Not on your route",
});

/** What a condition of a delivery promise is about, for the quoted wording. */
const CONDITION_LABELS = Object.freeze({
  hours: "Delivery hours",
  zone: "Area",
  areas: "Area",
  cod: "Cash on delivery with this delivery time",
  caveat: "The carrier adds",
});

const PRICE_LABELS = Object.freeze({
  shipping: "Shipping by weight",
  delivery_time_price: "Price for this delivery time",
  delivery_time_fee: "Charge for this delivery time",
  cod_limit: "Cash-on-delivery limit",
  cod_fee: "Cash-on-delivery fee",
  payout_fee: "Payout to your account",
});

/**
 * Create an element with a class and text, without parsing HTML.
 *
 * :param tag: Tag name.
 * :param className: Class names, or "".
 * :param text: Text content, or undefined.
 * :return: The element.
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Create a table cell that carries its column name, so a narrow screen can show each row
 * as a card with the name next to the value.
 *
 * :param tag: Tag name, "td".
 * :param className: Class names, or "".
 * :param text: Text content, or undefined.
 * :param label: The column name.
 * :return: The cell.
 */
function cell(tag, className, text, label) {
  const node = el(tag, className, text);
  node.dataset.label = label;
  return node;
}

/**
 * Remove every child of an element.
 *
 * :param node: The element to empty.
 */
function clear(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * The desk: quotes, the cash-on-delivery ledger and the sources, rendered into index.html.
 */
export class DeskPage {
  /**
   * :param options: {storage, clock} where clock() returns the current Date.
   */
  constructor(options = {}) {
    this.clock = options.clock || (() => new Date());
    this.ledger = new Ledger(options.storage === undefined ? DeskPage.browserStorage() : options.storage);
    this.lastQuote = null;
  }

  /**
   * The browser's localStorage, or null where it is blocked or missing.
   *
   * :return: A storage object or null.
   */
  static browserStorage() {
    try {
      return typeof localStorage === "undefined" ? null : localStorage;
    } catch {
      return null;
    }
  }

  /** Ids of the carriers, for action schemas. */
  carrierIds() {
    return CARRIERS.map((carrier) => carrier.id);
  }

  /** The destinations, for action schemas. */
  destinations() {
    return [...DESTINATIONS];
  }

  /**
   * Describe one source.
   *
   * :param id: A source id.
   * :return: The source, or null.
   */
  source(id) {
    return describeSource(id);
  }

  /**
   * Turn a quote line into plain JSON.
   *
   * :param line: A line from pricing.quoteCarrier().
   * :param codPara: The cash-on-delivery amount in para.
   * :return: A plain object.
   */
  presentLine(line, codPara) {
    return presentLine(line, codPara);
  }

  /**
   * Price a parcel with every carrier. Changes nothing on the page.
   *
   * :param input: {weightKg, codRsd, destination, timing?, route?, lengthCm?, widthCm?, heightCm?}.
   * :return: {ok: true, request, results, cheapest} or {ok: false, reason, field}.
   */
  quote(input) {
    return quoteParcel(input);
  }

  /**
   * The cash-on-delivery and payout fees of every carrier on one amount. Changes nothing on the page.
   *
   * :param input: {codRsd}.
   * :return: {ok: true, codRsd, results} or {ok: false, reason, field}.
   */
  codFees(input) {
    return codFees(input);
  }

  /**
   * Price the parcel and show the comparison on the page, filling the form with the same values.
   *
   * :param input: As quote().
   * :return: The same result as quote().
   */
  showQuote(input) {
    const result = this.quote(input);
    if (!result.ok) {
      // A refused call changes nothing, so a message about the visitor's own input stays.
      return result;
    }
    this.clearFormError();
    this.lastQuote = result;
    this.fillForm(result.request);
    this.renderQuote();
    return result;
  }

  /**
   * The read-only check behind recording a parcel: the same price the visitor saw, and a valid reference.
   *
   * :param args: {carrierId, destination, timing?, route?, weightKg, codRsd, lengthCm?, widthCm?, heightCm?, reference, expectedTotalPara}.
   * :return: {ok: true, line, reference, request} or {ok: false, reason, field}.
   */
  checkRecord(args) {
    const carrier = CARRIERS.find((item) => item.id === args.carrierId);
    if (!carrier) {
      return { ok: false, field: "carrierId", reason: `Unknown carrier ${args.carrierId}.` };
    }
    const checked = validateQuoteInput(args);
    if (!checked.ok) {
      return checked;
    }
    const line = quoteCarrier(carrier, checked.value);
    if (line.status !== "priced") {
      return { ok: false, field: "carrierId", reason: `${carrier.name} cannot take this parcel: ${line.reason}` };
    }
    if (line.totalPara !== args.expectedTotalPara) {
      return { ok: false, field: "expectedTotalPara", reason: `The price is now ${rsd(line.totalPara)}, not ${rsd(args.expectedTotalPara)}. Quote it again and show the new total.` };
    }
    const reference = this.ledger.checkAppend(args.reference);
    if (!reference.ok) {
      return reference;
    }
    return { ok: true, line, reference: reference.reference, request: checked.value };
  }

  /**
   * Record a parcel in the cash-on-delivery ledger. Entries cannot be deleted afterwards.
   *
   * :param args: As checkRecord().
   * :return: {ok: true, entry, summary} or {ok: false, reason, field}.
   */
  recordShipment(args) {
    const check = this.checkRecord(args);
    if (!check.ok) {
      return check;
    }
    const entry = this.ledger.append({
      reference: check.reference,
      carrierId: check.line.carrierId,
      carrierName: check.line.carrierName,
      destination: check.request.destination,
      timing: check.request.timing,
      chargeableKg: check.line.chargeableKg,
      codPara: Math.round(check.request.codRsd * 100),
      shippingPara: check.line.shippingPara,
      codFeePara: check.line.codFeePara,
      payoutFeePara: check.line.payoutFeePara,
      totalPara: check.line.totalPara,
    }, this.clock());
    if (entry.ok === false) {
      return entry;
    }
    this.clearLedgerError();
    this.renderLedger();
    return { ok: true, entry: this.presentEntry(entry), summary: this.ledgerSummary() };
  }

  /**
   * Format para as RSD, for the confirmation dialog.
   *
   * :param para: Integer amount in para.
   * :return: The amount as text.
   */
  formatRsd(para) {
    return rsd(para);
  }

  /**
   * The read-only check behind closing a ledger entry.
   *
   * :param id: Entry id such as "PD-0001".
   * :param status: "paid_out" or "returned".
   * :return: {ok: true, entry} or {ok: false, reason, field}.
   */
  checkClose(id, status) {
    const entry = this.ledger.entries.find((item) => item.id === id);
    if (!entry) {
      return { ok: false, field: "id", reason: `There is no ledger entry ${id}.` };
    }
    if (status !== "paid_out" && status !== "returned") {
      return { ok: false, field: "status", reason: "An entry can only be marked paid_out or returned." };
    }
    if (entry.status !== "awaiting") {
      return { ok: false, field: "status", reason: `${id} is already ${entry.status.replace("_", " ")} and cannot change.` };
    }
    return { ok: true, entry: this.presentEntry(entry) };
  }

  /**
   * Mark an awaiting ledger entry as paid out or returned.
   *
   * :param id: Entry id such as "PD-0001".
   * :param status: "paid_out" or "returned".
   * :return: {ok: true, entry, summary} or {ok: false, reason, field}.
   */
  closeEntry(id, status) {
    const check = this.checkClose(id, status);
    if (!check.ok) {
      return check;
    }
    const entry = this.ledger.close(id, status, this.clock());
    if (entry.ok === false) {
      return entry;
    }
    this.clearLedgerError();
    this.renderLedger();
    return { ok: true, entry: this.presentEntry(entry), summary: this.ledgerSummary() };
  }

  /**
   * One ledger entry with readable amounts.
   *
   * :param entry: A ledger entry.
   * :return: A plain object.
   */
  presentEntry(entry) {
    return {
      id: entry.id,
      reference: entry.reference,
      carrier: entry.carrierName,
      destination: DESTINATION_LABELS[entry.destination],
      // Entries recorded before the desk compared delivery times were all next-day.
      timing: TIMING_LABELS[entry.timing || "next_day"],
      cashOnDelivery: rsd(entry.codPara),
      charges: rsd(entry.totalPara),
      status: entry.status,
      recordedOn: entry.recordedOn,
      closedOn: entry.closedOn,
    };
  }

  /**
   * Ledger totals with readable amounts.
   *
   * :return: A plain object.
   */
  ledgerSummary() {
    const summary = this.ledger.summary();
    return {
      entries: summary.count,
      awaiting: summary.awaitingCount,
      moneyStillWithCarriers: rsd(summary.awaitingCodPara),
      paidOut: rsd(summary.paidOutCodPara),
      returned: summary.returnedCount,
      chargesRecorded: rsd(summary.feesPara),
      awaitingByCarrier: Object.values(summary.byCarrier).filter((item) => item.awaitingCount > 0).map((item) => ({
        carrier: item.carrierName,
        parcels: item.awaitingCount,
        amount: rsd(item.awaitingCodPara),
      })),
    };
  }

  /**
   * Everything the assistant needs to answer about the desk, as plain JSON copies.
   *
   * :return: The state.
   */
  getState() {
    const today = belgradeToday(this.clock());
    return {
      today,
      todayHuman: humanDate(today),
      pricesAsOf: SNAPSHOT.retrieved,
      pricesAsOfHuman: humanDate(SNAPSHOT.retrieved),
      destinations: DESTINATIONS.map((id) => ({ id, label: DESTINATION_LABELS[id] })),
      timings: TIMINGS.map((id) => ({ id, label: TIMING_LABELS[id], needsRoute: ROUTE_TIMINGS.includes(id) })),
      routes: ROUTES.map((id) => ({ id, label: ROUTE_LABELS[id] })),
      carriers: carrierOverview(),
      rulesSite: { ...RULES_SITE },
      shownQuote: this.lastQuote ? { request: this.lastQuote.request, cheapest: this.lastQuote.cheapest } : null,
      ledger: { summary: this.ledgerSummary(), latest: this.ledger.list().slice(0, 20).map((entry) => this.presentEntry(entry)) },
    };
  }

  /**
   * A CSV of the whole ledger, for the seller's bookkeeping.
   *
   * :return: CSV text with a header row.
   */
  ledgerCsv() {
    const header = ["id", "reference", "carrier", "destination", "delivery_time", "cod_rsd", "shipping_rsd", "cod_fee_rsd", "payout_fee_rsd", "total_charges_rsd", "status", "recorded_on", "closed_on"];
    const cell = (value) => {
      const text = value === null || value === undefined ? "" : String(value);
      const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
      return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows = this.ledger.entries.map((entry) => [
      entry.id, entry.reference, entry.carrierName, entry.destination, entry.timing || "next_day",
      (entry.codPara / 100).toFixed(2), (entry.shippingPara / 100).toFixed(2), (entry.codFeePara / 100).toFixed(2),
      (entry.payoutFeePara / 100).toFixed(2), (entry.totalPara / 100).toFixed(2), entry.status, entry.recordedOn, entry.closedOn,
    ]);
    return [header, ...rows].map((row) => row.map(cell).join(",")).join("\n") + "\n";
  }

  // ---- Rendering. The operations above call these; focus moves stay in the handlers. ----

  /** Put the request's values into the quote form. */
  fillForm(request) {
    const set = (id, value) => {
      const input = document.getElementById(id);
      if (input) {
        input.value = value === null || value === undefined ? "" : String(value);
      }
    };
    set("q-weight", request.weightKg);
    set("q-cod", request.codRsd);
    set("q-length", request.dimsCm ? request.dimsCm[0] : "");
    set("q-width", request.dimsCm ? request.dimsCm[1] : "");
    set("q-height", request.dimsCm ? request.dimsCm[2] : "");
    const check = (prefix, ids, value) => {
      for (const id of ids) {
        const radio = document.getElementById(`${prefix}-${id}`);
        if (radio) {
          radio.checked = id === value;
        }
      }
    };
    check("q-timing", TIMINGS, request.timing);
    check("q-route", ROUTES, request.route);
    check("q-dest", DESTINATIONS, request.destination);
    this.syncDeliveryFields();
  }

  /**
   * The value of the checked radio button among those with ids "<prefix>-<id>".
   *
   * :param prefix: The id prefix, such as "q-timing".
   * :param ids: The values, such as TIMINGS.
   * :return: The checked value, or "" when none is checked.
   */
  static checkedValue(prefix, ids) {
    return ids.find((id) => {
      const radio = document.getElementById(`${prefix}-${id}`);
      return Boolean(radio && radio.checked);
    }) || "";
  }

  /**
   * Fit the form to the chosen delivery time: ask from and to only where same-day delivery
   * depends on it, and offer a parcel locker or a post office only for next-day delivery.
   */
  syncDeliveryFields() {
    const timing = DeskPage.checkedValue("q-timing", TIMINGS) || "next_day";
    const routeField = document.getElementById("q-route-field");
    if (routeField) {
      routeField.hidden = !ROUTE_TIMINGS.includes(timing);
    }
    const addressOnly = timing !== "next_day";
    for (const id of DESTINATIONS.filter((item) => item !== "address")) {
      const radio = document.getElementById(`q-dest-${id}`);
      if (radio) {
        radio.disabled = addressOnly;
        if (addressOnly && radio.checked) {
          radio.checked = false;
          const address = document.getElementById("q-dest-address");
          if (address) {
            address.checked = true;
          }
        }
      }
    }
    const hint = document.getElementById("q-dest-hint");
    if (hint) {
      hint.hidden = !addressOnly;
    }
  }

  /** Remove the quote form's last error message. */
  clearFormError() {
    const box = document.getElementById("quote-error");
    if (box) {
      box.textContent = "";
      box.hidden = true;
    }
  }

  /** Remove the ledger's last error message. */
  clearLedgerError() {
    const box = document.getElementById("ledger-error");
    if (box) {
      box.textContent = "";
      box.hidden = true;
    }
  }

  /** Render the latest comparison into #quote-results. */
  renderQuote() {
    const root = document.getElementById("quote-results");
    if (!root || !this.lastQuote) {
      return;
    }
    clear(root);
    const quote = this.lastQuote;
    const head = el("div", "results-head");
    const summary = el("p", "results-summary");
    const route = quote.request.routeLabel;
    const when = route ? `${quote.request.timingLabel}, ${route.charAt(0).toLowerCase()}${route.slice(1)}` : quote.request.timingLabel;
    const parts = [when, `${quote.request.weightKg} kg`, DESTINATION_LABELS[quote.request.destination]];
    parts.push(quote.request.codRsd > 0 ? `${rsd(Math.round(quote.request.codRsd * 100))} cash on delivery` : "prepaid, no cash on delivery");
    summary.textContent = parts.join(" · ");
    head.append(summary);
    root.append(head);
    const list = el("ol", "results-list");
    list.setAttribute("aria-label", `Carriers that deliver ${quote.request.timingLabel.toLowerCase()}, cheapest first`);
    for (const line of quote.results) {
      list.append(this.renderLine(line, quote));
    }
    root.append(list);
    root.append(el("p", "results-disclaimer", `${quote.disclaimer} Prices as of ${humanDate(quote.pricesAsOf)}.`));
  }

  /**
   * Render one carrier row of the comparison.
   *
   * :param line: A presented line.
   * :param quote: The quote it belongs to.
   * :return: The list item.
   */
  renderLine(line, quote) {
    const item = el("li", `result result--${line.status}`);
    item.dataset.carrier = line.carrierId;
    const top = el("div", "result-top");
    const name = el("h3", "result-name", line.carrier);
    top.append(name);
    if (line.status === "priced") {
      if (quote.cheapest && quote.cheapest.carrierId === line.carrierId) {
        top.append(el("span", "tag tag--best", "Lowest total"));
      }
      top.append(el("p", "result-total", line.total));
    } else {
      top.append(el("span", "tag tag--muted", STATUS_LABELS[line.status]));
    }
    item.append(top);
    if (line.status !== "priced") {
      item.append(el("p", "result-reason", line.reason));
      if (line.sources && line.sources.length) {
        item.append(this.renderWording("The carrier's wording", line.sources.map((source) => ({ label: null, quote: source.quote, source }))));
      }
      return item;
    }
    const rows = el("dl", "breakdown");
    const add = (label, value, rule) => {
      const row = el("div", "breakdown-row");
      row.append(el("dt", "", label));
      const dd = el("dd", "");
      dd.append(el("span", "amount", value));
      if (rule) {
        dd.append(el("span", "rule", rule));
      }
      row.append(dd);
      rows.append(row);
    };
    const arrives = el("div", "breakdown-row breakdown-row--arrives");
    arrives.append(el("dt", "", "Arrives"));
    arrives.append(el("dd", "promise", line.delivery.promise || "Delivery time not published"));
    rows.append(arrives);
    add("Shipping", line.shipping, `${line.service}, ${line.chargeableKg} kg${line.weightBasis === "volumetric" ? " volumetric" : ""}`);
    if (quote.request.codRsd > 0) {
      add("Cash-on-delivery fee", line.codFee, line.codFeeRule);
      add("Payout to your account", line.payoutFee, line.payoutFeeRule || "No separate fee published");
      add("You keep if you pay all fees", line.youKeepIfYouPayAllFees, null);
    }
    item.append(rows);
    item.append(this.renderWording("In the carrier's words", this.wordingOf(line)));
    if (line.notes.length) {
      const notes = el("ul", "result-notes");
      for (const note of line.notes) {
        notes.append(el("li", "", note));
      }
      item.append(notes);
    }
    if (line.surchargesNotIncluded && line.surchargesNotIncluded.length) {
      item.append(this.renderSurcharges(line.surchargesNotIncluded));
    }
    const timeSources = line.delivery.quote ? [line.delivery, ...line.delivery.conditions] : [];
    item.append(this.renderLineSources([...line.sources, ...timeSources]));
    const record = el("button", "btn btn--ghost record-open", "Record in ledger");
    record.type = "button";
    record.dataset.carrier = line.carrierId;
    record.dataset.total = String(line.totalPara);
    item.append(record);
    return item;
  }

  /**
   * Fold the surcharges a total leaves out under one line, so the price stays readable.
   *
   * :param surcharges: The line's surchargesNotIncluded.
   * :return: The details element.
   */
  renderSurcharges(surcharges) {
    const box = el("details", "surcharges");
    const count = surcharges.length;
    box.append(el("summary", "", `${count} surcharge${count === 1 ? "" : "s"} not included`));
    const list = el("ul", "surcharges-list");
    for (const surcharge of surcharges) {
      const entry = el("li", "");
      entry.append(el("span", "surcharge-label", surcharge.label), el("span", "surcharge-rule", surcharge.rule));
      list.append(entry);
    }
    box.append(list);
    return box;
  }

  /**
   * Fold a carrier's own wording under one line: each quote as the document prints it, with
   * what it is about and a link to the document.
   *
   * :param title: The line that opens the fold.
   * :param items: [{label, quote, source}] where source has title and url.
   * :return: The details element.
   */
  renderWording(title, items) {
    const box = el("details", "wording");
    box.append(el("summary", "", title));
    const list = el("ul", "surcharges-list");
    items.forEach((item, index) => {
      const entry = el("li", "");
      if (item.label) {
        entry.append(el("span", "surcharge-label", item.label));
      }
      if (item.quote) {
        const quote = el("blockquote", "wording-quote", item.quote);
        quote.lang = "sr";
        entry.append(quote);
      } else if (item.page) {
        entry.append(el("p", "wording-table", `Read from the price table on page ${item.page}`));
      }
      // Lines from one document in a row share one link, under the last of them.
      const next = items[index + 1];
      const url = item.source && item.source.url;
      if (url && !(next && next.source && next.source.url === url)) {
        const link = el("a", "wording-link", item.source.title);
        link.href = url;
        link.rel = "noopener";
        link.target = "_blank";
        entry.append(link);
      }
      list.append(entry);
    });
    box.append(list);
    return box;
  }

  /**
   * What a priced line rests on, in the carrier's words: when it arrives and on what terms, then
   * every number of the breakdown next to the line of the price list it comes from.
   *
   * :param line: A priced line of the quote; a prepaid line has no cash-on-delivery evidence.
   * :return: [{label, quote, page, source}] for renderWording.
   */
  wordingOf(line) {
    const prices = [];
    for (const evidence of line.sources) {
      const name = PRICE_LABELS[evidence.what];
      const label = evidence.amount ? `${name}, ${evidence.amount}` : name;
      prices.push({ label, quote: evidence.quote, page: evidence.page, source: evidence });
    }
    const priced = new Set(prices.map((item) => item.quote).filter(Boolean));
    const terms = [];
    if (line.delivery.quote) {
      terms.push({ label: "Arrives", quote: line.delivery.quote, source: line.delivery });
      for (const condition of line.delivery.conditions) {
        // A term that is also the line a fee is priced from is shown once, with its amount.
        if (!priced.has(condition.quote)) {
          terms.push({ label: CONDITION_LABELS[condition.what] || null, quote: condition.quote, source: condition });
        }
      }
    }
    return [...terms, ...prices];
  }

  /**
   * List the documents a line's numbers come from, one per row, with the date apart.
   *
   * :param sources: The line's sources.
   * :return: The element.
   */
  renderLineSources(sources) {
    const box = el("div", "result-sources");
    box.append(el("p", "result-sources-label", sources.length > 1 ? "Sources" : "Source"));
    const list = el("ul", "result-sources-list");
    const seen = new Set();
    for (const source of sources) {
      if (!source.url || seen.has(source.url)) {
        continue;
      }
      seen.add(source.url);
      const entry = el("li", "");
      const link = el("a", "", source.title);
      link.href = source.url;
      link.rel = "noopener";
      link.target = "_blank";
      link.title = source.title;
      entry.append(link);
      if (source.documentDate) {
        entry.append(el("span", "num", source.documentDate));
      }
      list.append(entry);
    }
    box.append(list);
    return box;
  }

  /** Render the ledger summary and rows. */
  renderLedger() {
    const summary = this.ledgerSummary();
    const set = (id, text) => {
      const node = document.getElementById(id);
      if (node) {
        node.textContent = text;
      }
    };
    set("ledger-awaiting", summary.moneyStillWithCarriers);
    set("ledger-awaiting-count", `${summary.awaiting} parcel${summary.awaiting === 1 ? "" : "s"} awaiting payout`);
    set("ledger-paid", summary.paidOut);
    set("ledger-charges", summary.chargesRecorded);
    const body = document.getElementById("ledger-rows");
    if (!body) {
      return;
    }
    clear(body);
    const entries = this.ledger.list();
    const empty = document.getElementById("ledger-empty");
    if (empty) {
      empty.hidden = entries.length > 0;
    }
    for (const entry of entries) {
      const row = el("tr", `status--${entry.status}`);
      row.append(cell("td", "mono", entry.id, "Entry"), cell("td", "", entry.reference, "Your reference"), cell("td", "", entry.carrierName, "Carrier"), cell("td", "", TIMING_LABELS[entry.timing || "next_day"], "Arrives"));
      row.append(cell("td", "num", rsd(entry.codPara), "Cash on delivery"), cell("td", "num", rsd(entry.totalPara), "Charges"));
      const status = cell("td", "", undefined, "Status");
      // Paid out is where every entry should end, so only the other two get a pill.
      const statusLabel = entry.status === "paid_out" ? "Paid out" : entry.status === "returned" ? "Returned" : "Awaiting";
      status.append(entry.status === "paid_out" ? el("span", "status-plain", statusLabel) : el("span", `pill pill--${entry.status}`, statusLabel));
      row.append(status);
      const actions = el("td", "row-actions");
      if (entry.status === "awaiting") {
        for (const [value, label] of [["paid_out", "Paid out"], ["returned", "Returned"]]) {
          const button = el("button", "btn btn--small", label);
          button.type = "button";
          button.dataset.close = value;
          button.dataset.entry = entry.id;
          button.setAttribute("aria-label", `Mark ${entry.id} as ${label.toLowerCase()}`);
          actions.append(button);
        }
      }
      row.append(actions);
      body.append(row);
    }
  }

  /** Render the sources table. */
  renderSources() {
    const body = document.getElementById("sources-rows");
    if (!body) {
      return;
    }
    clear(body);
    for (const carrier of CARRIERS) {
      const ids = new Set();
      for (const service of carrier.services) {
        ids.add(service.source);
      }
      for (const part of [carrier.cod, carrier.parcel_locker, carrier.vat, carrier.volumetric]) {
        if (part && part.source) {
          ids.add(part.source);
        }
      }
      for (const id of ids) {
        const source = this.source(id);
        if (!source) {
          continue;
        }
        const row = el("tr", "");
        row.append(cell("td", "source-carrier", carrier.name, "Carrier"));
        const titleCell = cell("td", "", undefined, "Document");
        const link = el("a", "", source.title);
        link.href = source.url;
        link.rel = "noopener";
        link.target = "_blank";
        titleCell.append(link);
        row.append(titleCell, cell("td", "", source.publisher, "Published by"), cell("td", "num", source.documentDate || "Not stated", "Document date"));
        body.append(row);
      }
    }
    const asOf = document.getElementById("sources-asof");
    if (asOf) {
      asOf.textContent = humanDate(SNAPSHOT.retrieved);
    }
  }

  /** First render of the whole page. */
  renderAll() {
    this.renderSources();
    this.renderLedger();
  }
}

/** The single page object, as the assistant's actions and site.js expect. */
export class App {
  static page = new DeskPage();
}
