// Surcharges the total leaves out: kept apart from the notes in the pricing line, passed
// on with their source, page and how they were checked, and folded under one line on the
// page. Prices that were read by eye from a document carry their page and that mark too.
import assert from "node:assert/strict";
import test from "node:test";
import { DeskHarness } from "./site_harness.mjs";
import { quoteCarrier, validateQuoteInput } from "../js/pricing.js";
import { quoteParcel } from "../js/quote-service.js";

const request = validateQuoteInput({ weightKg: 1, codRsd: 1000, destination: "address" }).value;

const handMade = {
  id: "alpha",
  name: "Alpha",
  services: [{ id: "next_day_address", label_en: "Next day", bands: [{ max_kg: 2, price_rsd: 500, quote: null, page: 4, verified_visually: true }], source: "s1" }],
  volumetric: null,
  surcharges: [
    { id: "fragile", label_en: "Fragile", rule: "+700 RSD", quote: "Lomljivo 700", source: "s1" },
    { id: "zone", label_en: "Listed zone", rule: "+66 RSD", quote: null, page: 3, verified_visually: true, source: "s2" },
  ],
  cod: { available: true, fee: { type: "fixed", fixed_rsd: 50, quote: "COD 50" }, payout_fee: null, source: "s1" },
  parcel_locker: null,
  vat: null,
};

test("surcharges are a list of their own, not notes, with how each was checked", () => {
  const line = quoteCarrier(handMade, request);
  assert.equal(line.status, "priced");
  assert.deepEqual(line.surcharges, [
    { label: "Fragile", rule: "+700 RSD", source: "s1", quote: "Lomljivo 700", page: null, verifiedVisually: false },
    { label: "Listed zone", rule: "+66 RSD", source: "s2", quote: null, page: 3, verifiedVisually: true },
  ]);
  assert.equal(line.notes.some((note) => /Not included|Fragile|Listed zone/.test(note)), false);
  // The total leaves surcharges out: 500 shipping + 50 cash-on-delivery fee.
  assert.equal(line.totalPara, 55000);
  // A price read by eye carries its page and the mark, with no quote, and the amount it gives (500 RSD).
  assert.deepEqual(line.sources[0], { what: "shipping", amountPara: 50000, source: "s1", quote: null, page: 4, verifiedVisually: true });
});

test("the assistant gets each surcharge with its document link, page and check", () => {
  const quote = quoteParcel({ weightKg: 1.2, codRsd: 4500, destination: "address" });
  const bex = quote.results.find((line) => line.carrierId === "bex");
  const zone = bex.surchargesNotIncluded.find((item) => item.label === "Delivery to listed Belgrade municipalities");
  assert.ok(zone, "BEX lists the Belgrade municipalities surcharge");
  assert.equal(zone.quote, null);
  assert.equal(zone.page, 3);
  assert.equal(zone.verifiedVisually, true);
  assert.match(zone.url, /^https:\/\//);
  for (const line of quote.results.filter((item) => item.status === "priced")) {
    assert.ok(line.surchargesNotIncluded.length > 0, `${line.carrierId} lists its surcharges`);
    for (const item of line.surchargesNotIncluded) {
      assert.ok(item.label && item.rule, `${line.carrierId} surcharge has a label and a rule`);
      assert.ok(item.quote || item.verifiedVisually, `${line.carrierId} ${item.label} has a quote or was checked by eye`);
      assert.match(item.url, /^https:\/\//);
    }
    assert.equal(line.notes.some((note) => /Not included/.test(note)), false);
  }
  // BEX's band up to 2 kg was read by eye on page 1 of its price list.
  const shipping = bex.sources.find((item) => item.what === "shipping");
  assert.deepEqual([shipping.quote, shipping.page, shipping.verifiedVisually], [null, 1, true]);
});

test("the page folds each carrier's surcharges under one line with their count", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address" });
  const quote = quoteParcel({ weightKg: 1.2, codRsd: 4500, destination: "address" });
  const items = document.getElementById("quote-results").children[1].children;
  for (const item of items) {
    const line = quote.results.find((entry) => entry.carrierId === item.dataset.carrier);
    // The fold with the carrier's wording on the delivery time is a fold of its own.
    const folds = item.querySelectorAll("details").filter((fold) => fold.className.split(" ").includes("surcharges"));
    if (line.status !== "priced") {
      assert.equal(folds.length, 0);
      continue;
    }
    assert.equal(folds.length, 1, `${line.carrierId} has one fold`);
    const count = line.surchargesNotIncluded.length;
    assert.equal(folds[0].querySelectorAll("summary")[0].textContent, `${count} surcharge${count === 1 ? "" : "s"} not included`);
    assert.equal(folds[0].querySelectorAll("li").length, count);
  }
});

test("every source and surcharge the assistant gets has its quote, or its page and the mark that it was read by eye", () => {
  // Every destination, and cash-on-delivery amounts on both sides of each tier limit the
  // carriers publish (Post Express payout 5,000 RSD, City Express 10,000 RSD).
  const checked = new Set();
  for (const destination of ["address", "post_office", "parcel_locker"]) {
    for (const codRsd of [0, 1000, 4999, 5001, 9999, 10001, 50000]) {
      const quote = quoteParcel({ weightKg: 1.2, codRsd, destination });
      for (const line of quote.results.filter((item) => item.status === "priced")) {
        for (const item of [...line.sources, ...line.surchargesNotIncluded]) {
          const what = `${line.carrierId} ${item.what || item.label} (${destination}, ${codRsd} RSD)`;
          assert.ok(item.quote || (item.verifiedVisually && item.page), `${what} goes to the assistant with neither a quote nor a page read by eye`);
          checked.add(`${line.carrierId}:${item.what || item.label}`);
        }
      }
    }
  }
  // Every carrier's cash-on-delivery fee was among them, and each payout fee a carrier publishes.
  for (const carrierId of ["post_express", "d_express", "city_express", "aks", "bex"]) {
    assert.ok(checked.has(`${carrierId}:cod_fee`), `${carrierId} cash-on-delivery fee was not priced`);
  }
  assert.ok(checked.has("post_express:payout_fee") && checked.has("aks:payout_fee"));
});

test("a fee whose tiers are quoted line by line gives the line of the tier that applied", () => {
  const payoutQuote = (codRsd) => quoteParcel({ weightKg: 1.2, codRsd, destination: "address" })
    .results.find((line) => line.carrierId === "post_express").sources.find((item) => item.what === "payout_fee").quote;
  assert.match(payoutQuote(4000), /до 5\.000,00 динара 50,00/);
  assert.match(payoutQuote(6000), /преко 5\.000,00 динара 1%/);
  // AKS: the 0.2% fee and the 1.5% payout each carry their own line.
  const aks = quoteParcel({ weightKg: 1.2, codRsd: 4000, destination: "address" }).results.find((line) => line.carrierId === "aks");
  assert.match(aks.sources.find((item) => item.what === "cod_fee").quote, /0,2%/);
  assert.match(aks.sources.find((item) => item.what === "payout_fee").quote, /1,5%/);
});
