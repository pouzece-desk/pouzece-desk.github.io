// The page asks when the parcel should arrive first, asks from and to only for same-day
// delivery, offers a parcel locker or a post office only for next-day delivery, shows when each
// carrier delivers with its own wording, and records the delivery time in the ledger.
import assert from "node:assert/strict";
import test from "node:test";
import { AssistantMount, DeskHarness } from "./site_harness.mjs";
import { quoteParcel } from "../js/quote-service.js";

const { App } = await import("../js/desk-page.js");

/** The texts of an element and everything inside it, in document order. */
function texts(node) {
  return [node.textContent, ...node.children.flatMap((child) => texts(child))].filter(Boolean);
}

/** The state of the delivery fields of the form. */
function fields() {
  const byId = (id) => document.getElementById(id);
  return {
    routeHidden: byId("q-route-field").hidden,
    lockerDisabled: byId("q-dest-parcel_locker").disabled,
    postOfficeDisabled: byId("q-dest-post_office").disabled,
    hintHidden: byId("q-dest-hint").hidden,
  };
}

test("the visitor's same-day comparison names the time and route, and each carrier's delivery time", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "same_day", route: "same_belgrade" });
  const root = document.getElementById("quote-results");
  assert.equal(root.children[0].children[0].textContent, "Same day, within Belgrade · 1.2 kg · Buyer's address · 4,500 RSD cash on delivery");
  const items = root.children[1].children;
  assert.deepEqual(items.map((item) => item.dataset.carrier), ["d_express", "post_express", "aks", "bex", "city_express"]);
  const first = texts(items[0]);
  assert.ok(first.includes("Arrives"));
  assert.ok(first.includes("Same day, delivered between 16:00 and 21:00; order by phone from 08:00 to 12:00; city zone only"));
  assert.ok(first.includes("Ova usluga omogućava vam da vaša pošiljka stigne na odredište istog dana kada je i predata."));
  const wording = items[0].querySelectorAll("details").filter((fold) => fold.className === "wording");
  assert.equal(wording.length, 1);
  assert.ok(wording[0].querySelectorAll("a").some((link) => link.href === "https://www.dexpress.rs/rs/dan-za-dan"));
  // The terms of the time stand in the fold with their own words: hours, area, cash on delivery.
  const terms = wording[0].querySelectorAll("li").map((entry) => texts(entry));
  for (const [label, quote] of [
    ["Delivery hours", "isporuka će biti izvršena između 16 i 21h"],
    ["Area", "isključivo u okviru gradske zone, bez okolnih mesta"],
    ["Cash on delivery with this delivery time", "nudimo vam mogućnost slanja pošiljki sa: Otkupninom"],
  ]) {
    assert.ok(terms.some((words) => words.includes(label) && words.includes(quote)), `${label} with its quote`);
  }
});

test("a carrier that offers the time only on other routes shows why, with the document's words", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "same_day", route: "between" });
  const item = document.getElementById("quote-results").children[1].children.find((entry) => entry.dataset.carrier === "d_express");
  const words = texts(item);
  assert.ok(words.includes("Not on your route"));
  assert.ok(words.includes("Same day delivery only within Belgrade or within Novi Sad, not between two towns."));
  assert.ok(words.some((text) => text.includes("dostupna u gradovima Beograd i Novi Sad")));
});

test("the form asks from and to only for same-day times, and a locker or post office only for next day", () => {
  App.page.showQuote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day_hours", route: "same_belgrade" });
  assert.equal(document.getElementById("q-timing-same_day_hours").checked, true);
  assert.equal(document.getElementById("q-route-same_belgrade").checked, true);
  assert.deepEqual(fields(), { routeHidden: false, lockerDisabled: true, postOfficeDisabled: true, hintHidden: false });
  App.page.showQuote({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "scheduled" });
  assert.deepEqual(fields(), { routeHidden: true, lockerDisabled: true, postOfficeDisabled: true, hintHidden: false });
  App.page.showQuote({ weightKg: 1.2, codRsd: 4500, destination: "parcel_locker" });
  assert.equal(document.getElementById("q-timing-next_day").checked, true);
  assert.equal(document.getElementById("q-dest-parcel_locker").checked, true);
  assert.deepEqual(fields(), { routeHidden: true, lockerDisabled: false, postOfficeDisabled: false, hintHidden: true });
});

test("a refused same-day request without a route points at the route", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "same_day" });
  const box = document.getElementById("quote-error");
  assert.equal(box.hidden, false);
  assert.match(box.textContent, /from and to/);
  assert.equal(document.getElementById("q-route-same_belgrade").getAttribute("aria-invalid"), "true");
});

test("a parcel recorded from a same-day comparison keeps its delivery time and price", () => {
  const quote = quoteParcel({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day", route: "same_novi_sad" });
  const line = quote.results.find((item) => item.carrierId === "d_express");
  const result = App.page.recordShipment({ carrierId: "d_express", weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day", route: "same_novi_sad", reference: "Order 77", expectedTotalPara: line.totalPara });
  assert.ok(result.ok, result.reason);
  assert.equal(result.entry.timing, "Same day");
  assert.equal(App.page.ledger.entries.at(-1).timing, "same_day");
  assert.equal(App.page.ledger.entries.at(-1).totalPara, (900 + 180) * 100);
  const csv = App.page.ledgerCsv().trim().split("\n");
  assert.ok(csv[0].includes("destination,delivery_time,cod_rsd"));
  assert.ok(csv.at(-1).includes(",address,same_day,"));
  // The same parcel priced for the next day is a different total: the record checks the time it was quoted for.
  const wrong = App.page.recordShipment({ carrierId: "d_express", weightKg: 1.2, codRsd: 4500, destination: "address", reference: "Order 78", expectedTotalPara: line.totalPara });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.field, "expectedTotalPara");
});

test("each number of an agreed-time line stands next to the line of the price list it comes from", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "scheduled" });
  const items = document.getElementById("quote-results").children[1].children;
  const fold = (carrier) => items.find((item) => item.dataset.carrier === carrier).querySelectorAll("details").find((box) => box.className === "wording");
  const entries = (carrier) => fold(carrier).querySelectorAll("li").map((entry) => texts(entry));
  const bex = entries("bex");
  const fee = bex.find((words) => words.includes("Cash-on-delivery fee, 180 RSD"));
  assert.ok(fee.includes("Uplata otkupnine na tekući račun korisnika 1,5 % od iznosa otkupnine, minimalno 180,00 RSD"));
  assert.ok(bex.find((words) => words.includes("Charge for this delivery time, 1,728 RSD")));
  // The time is quoted in words; its price is a number of the breakdown, not part of the promise.
  assert.ok(bex.find((words) => words.includes("Arrives")).includes("Uručenje pošiljke u zakazano vreme"));
  const aks = entries("aks");
  const codLine = "*Za otkupne pošiljke na cenu usluge, dodaje se 0,2% od naznačenog iznosa otkupnine;";
  assert.equal(aks.filter((words) => words.includes(codLine)).length, 1);
  assert.ok(aks.find((words) => words.includes(codLine)).includes("Cash-on-delivery fee, 9 RSD"));
  // Lines from one price list share one link.
  assert.equal(fold("aks").querySelectorAll("a").length, 1);
});

test("a prepaid agreed-time line shows no cash-on-delivery fees in the carrier's words", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "0", destination: "address", timing: "scheduled" });
  const aks = document.getElementById("quote-results").children[1].children.find((item) => item.dataset.carrier === "aks");
  const words = texts(aks.querySelectorAll("details").find((box) => box.className === "wording"));
  assert.ok(words.includes("Charge for this delivery time, 1,500 RSD"));
  assert.ok(!words.some((text) => text.startsWith("Cash-on-delivery fee") || text.startsWith("Payout to your account")));
});

test("Lowest total is shown only when two carriers or more have a price to compare", () => {
  const tags = () => document.getElementById("quote-results").children[1].children
    .filter((item) => item.querySelectorAll("span").some((span) => span.className === "tag tag--best"))
    .map((item) => item.dataset.carrier);
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "same_day_hours", route: "same_belgrade" });
  const priced = quoteParcel({ weightKg: 1.2, codRsd: 4500, destination: "address", timing: "same_day_hours", route: "same_belgrade" });
  assert.deepEqual(priced.results.filter((line) => line.status === "priced").map((line) => line.carrierId), ["post_express"]);
  assert.equal(priced.cheapest, null);
  assert.deepEqual(tags(), []);
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "scheduled" });
  assert.deepEqual(tags(), ["aks"]);
});

test("the settings hint is hidden while the chat says the same words, and any other hint shows", () => {
  const setup = "To start, connect an AI provider. In AI model settings, select Connect with OpenRouter.";
  const first = { textContent: `Compare what a cash-on-delivery parcel costs.\n\n${setup}` };
  const hint = { textContent: setup, hidden: false };
  AssistantMount.hideRepeated(hint, first);
  assert.equal(hint.hidden, true);
  hint.textContent = "API key is required. Paste your key above to continue.";
  AssistantMount.hideRepeated(hint, first);
  assert.equal(hint.hidden, false);
  hint.textContent = setup;
  AssistantMount.hideRepeated(hint, null);
  assert.equal(hint.hidden, false);
});

test("the ledger and the record dialog say when the parcel arrives", () => {
  DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address", timing: "scheduled" });
  DeskHarness.submitRecordForm("aks", "Order 2001");
  assert.equal(document.getElementById("record-summary").textContent, "AKS Express Kurir · At an agreed time · 2,311 RSD in charges");
  const row = document.getElementById("ledger-rows").children[0];
  const arrives = row.children[3];
  assert.equal(arrives.textContent, "At an agreed time");
});
