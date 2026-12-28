// Quotes as plain JSON with readable amounts and full source links. No DOM and no storage:
// the page, the assistant actions and the action bridge (other agent sites) all use it.
import { CARRIERS, SOURCES, SNAPSHOT } from "../data/carriers.js";
import { quoteAll, codFeesAll, TIMINGS, TIMING_LABELS, ROUTES, ROUTE_LABELS, ROUTE_TIMINGS } from "./pricing.js";
import { rsd } from "./format.js";

/** Readable names of the destinations. */
export const DESTINATION_LABELS = Object.freeze({
  address: "Buyer's address",
  parcel_locker: "Parcel locker",
  post_office: "Post office pickup",
});

/** What every quote says about where its numbers come from. */
export { TIMING_LABELS, ROUTE_LABELS };

/**
 * The delivery-time and route properties of a parcel, for the input schemas of the page's
 * assistant actions and of the action bridge.
 */
export const DELIVERY_PROPERTIES = Object.freeze({
  timing: { type: "string", enum: [...TIMINGS], description: "Default next_day." },
  route: { type: "string", enum: [...ROUTES], description: `Needed for ${ROUTE_TIMINGS.join(", ")}.` },
});

export const DISCLAIMER = "From the carriers' price lists filed with the regulator (RATEL) and their own websites. Contract prices, promotions and surcharges not listed here may differ.";

/**
 * Describe one source for people and for the model.
 *
 * :param id: A source id from carriers.json.
 * :return: {id, title, publisher, url, documentDate, retrieved} or null.
 */
export function describeSource(id) {
  const source = SOURCES[id];
  if (!source) {
    return null;
  }
  return {
    id,
    title: source.title,
    publisher: source.publisher,
    url: source.url,
    documentDate: source.doc_date,
    retrieved: SNAPSHOT.retrieved,
  };
}

/**
 * Turn a quote line into plain JSON with readable amounts and full source links.
 *
 * :param line: A line from pricing.quoteCarrier().
 * :param codPara: The cash-on-delivery amount in para.
 * :return: A plain object.
 */
export function presentLine(line, codPara) {
  const out = {
    carrierId: line.carrierId,
    carrier: line.carrierName,
    status: line.status,
    reason: line.reason,
    notes: line.notes,
  };
  if (line.status !== "priced") {
    return line.sources.length ? { ...out, sources: line.sources.map(presentEvidence) } : out;
  }
  return {
    ...out,
    service: line.serviceLabel,
    delivery: {
      timing: line.delivery.timing,
      timingLabel: TIMING_LABELS[line.delivery.timing],
      promise: line.delivery.promise,
      quote: line.delivery.quote,
      ...describeSource(line.delivery.source),
      conditions: line.delivery.conditions.map((item) => ({ what: item.what, quote: item.quote, ...describeSource(item.source) })),
    },
    chargeableKg: line.chargeableKg,
    weightBasis: line.weightBasis,
    shipping: rsd(line.shippingPara),
    shippingRule: line.shippingRule,
    codFee: rsd(line.codFeePara),
    codFeeRule: line.codFeeRule || null,
    payoutFee: rsd(line.payoutFeePara),
    payoutFeeRule: line.payoutFeeRule || null,
    total: rsd(line.totalPara),
    totalPara: line.totalPara,
    surchargesNotIncluded: line.surcharges.map((item) => ({ label: item.label, rule: item.rule, quote: item.quote, page: item.page, verifiedVisually: item.verifiedVisually, ...describeSource(item.source) })),
    youKeepIfYouPayAllFees: codPara > 0 ? rsd(codPara - line.totalPara) : null,
    vat: line.vatNote,
    sources: line.sources.map(presentEvidence),
  };
}

/**
 * One number's or promise's evidence as the page and the assistant read it: the quote, the page
 * and the document it is from.
 *
 * :param item: {what, amountPara?, quote, page, verifiedVisually, source} from a priced line.
 * :return: The same with the source document described and the amount, when the item has one,
 *     as the page shows money.
 */
function presentEvidence(item) {
  const amount = Number.isInteger(item.amountPara) ? { amount: rsd(item.amountPara) } : {};
  return { what: item.what, ...amount, quote: item.quote, page: item.page, verifiedVisually: item.verifiedVisually, ...describeSource(item.source) };
}

/**
 * Price a parcel with every carrier.
 *
 * :param input: {weightKg, codRsd, destination, lengthCm?, widthCm?, heightCm?}.
 * :return: {ok: true, request, results, cheapest, pricesAsOf, disclaimer} or {ok: false, reason, field};
 *     cheapest is null unless two carriers or more are priced.
 */
export function quoteParcel(input) {
  const result = quoteAll(CARRIERS, input);
  if (!result.ok) {
    return result;
  }
  const codPara = Math.round(result.request.codRsd * 100);
  const cheapest = result.lines.find((line) => line.carrierId === result.cheapestId);
  return {
    ok: true,
    request: {
      ...result.request,
      destinationLabel: DESTINATION_LABELS[result.request.destination],
      timingLabel: TIMING_LABELS[result.request.timing],
      routeLabel: result.request.route ? ROUTE_LABELS[result.request.route] : null,
    },
    comparedWithin: `Only carriers that deliver ${TIMING_LABELS[result.request.timing].toLowerCase()} are priced and ranked; a different delivery time is a different comparison.`,
    results: result.lines.map((line) => presentLine(line, codPara)),
    cheapest: cheapest ? { carrierId: cheapest.carrierId, carrier: cheapest.carrierName, total: rsd(cheapest.totalPara) } : null,
    pricesAsOf: SNAPSHOT.retrieved,
    disclaimer: DISCLAIMER,
  };
}

/**
 * The cash-on-delivery and payout fees of every carrier on one amount, without a parcel.
 *
 * :param input: {codRsd}.
 * :return: {ok: true, codRsd, results, pricesAsOf, disclaimer} or {ok: false, reason, field}.
 */
export function codFees(input) {
  const result = codFeesAll(CARRIERS, input);
  if (!result.ok) {
    return result;
  }
  return {
    ok: true,
    codRsd: result.codRsd,
    results: result.lines.map((line) => line.status !== "priced"
      ? { carrierId: line.carrierId, carrier: line.carrierName, status: line.status, reason: line.reason }
      : {
        carrierId: line.carrierId,
        carrier: line.carrierName,
        status: line.status,
        codFee: rsd(line.codFeePara),
        codFeeRule: line.codFeeRule,
        payoutFee: rsd(line.payoutFeePara),
        payoutFeeRule: line.payoutFeeRule,
        fees: rsd(line.feesPara),
        notes: line.notes,
        sources: line.sources.map(presentEvidence),
      }),
    pricesAsOf: SNAPSHOT.retrieved,
    disclaimer: DISCLAIMER,
  };
}

/**
 * The carriers and what each publishes, without any visitor data.
 *
 * :return: A list of plain objects.
 */
export function carrierOverview() {
  return CARRIERS.map((carrier) => ({
    id: carrier.id,
    name: carrier.name,
    operator: carrier.operator,
    services: carrier.services.map((service) => `${service.label_en} (${TIMING_LABELS[service.timing].toLowerCase()})`),
    // Only whether the service exists: the fee rule in words sits next to its amount in a quote.
    cashOnDelivery: carrier.cod && carrier.cod.available ? "Available" : "No published service",
    parcelLocker: carrier.parcel_locker && carrier.parcel_locker.exists === true
      ? (carrier.parcel_locker.payment_methods_en || "Available")
      : carrier.parcel_locker && carrier.parcel_locker.exists === false ? "No published service" : "No published data",
    gaps: carrier.gaps_en || [],
    prices: describeSource(carrier.services[0] ? carrier.services[0].source : null),
  }));
}
