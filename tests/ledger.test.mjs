// Checks the ledger side of the agentified desk with its own page: the irreversible
// close_ledger_entry, what the action bridge shares with other sites, the page's own
// forms, the ledger's dates and its size limit.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { dispatchToolCall } from "../runtime/runner.js";
import { ScriptedModel } from "./scripted_model.mjs";
import {
  App, AssistantMount, BASE, BELGRADE_TODAY, CLOSE_ACTION, DeskHarness, IRREVERSIBLE_ACTION, PARCEL_1_2KG,
  QUOTE_ACTION, READ_ACTION, StubElement, TOTALS_1_2KG,
} from "./site_harness.mjs";
import { Ledger } from "../js/ledger.js";

/**
 * Checks for the ledger, the bridge and the page's own forms.
 */
class LedgerTest {
  /**
   * Record one awaiting parcel through the page's own operation, as the page's form does.
   *
   * :param reference: The seller's reference.
   * :return: The new entry's id.
   */
  static recordParcel(reference) {
    const result = App.page.recordShipment({ ...PARCEL_1_2KG, carrierId: "post_express", reference, expectedTotalPara: TOTALS_1_2KG.post_express });
    assert.equal(result.ok, true, result.reason);
    return result.entry.id;
  }

  /**
   * Build an item for close_ledger_entry's dialog.
   *
   * :param args: The arguments.
   * :return: The item review() gets.
   */
  static closeItem(args) {
    return {
      action: CLOSE_ACTION,
      origin: BASE,
      effect: "irreversible",
      arguments: args,
    };
  }

  /**
   * close_ledger_entry is hidden without a confirmation handler, and declining it on an
   * awaiting entry changes nothing.
   */
  static async testCloseNeedsConfirmation() {
    const loaded = await DeskHarness.load();
    const registry = await DeskHarness.registry();
    assert.equal(await DeskHarness.tool(loaded, DeskHarness.context(loaded, registry, new ScriptedModel([]), undefined), CLOSE_ACTION), undefined);
    const declining = DeskHarness.context(loaded, registry, new ScriptedModel([]), DeskHarness.decline);
    const entry = await DeskHarness.tool(loaded, declining, CLOSE_ACTION);
    assert.ok(entry);
    const id = LedgerTest.recordParcel("Decline 1");
    // The call would succeed if approved.
    assert.equal(App.page.checkClose(id, "paid_out").ok, true);
    const before = await DeskHarness.records(registry);
    const page = document.snapshot();
    const receipt = await dispatchToolCall(declining, entry, { id, status: "paid_out" }, null, []);
    assert.equal(receipt.status, "cancelled");
    assert.deepEqual(await DeskHarness.records(registry), before);
    assert.deepEqual(document.snapshot(), page);
  }

  /**
   * The close dialog shows the entry the call names, not the newest one, and its new
   * status. Only its confirm button confirms.
   */
  static async testCloseDialog() {
    const registry = await DeskHarness.registry();
    const id = LedgerTest.recordParcel("Close dialog 1");
    // A newer entry, so a dialog that showed the latest entry would show this one.
    LedgerTest.recordParcel("Close dialog 2");
    const before = await DeskHarness.records(registry);
    for (const [status, label] of [["paid_out", "Paid out"], ["returned", "Returned"]]) {
      const item = LedgerTest.closeItem({ status, id });
      const content = AssistantMount.dialogContent(item);
      assert.equal(content.refusal, undefined);
      assert.equal(content.title, AssistantMount.DIALOGS[CLOSE_ACTION].title);
      assert.deepEqual(content.details, {
        "Entry": id,
        "Your reference": "Close dialog 1",
        "Carrier": "Post Express (Pošta Srbije)",
        "Cash on delivery": "4.500 RSD",
        "New status": label,
      });
      assert.equal(content.exact, `${CLOSE_ACTION} on ${BASE} (irreversible)\n${JSON.stringify({ status, id }, null, 2)}`);
    }
    const words = AssistantMount.DIALOGS[CLOSE_ACTION];
    AssistantMount.defaultReview = DeskHarness.decline;
    const chatInput = new StubElement("textarea");
    document.provide("#ns-input", [chatInput]);
    const item = LedgerTest.closeItem({ id, status: "returned" });
    assert.equal(await DeskHarness.answerDialog(item, words.confirm), true);
    assert.equal(chatInput.focused, true);
    assert.equal(await DeskHarness.answerDialog(item, words.decline), false);
    assert.equal(await DeskHarness.answerDialog(item, null), false);
    assert.deepEqual(await DeskHarness.records(registry), before);
  }

  /**
   * Each close the site refuses opens no dialog, gives the agent the site's reason and
   * changes nothing. The operation gives the same reason.
   */
  static async testRefusedClosesOpenNoDialog() {
    const loaded = await DeskHarness.load();
    const registry = await DeskHarness.registry();
    const ctx = DeskHarness.context(loaded, registry, new ScriptedModel([]), AssistantMount.review);
    const entry = await DeskHarness.tool(loaded, ctx, CLOSE_ACTION);
    const approved = DeskHarness.context(loaded, registry, new ScriptedModel([]), DeskHarness.approve);
    const approvedEntry = await DeskHarness.tool(loaded, approved, CLOSE_ACTION);
    const paid = LedgerTest.recordParcel("Refused close 1");
    const returned = LedgerTest.recordParcel("Refused close 2");
    // Closed through the page's own operation, as the page's buttons do.
    assert.equal(App.page.closeEntry(paid, "paid_out").ok, true);
    assert.equal(App.page.closeEntry(returned, "returned").ok, true);
    const awaiting = LedgerTest.recordParcel("Refused close 3");
    const before = await DeskHarness.records(registry);
    const page = document.snapshot();
    const cases = [
      [{ id: "PD-9999", status: "paid_out" }, "There is no ledger entry PD-9999."],
      // A near miss of a real id.
      [{ id: awaiting.toLowerCase(), status: "paid_out" }, `There is no ledger entry ${awaiting.toLowerCase()}.`],
      [{ id: paid, status: "returned" }, `${paid} is already paid out and cannot change.`],
      [{ id: paid, status: "paid_out" }, `${paid} is already paid out and cannot change.`],
      [{ id: returned, status: "paid_out" }, `${returned} is already returned and cannot change.`],
    ];
    for (const [args, reason] of cases) {
      const content = AssistantMount.dialogContent(LedgerTest.closeItem(args));
      assert.equal(content.refusal, reason);
      const { call, opened } = DeskHarness.withoutDialog(dispatchToolCall.bind(null, ctx, entry, args, null, []));
      assert.equal(opened, 0, `A dialog opened for a close the site refuses: ${reason}`);
      await assert.rejects(call, {message: reason});
      const direct = await dispatchToolCall(approved, approvedEntry, args, null, []);
      assert.equal(direct.result.ok, false);
      assert.equal(direct.result.reason, reason);
      assert.deepEqual(await DeskHarness.records(registry), before);
      assert.deepEqual(document.snapshot(), page);
    }
    // A status outside the schema never reaches the site; the site's own check refuses it too.
    const badStatus = { id: awaiting, status: "lost" };
    assert.equal(App.page.checkClose(badStatus.id, badStatus.status).reason, "An entry can only be marked paid_out or returned.");
    assert.equal(AssistantMount.dialogContent(LedgerTest.closeItem(badStatus)).refusal, "An entry can only be marked paid_out or returned.");
    assert.deepEqual(App.page.closeEntry(badStatus.id, badStatus.status), { ok: false, field: "status", reason: "An entry can only be marked paid_out or returned." });
    const { call, opened } = DeskHarness.withoutDialog(dispatchToolCall.bind(null, ctx, entry, badStatus, null, []));
    assert.equal(opened, 0);
    await assert.rejects(call, /Invalid arguments/);
    assert.deepEqual(await DeskHarness.records(registry), before);
  }

  /**
   * An approved close changes only the entry it names, stores the same record as the
   * page's own button on an entry alike, refreshes the ledger on the page and moves no focus.
   */
  static async testApprovedCloseMatchesThePageButton() {
    const loaded = await DeskHarness.load();
    const registry = await DeskHarness.registry();
    const ctx = DeskHarness.context(loaded, registry, new ScriptedModel([]), DeskHarness.approve);
    const entry = await DeskHarness.tool(loaded, ctx, CLOSE_ACTION);
    const byAgent = LedgerTest.recordParcel("Approved close 1");
    const byPage = LedgerTest.recordParcel("Approved close 2");
    const untouched = LedgerTest.recordParcel("Approved close 3");
    DeskHarness.showPageError("ledger-error", "An earlier ledger message.");
    const before = await DeskHarness.records(registry);
    DeskHarness.clearFocus();
    const receipt = await dispatchToolCall(ctx, entry, { id: byAgent, status: "paid_out" }, null, []);
    assert.equal(receipt.status, "succeeded");
    assert.equal(receipt.result.ok, true, receipt.result.reason);
    assert.deepEqual(DeskHarness.focusedIds(), [], `website_${CLOSE_ACTION} moved focus.`);
    assert.equal(receipt.result.entry.status, "paid_out");
    assert.equal(receipt.result.entry.closedOn, BELGRADE_TODAY);
    // Only the named entry changed, and only its status and date.
    const stored = new Map(App.page.ledger.entries.map((item) => [item.id, { ...item }]));
    for (const old of before.entries) {
      const expected = old.id === byAgent ? { ...old, status: "paid_out", closedOn: BELGRADE_TODAY } : old;
      assert.deepEqual(stored.get(old.id), expected);
    }
    assert.equal(stored.size, before.entries.length);
    // The totals moved by the entry's 4,500 RSD.
    const afterAgent = App.page.ledger.summary();
    assert.equal(receipt.result.summary.awaiting, before.state.ledger.summary.awaiting - 1);
    assert.equal(document.getElementById("ledger-paid").textContent, receipt.result.summary.paidOut);
    assert.equal(document.getElementById("ledger-awaiting").textContent, receipt.result.summary.moneyStillWithCarriers);
    assert.equal(document.getElementById("ledger-error").hidden, true);
    // The closed row has no status buttons left; the others keep theirs.
    assert.throws(DeskHarness.closeButton.bind(null, byAgent, "paid_out"), /shows no/);
    assert.ok(DeskHarness.closeButton(untouched, "returned"));
    // The page's own button on an entry alike.
    DeskHarness.clearFocus();
    document.getElementById("ledger-rows").dispatch("click", { target: DeskHarness.inside(DeskHarness.closeButton(byPage, "paid_out")) });
    assert.deepEqual(DeskHarness.focusedIds(), ["ledger-heading"]);
    const { id: agentId, reference: agentReference, ...agentFields } = App.page.ledger.entries.find((item) => item.id === byAgent);
    const { id: pageId, reference: pageReference, ...pageFields } = App.page.ledger.entries.find((item) => item.id === byPage);
    assert.deepEqual(pageFields, agentFields);
    assert.equal(App.page.ledger.summary().paidOutCodPara, afterAgent.paidOutCodPara + 450000);
  }

  /**
   * What the action bridge gives other agent sites carries nothing from the ledger:
   * no entry id, reference or total, even while the ledger has entries.
   */
  static async testBridgeSharesNoLedgerData() {
    const registry = await DeskHarness.registry();
    const references = ["Bridge private 7781", "Bridge private 7782"];
    for (const reference of references) {
      LedgerTest.recordParcel(reference);
    }
    const state = await DeskHarness.readState(registry);
    const ids = App.page.ledger.entries.map((item) => item.id);
    const shared = await DeskHarness.bridgeActions();
    const read = await shared.get(READ_ACTION).execute({});
    const quote = await shared.get(QUOTE_ACTION).execute(PARCEL_1_2KG);
    assert.deepEqual(Object.keys(read).sort(), ["carriers", "page", "pricesAsOf", "pricesAsOfHuman", "today", "todayHuman"]);
    // The bridge links to the page next to it, where the ledger stays.
    assert.equal(read.page, new URL("../index.html", import.meta.url).href);
    assert.deepEqual(read.carriers, state.carriers);
    assert.equal(read.pricesAsOf, state.pricesAsOf);
    assert.deepEqual(quote.results.map((line) => [line.carrierId, line.totalPara]), Object.entries(TOTALS_1_2KG));
    const words = [...DeskHarness.strings(read), ...DeskHarness.strings(quote)].join("\n");
    for (const secret of [...references, ...ids, state.ledger.summary.moneyStillWithCarriers]) {
      assert.ok(!words.includes(secret), `The bridge shares "${secret}" from the ledger.`);
    }
    assert.ok(!JSON.stringify(read).includes("ledger"));
    assert.ok(!JSON.stringify(quote).includes("ledger"));
  }

  /**
   * The ledger dates entries by the Belgrade calendar, the same day get_desk_state calls
   * today, also just after midnight in Belgrade, when UTC still has the day before.
   */
  static async testEntriesUseBelgradeDate() {
    const registry = await DeskHarness.registry();
    const id = LedgerTest.recordParcel("Midnight 1");
    assert.equal(App.page.closeEntry(id, "returned").ok, true);
    const state = await DeskHarness.readState(registry);
    assert.equal(state.today, BELGRADE_TODAY);
    const stored = App.page.ledger.entries.find((item) => item.id === id);
    assert.equal(stored.recordedOn, BELGRADE_TODAY);
    assert.equal(stored.closedOn, BELGRADE_TODAY);
    assert.ok(App.page.ledgerCsv().includes(`,returned,${BELGRADE_TODAY},${BELGRADE_TODAY}\n`));
  }

  /**
   * The page's own forms show the site's reason next to the field it is about.
   */
  static async testPageFormsShowRefusals() {
    const registry = await DeskHarness.registry();
    // A weight of 0 in the quote form.
    DeskHarness.clearFocus();
    DeskHarness.submitQuoteForm({ weight: "0", cod: "4500", destination: "address" });
    const quoteError = document.getElementById("quote-error");
    assert.equal(quoteError.hidden, false);
    assert.equal(quoteError.textContent, "Enter the parcel weight in kg, more than 0 and at most 100.");
    assert.equal(document.getElementById("q-weight").getAttribute("aria-invalid"), "true");
    assert.deepEqual(DeskHarness.focusedIds(), ["q-weight"]);
    // The next good submit clears the mark and the message.
    DeskHarness.submitQuoteForm({ weight: "1.2", cod: "4500", destination: "address" });
    assert.equal(document.getElementById("q-weight").getAttribute("aria-invalid"), null);
    assert.equal(quoteError.hidden, true);
    // An email as the reference in the record form.
    const before = await DeskHarness.records(registry);
    DeskHarness.clearFocus();
    DeskHarness.submitRecordForm("d_express", "buyer@example.com");
    const recordError = document.getElementById("record-error");
    assert.equal(recordError.hidden, false);
    assert.equal(recordError.textContent, "Use your order number, not the buyer's email or phone number: the ledger keeps no personal data.");
    assert.equal(document.getElementById("record-reference").getAttribute("aria-invalid"), "true");
    assert.deepEqual(DeskHarness.focusedIds(), ["record-reference"]);
    assert.equal(document.getElementById("record-dialog").open, true, "The record form closed after a refusal.");
    assert.deepEqual(await DeskHarness.records(registry), before);
    document.getElementById("record-dialog").close();
  }

  /**
   * A full ledger refuses record_parcel with the site's reason and opens no dialog. The
   * ledger is filled through the page's own operation, as recording 500 parcels would.
   */
  static async testFullLedgerRefusesRecord() {
    const loaded = await DeskHarness.load();
    const registry = await DeskHarness.registry();
    const ctx = DeskHarness.context(loaded, registry, new ScriptedModel([]), AssistantMount.review);
    const entry = await DeskHarness.tool(loaded, ctx, IRREVERSIBLE_ACTION);
    const args = { ...PARCEL_1_2KG, carrierId: "post_express", reference: "Order 9000", expectedTotalPara: TOTALS_1_2KG.post_express };
    // One place left: the call would still be accepted.
    let number = 0;
    while (App.page.ledger.entries.length < 499) {
      number += 1;
      LedgerTest.recordParcel(`Fill ${number}`);
    }
    assert.equal(App.page.checkRecord(args).ok, true);
    LedgerTest.recordParcel("Fill last");
    const before = await DeskHarness.records(registry);
    const reason = "This browser's ledger is full (500 entries). Export it first.";
    assert.equal(AssistantMount.dialogContent({ action: IRREVERSIBLE_ACTION, origin: BASE, effect: "irreversible", arguments: args }).refusal, reason);
    const { call, opened } = DeskHarness.withoutDialog(dispatchToolCall.bind(null, ctx, entry, args, null, []));
    assert.equal(opened, 0);
    await assert.rejects(call, {message: reason});
    assert.equal(App.page.recordShipment(args).reason, reason);
    assert.deepEqual(await DeskHarness.records(registry), before);
    // The read lists only the latest 20 entries, so the model's input stays small.
    assert.equal(before.state.ledger.latest.length, 20);
    assert.equal(before.state.ledger.latest[0].reference, "Fill last");
  }

  /**
   * Order numbers pass and phone numbers or emails are refused, in the ways Serbian sellers write them.
   */
  static testReferenceKeepsOrderNumbersAndRefusesContacts() {
    for (const reference of ["INV 2026 0042", "2026/12/0042", "Order 1042", "1000012345", "WEB-77 381", "0042 1234"]) {
      assert.equal(Ledger.checkReference(reference).ok, true, reference);
    }
    for (const reference of ["064 123 4567", "011/123-4567", "+381 64 1234567", "00381641234567", "381641234567", "Order 1042 064 123 4567", "tel 0641234567", "buyer@example.com"]) {
      assert.equal(Ledger.checkReference(reference).ok, false, reference);
    }
  }
}

test("close_ledger_entry needs confirmation and a decline changes nothing", LedgerTest.testCloseNeedsConfirmation);
test("the close dialog shows the entry the call names", LedgerTest.testCloseDialog);
test("a close the site would refuse opens no dialog", LedgerTest.testRefusedClosesOpenNoDialog);
test("an approved close stores the same record as the page's button", LedgerTest.testApprovedCloseMatchesThePageButton);
test("the bridge shares no ledger data", LedgerTest.testBridgeSharesNoLedgerData);
test("ledger entries use the Belgrade date", LedgerTest.testEntriesUseBelgradeDate);
test("the page's own forms show the site's refusals", LedgerTest.testPageFormsShowRefusals);
test("references keep order numbers and refuse phone numbers and emails", LedgerTest.testReferenceKeepsOrderNumbersAndRefusesContacts);
// This one fills the ledger for good, so it runs last.
test("a full ledger refuses record_parcel", LedgerTest.testFullLedgerRefusesRecord);
