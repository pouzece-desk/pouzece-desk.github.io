// Pure pricing rules for cash-on-delivery parcels, computed from published carrier price lists.
// No DOM and no storage here, so the page, the assistant actions and the Node tests share
// exactly the same arithmetic. All money is handled in para (1 RSD = 100 para) as integers.
import { rsd as formatRsd } from "./format.js";

/** Destinations a seller can choose for the parcel. */
export const DESTINATIONS = Object.freeze(["address", "parcel_locker", "post_office"]);

/** Service ids in carriers.json that serve each destination. */
const SERVICE_FOR_DESTINATION = Object.freeze({
  address: "next_day_address",
  parcel_locker: "next_day_parcel_locker",
  post_office: "next_day_post_office",
});

/** Largest cash-on-delivery amount the desk accepts as input, in RSD. */
export const MAX_COD_RSD = 1_000_000;

/** Largest parcel weight the desk accepts as input, in kg. */
export const MAX_WEIGHT_KG = 100;

/** Largest single parcel side the desk accepts as input, in cm. */
export const MAX_SIDE_CM = 300;

/**
 * Convert an RSD amount, possibly with decimals, to integer para.
 *
 * :param rsd: The amount in RSD.
 * :return: The amount in para, rounded to the nearest para.
 */
export function toPara(rsd) {
  return Math.round(Number(rsd) * 100);
}

/**
 * An amount from carriers.json in RSD, written the way the page writes every amount, so a
 * rule in words reads like the amounts next to it: "5,000 RSD".
 *
 * :param rsd: Amount in RSD.
 * :return: The amount as text.
 */
function money(rsd) {
  return formatRsd(toPara(rsd));
}

/**
 * A cash-on-delivery amount in para, or null when it has more than 2 decimals.
 *
 * 19.99 * 100 is 1998.9999999999998 in floating point, so the amount is compared with its rounded
 * para within a tolerance far below one para rather than exactly.
 *
 * :param codRsd: The amount in RSD, a finite number.
 * :return: The amount in para (integer), or null.
 */
export function codParaOf(codRsd) {
  const para = Math.round(codRsd * 100);
  return Math.abs(para - codRsd * 100) > 1e-6 ? null : para;
}

/**
 * Round a weight to grams so that 0.1 + 0.2 style float noise never moves a band.
 *
 * :param kg: Weight in kg.
 * :return: Weight in kg, rounded to 3 decimals.
 */
function roundKg(kg) {
  return Math.round(kg * 1000) / 1000;
}

/**
 * Validate a quote request before any carrier is priced.
 *
 * :param input: {weightKg, codRsd, destination, lengthCm?, widthCm?, heightCm?}.
 * :return: {ok: true, value} with normalised numbers, or {ok: false, reason, field}.
 */
export function validateQuoteInput(input) {
  const weightKg = Number(input.weightKg);
  if (!Number.isFinite(weightKg) || weightKg <= 0 || weightKg > MAX_WEIGHT_KG) {
    return { ok: false, field: "weightKg", reason: `Enter the parcel weight in kg, more than 0 and at most ${MAX_WEIGHT_KG}.` };
  }
  const codRsd = input.codRsd === undefined || input.codRsd === null || input.codRsd === "" ? 0 : Number(input.codRsd);
  if (!Number.isFinite(codRsd) || codRsd < 0 || codRsd > MAX_COD_RSD) {
    return { ok: false, field: "codRsd", reason: `Enter the cash-on-delivery amount in RSD, from 0 to ${MAX_COD_RSD.toLocaleString("en-US")}. Use 0 for a prepaid parcel.` };
  }
  if (codParaOf(codRsd) === null) {
    return { ok: false, field: "codRsd", reason: "The cash-on-delivery amount can have at most 2 decimals (para)." };
  }
  if (!DESTINATIONS.includes(input.destination)) {
    return { ok: false, field: "destination", reason: "Choose where the parcel goes: address, parcel_locker or post_office." };
  }
  const sides = ["lengthCm", "widthCm", "heightCm"];
  const given = sides.filter((side) => input[side] !== undefined && input[side] !== null && input[side] !== "");
  if (given.length !== 0 && given.length !== 3) {
    return { ok: false, field: sides.find((side) => !given.includes(side)), reason: "Give all three sides of the box in cm, or none of them." };
  }
  const dims = {};
  for (const side of given) {
    const value = Number(input[side]);
    if (!Number.isFinite(value) || value <= 0 || value > MAX_SIDE_CM) {
      return { ok: false, field: side, reason: `Each side of the box must be more than 0 and at most ${MAX_SIDE_CM} cm.` };
    }
    dims[side] = value;
  }
  return {
    ok: true,
    value: {
      weightKg: roundKg(weightKg),
      codRsd,
      destination: input.destination,
      dimsCm: given.length === 3 ? [dims.lengthCm, dims.widthCm, dims.heightCm] : null,
    },
  };
}

/**
 * Work out the weight a carrier charges for: the larger of the real and the volumetric weight.
 *
 * :param weightKg: Real weight in kg.
 * :param dimsCm: [length, width, height] in cm, or null when unknown.
 * :param volumetric: The carrier's volumetric rule from carriers.json, or null.
 * :return: {kg, basis: "actual"|"volumetric", volumetricKg|null, note|null}.
 */
export function chargeableWeight(weightKg, dimsCm, volumetric) {
  if (!volumetric || !volumetric.divisor) {
    return { kg: weightKg, basis: "actual", volumetricKg: null, note: null };
  }
  if (!dimsCm) {
    return { kg: weightKg, basis: "actual", volumetricKg: null, note: "Box size not given: priced on real weight; this carrier may charge volumetric weight." };
  }
  const volumetricKg = roundKg((dimsCm[0] * dimsCm[1] * dimsCm[2]) / volumetric.divisor);
  const appliesFrom = volumetric.applies_from_kg;
  if (appliesFrom !== null && appliesFrom !== undefined && Math.max(weightKg, volumetricKg) <= appliesFrom) {
    return { kg: weightKg, basis: "actual", volumetricKg, note: null };
  }
  if (volumetricKg > weightKg) {
    return { kg: volumetricKg, basis: "volumetric", volumetricKg, note: null };
  }
  return { kg: weightKg, basis: "actual", volumetricKg, note: null };
}

/**
 * Find the published price of one service for a chargeable weight.
 *
 * :param service: A service from carriers.json with bands and over_max.
 * :param kg: Chargeable weight in kg.
 * :return: {ok: true, para, band, rule} or {ok: false, reason}.
 */
export function servicePrice(service, kg) {
  const bands = [...service.bands].sort((a, b) => a.max_kg - b.max_kg);
  for (const band of bands) {
    if (kg <= band.max_kg) {
      return { ok: true, para: toPara(band.price_rsd), band, rule: `up to ${band.max_kg} kg` };
    }
  }
  const over = service.over_max;
  const last = bands[bands.length - 1];
  const overLimit = over && (over.to_kg === null || over.to_kg === undefined) ? MAX_WEIGHT_KG : over ? over.to_kg : 0;
  if (over && last && kg > over.from_kg && kg <= overLimit) {
    const extraKg = Math.ceil(roundKg(kg - over.from_kg));
    const base = bands.find((band) => band.max_kg === over.from_kg) || last;
    return {
      ok: true,
      para: toPara(base.price_rsd) + extraKg * toPara(over.per_kg_rsd),
      band: base,
      rule: `${money(base.price_rsd)} up to ${base.max_kg} kg + ${extraKg} kg x ${money(over.per_kg_rsd)}`,
      over,
    };
  }
  const limit = over ? overLimit : last ? last.max_kg : 0;
  return { ok: false, reason: `Above the heaviest published price (${limit} kg) for this service.` };
}

/**
 * Apply one published fee rule to an amount.
 *
 * :param fee: {type: "fixed"|"percent_with_min"|"tiered", ...} from carriers.json.
 * :param codPara: The cash-on-delivery amount in para.
 * :return: {para, rule, tier?} with the fee in para, the rule in words and, for a tiered fee, the tier that applied.
 */
export function feeFor(fee, codPara) {
  if (fee.type === "fixed") {
    return { para: toPara(fee.fixed_rsd), rule: `${money(fee.fixed_rsd)} fixed` };
  }
  if (fee.type === "percent_with_min") {
    const percentPara = Math.round((codPara * fee.percent) / 100);
    const minPara = toPara(fee.min_rsd || 0);
    return percentPara >= minPara
      ? { para: percentPara, rule: `${fee.percent}% of the amount` }
      : { para: minPara, rule: `minimum ${money(fee.min_rsd)} (${fee.percent}% would be less)` };
  }
  if (fee.type === "percent") {
    return { para: Math.round((codPara * fee.percent) / 100), rule: `${fee.percent}% of the amount` };
  }
  if (fee.type === "tiered") {
    for (const tier of fee.tiers) {
      const inTier = tier.up_to_rsd !== undefined ? codPara <= toPara(tier.up_to_rsd) : codPara > toPara(tier.above_rsd);
      if (!inTier) {
        continue;
      }
      if (tier.fixed_rsd !== undefined) {
        return { para: toPara(tier.fixed_rsd), rule: `${money(tier.fixed_rsd)} fixed (amount up to ${money(tier.up_to_rsd)})`, tier };
      }
      const percentPara = Math.round((codPara * tier.percent) / 100);
      const minPara = toPara(tier.min_rsd || 0);
      return percentPara >= minPara
        ? { para: percentPara, rule: `${tier.percent}% of the amount (above ${money(tier.above_rsd)})`, tier }
        : { para: minPara, rule: `minimum ${money(tier.min_rsd)}`, tier };
    }
  }
  throw new Error(`Unknown fee rule: ${JSON.stringify(fee)}`);
}

/**
 * Tell whether a box fits one of the parcel locker's compartments, in any orientation.
 *
 * :param dimsCm: [length, width, height] in cm.
 * :param boxes: List of compartment sizes [a, b, c] in cm.
 * :return: The first compartment that fits, or null.
 */
export function fittingCompartment(dimsCm, boxes) {
  const parcel = [...dimsCm].sort((a, b) => a - b);
  for (const box of boxes) {
    const inner = [...box].sort((a, b) => a - b);
    if (parcel.every((side, index) => side <= inner[index])) {
      return box;
    }
  }
  return null;
}

/**
 * How a number was taken from its document: the verbatim quote, the page, and whether it
 * was read by eye because the document's text layer does not hold it as text.
 *
 * :param item: A band, fee or surcharge from carriers.json.
 * :return: {quote, page, verifiedVisually}.
 */
export function evidence(item) {
  return {
    quote: item && item.quote ? item.quote : null,
    page: item && item.page ? item.page : null,
    verifiedVisually: Boolean(item && item.verified_visually),
  };
}

/**
 * The part of a fee that holds the words behind the amount charged: the tier that applied
 * when the price list quotes each tier on its own line, otherwise the fee itself.
 *
 * :param fee: A fee from carriers.json.
 * :param applied: What feeFor returned for it.
 * :return: The tier or the fee.
 */
export function feeEvidence(fee, applied) {
  return applied.tier && applied.tier.quote ? applied.tier : fee;
}

/**
 * Check whether a carrier can take this parcel to a parcel locker, from its published rules.
 *
 * :param carrier: A carrier from carriers.json.
 * :param request: The validated request.
 * :param kg: Chargeable weight in kg.
 * :return: {ok: true, notes} or {ok: false, status: "not_allowed"|"no_public_data", reason}.
 */
function lockerCheck(carrier, request, kg) {
  const locker = carrier.parcel_locker;
  if (!locker || locker.exists === null || locker.exists === undefined) {
    return { ok: false, status: "no_public_data", reason: "No published parcel locker rules found for this carrier." };
  }
  if (locker.exists === false) {
    return { ok: false, status: "not_allowed", reason: "This carrier publishes no parcel locker service." };
  }
  if (request.codRsd > 0 && locker.cod_allowed === false) {
    return { ok: false, status: "not_allowed", reason: "The carrier's published rules do not allow cash on delivery to a parcel locker." };
  }
  if (request.codRsd > 0 && (locker.cod_allowed === null || locker.cod_allowed === undefined)) {
    return { ok: false, status: "no_public_data", reason: "The carrier does not publish whether cash on delivery works with its parcel lockers." };
  }
  if (locker.max_kg && request.weightKg > locker.max_kg) {
    return { ok: false, status: "not_allowed", reason: `Parcel lockers take at most ${locker.max_kg} kg.` };
  }
  const notes = [];
  if (locker.box_sizes_cm && locker.box_sizes_cm.length) {
    if (!request.dimsCm) {
      notes.push(`Check the box fits a compartment: ${locker.box_sizes_cm.map((box) => box.join(" x ")).join(", ")} cm.`);
    } else if (!fittingCompartment(request.dimsCm, locker.box_sizes_cm)) {
      return { ok: false, status: "not_allowed", reason: `The box does not fit any compartment (${locker.box_sizes_cm.map((box) => box.join(" x ")).join(", ")} cm).` };
    }
  }
  if (locker.max_cod_rsd && request.codRsd > locker.max_cod_rsd) {
    return { ok: false, status: "not_allowed", reason: `Cash on delivery to a parcel locker is limited to ${money(locker.max_cod_rsd)}.` };
  }
  return { ok: true, notes, kg };
}

/**
 * Check whether a carrier takes a cash-on-delivery amount, from its published service and limit.
 *
 * :param carrier: A carrier from carriers.json.
 * :param codRsd: The cash-on-delivery amount in RSD, more than 0.
 * :return: null when it does, otherwise {status: "not_allowed", reason}.
 */
function codRefusal(carrier, codRsd) {
  if (!carrier.cod || !carrier.cod.available) {
    return { status: "not_allowed", reason: "No published cash-on-delivery service." };
  }
  if (carrier.cod.max_cod_rsd && codRsd > carrier.cod.max_cod_rsd) {
    return { status: "not_allowed", reason: `Cash on delivery is limited to ${money(carrier.cod.max_cod_rsd)}.` };
  }
  return null;
}

/**
 * Apply a carrier's cash-on-delivery and payout fees to an amount. Both depend on the amount
 * alone, never on the parcel's weight, size or destination.
 *
 * :param carrier: A carrier from carriers.json that takes this amount (see codRefusal).
 * :param codPara: The cash-on-delivery amount in para, more than 0.
 * :return: {codFeePara, codFeeRule, payoutFeePara, payoutFeeRule, sources, notes}.
 */
export function codCharges(carrier, codPara) {
  const cod = feeFor(carrier.cod.fee, codPara);
  const out = {
    codFeePara: cod.para,
    codFeeRule: cod.rule,
    payoutFeePara: 0,
    payoutFeeRule: null,
    sources: [{ what: "cod_fee", source: carrier.cod.source, ...evidence(feeEvidence(carrier.cod.fee, cod)) }],
    notes: [],
  };
  if (carrier.cod.payout_fee) {
    const payout = feeFor(carrier.cod.payout_fee, codPara);
    out.payoutFeePara = payout.para;
    out.payoutFeeRule = payout.rule;
    out.sources.push({ what: "payout_fee", source: carrier.cod.payout_fee.source || carrier.cod.source, ...evidence(feeEvidence(carrier.cod.payout_fee, payout)) });
    if (carrier.cod.payout_fee.payer) {
      out.notes.push(`Payout fee is paid by: ${carrier.cod.payout_fee.payer}, per the carrier's terms.`);
    }
  } else {
    out.notes.push("The carrier's published list has no separate fee for paying the collected money to your account; ask the carrier.");
  }
  return out;
}

/**
 * Price one carrier for a validated request.
 *
 * :param carrier: A carrier from carriers.json.
 * :param request: The validated request from validateQuoteInput().value.
 * :return: A plain JSON line: status, amounts in para, the rules used and their sources.
 */
export function quoteCarrier(carrier, request) {
  const line = {
    carrierId: carrier.id,
    carrierName: carrier.name,
    status: "priced",
    reason: null,
    notes: [],
    surcharges: [],
    sources: [],
  };
  const weight = chargeableWeight(request.weightKg, request.dimsCm, carrier.volumetric);
  line.chargeableKg = weight.kg;
  line.weightBasis = weight.basis;
  if (weight.note) {
    line.notes.push(weight.note);
  }
  if (request.destination === "parcel_locker") {
    const locker = lockerCheck(carrier, request, weight.kg);
    if (!locker.ok) {
      return { ...line, status: locker.status, reason: locker.reason };
    }
    line.notes.push(...locker.notes);
  }
  const serviceId = SERVICE_FOR_DESTINATION[request.destination];
  let service = carrier.services.find((item) => item.id === serviceId);
  if (!service && request.destination === "parcel_locker" && carrier.parcel_locker && carrier.parcel_locker.same_price_as_address) {
    service = carrier.services.find((item) => item.id === "next_day_address");
    line.notes.push("Parcel locker delivery costs the same as delivery to an address, per the carrier.");
  }
  if (!service) {
    return { ...line, status: "no_public_data", reason: "No published price for this delivery option." };
  }
  const refusal = request.codRsd > 0 ? codRefusal(carrier, request.codRsd) : null;
  if (refusal) {
    return { ...line, ...refusal };
  }
  const price = servicePrice(service, weight.kg);
  if (!price.ok) {
    return { ...line, status: "not_allowed", reason: price.reason };
  }
  line.serviceId = service.id;
  line.serviceLabel = service.label_en;
  line.shippingPara = price.para;
  line.shippingRule = price.rule;
  line.sources.push({ what: "shipping", source: service.source, ...evidence(price.over || price.band) });
  line.codFeePara = 0;
  line.payoutFeePara = 0;
  const codPara = toPara(request.codRsd);
  if (codPara > 0) {
    const charges = codCharges(carrier, codPara);
    line.codFeePara = charges.codFeePara;
    line.codFeeRule = charges.codFeeRule;
    line.payoutFeePara = charges.payoutFeePara;
    if (charges.payoutFeeRule) {
      line.payoutFeeRule = charges.payoutFeeRule;
    }
    line.sources.push(...charges.sources);
    line.notes.push(...charges.notes);
  }
  line.totalPara = line.shippingPara + line.codFeePara + line.payoutFeePara;
  line.vatNote = carrier.vat ? carrier.vat.note : null;
  // Surcharges the total leaves out, kept apart from the notes so a page can fold them.
  for (const surcharge of carrier.surcharges || []) {
    line.surcharges.push({ label: surcharge.label_en, rule: surcharge.rule, source: surcharge.source || null, ...evidence(surcharge) });
  }
  return line;
}

/**
 * Price every carrier and rank those that can take the parcel, cheapest first.
 *
 * :param carriers: The carriers list from carriers.json.
 * :param input: The raw request, validated here.
 * :return: {ok: true, request, lines, cheapestId} or the validation refusal.
 */
export function quoteAll(carriers, input) {
  const checked = validateQuoteInput(input);
  if (!checked.ok) {
    return checked;
  }
  const lines = carriers.map((carrier) => quoteCarrier(carrier, checked.value));
  const priced = lines.filter((line) => line.status === "priced").sort((a, b) => a.totalPara - b.totalPara || a.carrierName.localeCompare(b.carrierName));
  const others = lines.filter((line) => line.status !== "priced").sort((a, b) => a.carrierName.localeCompare(b.carrierName));
  return {
    ok: true,
    request: checked.value,
    lines: [...priced, ...others],
    cheapestId: priced.length ? priced[0].carrierId : null,
  };
}

/**
 * The cash-on-delivery and payout fees every carrier charges on one amount, without a parcel:
 * they depend on the amount alone, so no weight or destination is needed.
 *
 * :param carriers: The carriers list from carriers.json.
 * :param input: {codRsd}, validated here.
 * :return: {ok: true, codRsd, lines} with the carriers that take it, lowest fees first, then
 *     the ones that do not and why; or {ok: false, reason, field}.
 */
export function codFeesAll(carriers, input) {
  const codRsd = Number(input.codRsd);
  if (!Number.isFinite(codRsd) || codRsd <= 0 || codRsd > MAX_COD_RSD) {
    return { ok: false, field: "codRsd", reason: `Enter the cash-on-delivery amount in RSD, more than 0 and at most ${MAX_COD_RSD.toLocaleString("en-US")}.` };
  }
  const codPara = codParaOf(codRsd);
  if (codPara === null) {
    return { ok: false, field: "codRsd", reason: "The cash-on-delivery amount can have at most 2 decimals (para)." };
  }
  const lines = carriers.map((carrier) => {
    const line = { carrierId: carrier.id, carrierName: carrier.name };
    const refusal = codRefusal(carrier, codRsd);
    if (refusal) {
      return { ...line, ...refusal };
    }
    const charges = codCharges(carrier, codPara);
    return { ...line, status: "priced", reason: null, ...charges, feesPara: charges.codFeePara + charges.payoutFeePara };
  });
  const priced = lines.filter((line) => line.status === "priced").sort((a, b) => a.feesPara - b.feesPara || a.carrierName.localeCompare(b.carrierName));
  const others = lines.filter((line) => line.status !== "priced").sort((a, b) => a.carrierName.localeCompare(b.carrierName));
  return { ok: true, codRsd, lines: [...priced, ...others] };
}
