// Pricing rules on hand-made carriers, so every rule and boundary is checked against
// amounts worked out by hand, independently of the real price lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { rsd } from "../js/format.js";
import { codFeesAll, codParaOf, quoteAll, quoteCarrier, validateQuoteInput, chargeableWeight, servicePrice, feeFor, fittingCompartment, toPara } from "../js/pricing.js";

const BANDS = [
  { max_kg: 0.5, price_rsd: 420, quote: "a" },
  { max_kg: 1, price_rsd: 450, quote: "b" },
  { max_kg: 2, price_rsd: 500, quote: "c" },
  { max_kg: 20, price_rsd: 1100, quote: "d" },
];

function carrier(overrides = {}) {
  return {
    id: "alpha",
    name: "Alpha",
    services: [
      { id: "next_day_address", label_en: "Next day to address", bands: BANDS, over_max: { from_kg: 20, to_kg: 50, per_kg_rsd: 60, quote: "e" }, source: "s1" },
    ],
    volumetric: null,
    surcharges: [],
    cod: { available: true, fee: { type: "percent_with_min", percent: 1.5, min_rsd: 180, quote: "f" }, payout_fee: null, max_cod_rsd: 200000, source: "s1" },
    parcel_locker: { exists: true, cod_allowed: true, max_kg: 20, box_sizes_cm: [[14, 44, 47], [29, 44, 47], [44, 44, 47]], same_price_as_address: true, source: "s1" },
    vat: { prices_include_vat: true, note: "Prices include VAT." },
    ...overrides,
  };
}

const request = (fields) => validateQuoteInput({ weightKg: 1, codRsd: 0, destination: "address", ...fields }).value;

test("band boundaries: the exact band limit stays in the band, a gram more moves up", () => {
  const service = carrier().services[0];
  assert.equal(servicePrice(service, 0.5).para, toPara(420));
  assert.equal(servicePrice(service, 0.501).para, toPara(450));
  assert.equal(servicePrice(service, 2).para, toPara(500));
  assert.equal(servicePrice(service, 2.001).para, toPara(1100));
  assert.equal(servicePrice(service, 20).para, toPara(1100));
});

test("over the last band: each started kg above 20 adds 60 RSD, up to 50 kg", () => {
  const service = carrier().services[0];
  assert.equal(servicePrice(service, 20.001).para, toPara(1100 + 60));
  assert.equal(servicePrice(service, 21).para, toPara(1100 + 60));
  assert.equal(servicePrice(service, 21.2).para, toPara(1100 + 2 * 60));
  assert.equal(servicePrice(service, 50).para, toPara(1100 + 30 * 60));
  assert.equal(servicePrice(service, 50.001).ok, false);
});

test("fees: percent with a minimum, fixed, and tiers on both sides of the threshold", () => {
  const percent = { type: "percent_with_min", percent: 1.5, min_rsd: 180 };
  assert.equal(feeFor(percent, toPara(11999)).para, toPara(180));
  assert.equal(feeFor(percent, toPara(12000)).para, toPara(180));
  assert.equal(feeFor(percent, toPara(12001)).para, Math.round(toPara(12001) * 0.015));
  assert.equal(feeFor(percent, toPara(20000)).para, toPara(300));
  assert.equal(feeFor({ type: "fixed", fixed_rsd: 67 }, toPara(99999)).para, toPara(67));
  const tiered = { type: "tiered", tiers: [{ up_to_rsd: 10000, fixed_rsd: 216 }, { above_rsd: 10000, percent: 2.16 }] };
  assert.equal(feeFor(tiered, toPara(10000)).para, toPara(216));
  assert.equal(feeFor(tiered, toPara(10000.01)).para, Math.round(toPara(10000.01) * 0.0216));
  assert.equal(feeFor(tiered, toPara(25000)).para, toPara(540));
});

test("volumetric weight wins only when it is larger, and only with a full box size", () => {
  const rule = { divisor: 4000, applies_from_kg: null };
  assert.deepEqual(chargeableWeight(1, null, rule).kg, 1);
  assert.match(chargeableWeight(1, null, rule).note, /volumetric/);
  assert.equal(chargeableWeight(1, [40, 30, 20], rule).kg, 6);
  assert.equal(chargeableWeight(1, [40, 30, 20], rule).basis, "volumetric");
  assert.equal(chargeableWeight(7, [40, 30, 20], rule).kg, 7);
  const fromTwo = { divisor: 5000, applies_from_kg: 2 };
  assert.equal(chargeableWeight(1, [20, 20, 20], fromTwo).kg, 1);
  assert.equal(chargeableWeight(1, [30, 30, 20], fromTwo).kg, 3.6);
});

test("a parcel locker takes only parcels that fit a compartment, in any orientation", () => {
  const boxes = [[14, 44, 47], [29, 44, 47]];
  assert.deepEqual(fittingCompartment([47, 44, 14], boxes), [14, 44, 47]);
  assert.deepEqual(fittingCompartment([20, 40, 40], boxes), [29, 44, 47]);
  assert.equal(fittingCompartment([30, 45, 40], boxes), null);
});

test("locker rules: no public data is never reported as forbidden", () => {
  const unknown = carrier({ parcel_locker: null });
  assert.equal(quoteCarrier(unknown, request({ destination: "parcel_locker" })).status, "no_public_data");
  const noCodInfo = carrier({ parcel_locker: { exists: true, cod_allowed: null, max_kg: 20, box_sizes_cm: [], same_price_as_address: true } });
  assert.equal(quoteCarrier(noCodInfo, request({ destination: "parcel_locker", codRsd: 1000 })).status, "no_public_data");
  assert.equal(quoteCarrier(noCodInfo, request({ destination: "parcel_locker", codRsd: 0 })).status, "priced");
  const noCod = carrier({ parcel_locker: { exists: true, cod_allowed: false, max_kg: 20, box_sizes_cm: [], same_price_as_address: true } });
  assert.equal(quoteCarrier(noCod, request({ destination: "parcel_locker", codRsd: 1000 })).status, "not_allowed");
  assert.equal(quoteCarrier(carrier(), request({ destination: "parcel_locker", weightKg: 20.5 })).status, "not_allowed");
  assert.equal(quoteCarrier(carrier(), request({ destination: "parcel_locker", lengthCm: 50, widthCm: 50, heightCm: 50 })).status, "not_allowed");
});

test("a full quote line adds shipping and the cash-on-delivery fee, with sources", () => {
  const line = quoteCarrier(carrier(), request({ weightKg: 1.2, codRsd: 4500 }));
  assert.equal(line.status, "priced");
  assert.equal(line.shippingPara, toPara(500));
  assert.equal(line.codFeePara, toPara(180));
  assert.equal(line.payoutFeePara, 0);
  assert.equal(line.totalPara, toPara(680));
  assert.deepEqual(line.sources.map((item) => item.what), ["shipping", "cod_fee"]);
  assert.ok(line.notes.some((note) => /paying the collected money/.test(note)));
});

test("cash on delivery above the published maximum is refused with the limit, written like the amounts next to it", () => {
  const line = quoteCarrier(carrier(), request({ codRsd: 200001 }));
  assert.equal(line.status, "not_allowed");
  assert.equal(line.reason, "Cash on delivery is limited to 200,000 RSD.");
  // The parcel locker's own limit, as D Express publishes one, beside 250,000 RSD asked.
  const locker = carrier({ cod: { ...carrier().cod, max_cod_rsd: null }, parcel_locker: { ...carrier().parcel_locker, max_cod_rsd: 200000 } });
  const refused = quoteCarrier(locker, request({ destination: "parcel_locker", codRsd: 250000 }));
  assert.equal(refused.status, "not_allowed");
  assert.equal(refused.reason, "Cash on delivery to a parcel locker is limited to 200,000 RSD.");
});

test("ranking puts the cheapest priced carrier first and the others after it", () => {
  const cheap = carrier({ id: "beta", name: "Beta", cod: { available: true, fee: { type: "fixed", fixed_rsd: 67 }, payout_fee: null, source: "s1" } });
  const none = carrier({ id: "gamma", name: "Gamma", services: [] });
  const result = quoteAll([carrier(), none, cheap], { weightKg: 1, codRsd: 4500, destination: "address" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.lines.map((line) => line.carrierId), ["beta", "alpha", "gamma"]);
  assert.equal(result.cheapestId, "beta");
});

test("cash-on-delivery fees alone: lowest first, the same as in a quote, limits and missing services refused", () => {
  const payout = carrier({ id: "delta", name: "Delta", cod: { available: true, fee: { type: "fixed", fixed_rsd: 67 }, payout_fee: { type: "fixed", fixed_rsd: 50, payer: "sender" }, source: "s1" } });
  const cheap = carrier({ id: "beta", name: "Beta", cod: { available: true, fee: { type: "fixed", fixed_rsd: 100 }, payout_fee: null, source: "s1" } });
  const noCod = carrier({ id: "gamma", name: "Gamma", cod: { available: false } });
  const result = codFeesAll([carrier(), noCod, payout, cheap], { codRsd: 4500 });
  assert.equal(result.ok, true);
  // Alpha 180 (1.5% of 4,500 is 67.50, below the 180 minimum), Beta 100, Delta 67 + 50.
  assert.deepEqual(result.lines.map((line) => [line.carrierId, line.status, line.feesPara]), [
    ["beta", "priced", toPara(100)], ["delta", "priced", toPara(117)], ["alpha", "priced", toPara(180)], ["gamma", "not_allowed", undefined],
  ]);
  assert.equal(result.lines[3].reason, "No published cash-on-delivery service.");
  const delta = result.lines[1];
  const quoted = quoteCarrier(payout, request({ weightKg: 7, codRsd: 4500 }));
  assert.deepEqual([delta.codFeePara, delta.codFeeRule, delta.payoutFeePara, delta.payoutFeeRule, delta.notes], [quoted.codFeePara, quoted.codFeeRule, quoted.payoutFeePara, quoted.payoutFeeRule, quoted.notes]);
  assert.deepEqual(delta.sources, quoted.sources.filter((item) => item.what !== "shipping"));
  const over = codFeesAll([carrier()], { codRsd: 200001 });
  assert.equal(over.lines[0].status, "not_allowed");
  assert.equal(over.lines[0].reason, "Cash on delivery is limited to 200,000 RSD.");
  for (const codRsd of [0, -1, 1000001, "x", 1.005]) {
    const refused = codFeesAll([carrier()], { codRsd });
    assert.equal(refused.ok, false, String(codRsd));
    assert.equal(refused.field, "codRsd");
  }
});

test("validation refuses each bad field with its own reason and accepts the limits", () => {
  assert.equal(validateQuoteInput({ weightKg: 0, codRsd: 0, destination: "address" }).field, "weightKg");
  assert.equal(validateQuoteInput({ weightKg: 100.001, codRsd: 0, destination: "address" }).field, "weightKg");
  assert.equal(validateQuoteInput({ weightKg: 100, codRsd: 0, destination: "address" }).ok, true);
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: -1, destination: "address" }).field, "codRsd");
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: 1000000, destination: "address" }).ok, true);
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: 10.001, destination: "address" }).field, "codRsd");
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: 0, destination: "moon" }).field, "destination");
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: 0, destination: "address", lengthCm: 10 }).field, "widthCm");
  assert.equal(validateQuoteInput({ weightKg: 1, codRsd: 0, destination: "address", lengthCm: 10, widthCm: 10, heightCm: 301 }).field, "heightCm");
});

test("a cash-on-delivery amount of up to 2 decimals is taken by the quote and the fees alone, whatever its floating point", () => {
  // 19.99 * 100 is 1998.9999999999998: an exact comparison refused it, and one amount in eight up to 10,000 RSD with it.
  const PARCEL = { weightKg: 1, destination: "address" };
  for (const [codRsd, para] of [[19.99, 1999], [0.29, 29], [1.15, 115], [0.07, 7], [4500, 450000]]) {
    assert.equal(codParaOf(codRsd), para, `${codRsd} RSD`);
    assert.equal(validateQuoteInput({ ...PARCEL, codRsd }).ok, true, `quote ${codRsd} RSD`);
    const fees = codFeesAll([carrier()], { codRsd });
    assert.equal(fees.ok, true, `fees ${codRsd} RSD`);
    assert.equal(fees.lines[0].feesPara, feeFor(carrier().cod.fee, para).para, `fee of ${codRsd} RSD`);
  }
  for (const codRsd of [1.234, 0.001, 19.995]) {
    assert.equal(codParaOf(codRsd), null, `${codRsd} RSD`);
    assert.equal(validateQuoteInput({ ...PARCEL, codRsd }).reason, "The cash-on-delivery amount can have at most 2 decimals (para).");
    assert.equal(codFeesAll([carrier()], { codRsd }).reason, "The cash-on-delivery amount can have at most 2 decimals (para).");
  }
  // Every amount from 0.01 to 10,000.00 RSD, typed as the visitor types it.
  const refused = [];
  for (let para = 1; para <= 1000000; para++) {
    const codRsd = Number((para / 100).toFixed(2));
    if (codParaOf(codRsd) !== para || !validateQuoteInput({ ...PARCEL, codRsd }).ok || !codFeesAll([carrier()], { codRsd }).ok) {
      refused.push(codRsd);
    }
  }
  assert.deepEqual(refused.slice(0, 5), []);
  assert.equal(refused.length, 0);
});

test("amounts read the English way on the English page: a comma between thousands, a dot before para", () => {
  assert.equal(rsd(388300), "3,883 RSD");
  assert.equal(rsd(110000), "1,100 RSD");
  assert.equal(rsd(123450), "1,234.50 RSD");
  assert.equal(rsd(1000000000), "10,000,000 RSD");
  assert.equal(rsd(5000), "50 RSD");
  assert.equal(rsd(7), "0.07 RSD");
});

test("a fee rule in words writes its amounts like the amounts next to it", () => {
  const tiered = { type: "tiered", tiers: [{ up_to_rsd: 5000, fixed_rsd: 50 }, { above_rsd: 5000, percent: 1, min_rsd: 1000 }] };
  assert.equal(feeFor(tiered, toPara(4500)).rule, "50 RSD fixed (amount up to 5,000 RSD)");
  assert.equal(feeFor(tiered, toPara(150000)).rule, "1% of the amount (above 5,000 RSD)");
  assert.equal(feeFor(tiered, toPara(6000)).rule, "minimum 1,000 RSD");
  assert.equal(feeFor({ type: "fixed", fixed_rsd: 1250 }, 0).rule, "1,250 RSD fixed");
  assert.equal(feeFor({ type: "percent_with_min", percent: 2, min_rsd: 1500 }, toPara(1000)).rule, "minimum 1,500 RSD (2% would be less)");
});

test("a shipping rule above the last band writes its base price and price per kg like the amounts next to it", () => {
  // Amounts of four digits, so the page's formatter and a raw number read differently.
  const service = { ...carrier().services[0], over_max: { from_kg: 20, to_kg: 50, per_kg_rsd: 1250, quote: "e" } };
  const price = servicePrice(service, 22.4);
  assert.equal(price.para, toPara(1100 + 3 * 1250));
  assert.equal(price.rule, "1,100 RSD up to 20 kg + 3 kg x 1,250 RSD");
  assert.equal(servicePrice(carrier().services[0], 2.5).rule, "up to 20 kg");
});
