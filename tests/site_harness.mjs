// Shared setup and helpers for the agentified desk's tests. Each *.test.mjs file imports
// this module once and runs in its own process, so each file has its own page.
// Never import a .test.mjs file from here: its tests would run again.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { ActionRegistry } from "../runtime/actions.js";
import { TIMINGS, ROUTES } from "../js/pricing.js";
import { AgentNetwork } from "../runtime/kernel.js";
import { buildToolTable } from "../runtime/runner.js";
import { TraceBus } from "../runtime/trace.js";
import { StubDialog } from "./stub_dialog.mjs";
import { StubDocument } from "./stub_document.mjs";
import { StubElement } from "./stub_element.mjs";
import { StubOption } from "./stub_option.mjs";

export const NETWORK_NAME = "pouzece_desk";
export const READ_ACTION = "get_desk_state";
export const QUOTE_ACTION = "quote_parcel";
export const COD_FEES_ACTION = "cod_fees";
export const WRITE_ACTION = "show_quote_on_page";
export const IRREVERSIBLE_ACTION = "record_parcel";
export const CLOSE_ACTION = "close_ledger_entry";
// The page's address in these tests. The DOM stand-in below uses it too: site.js gives
// its own dialog only to actions from the page's origin.
export const BASE = "http://localhost:8080";
// Most characters one model call may send: the system prompt and every tool definition.
// The visitor pays for both on every call (references/network_design.md).
export const CALL_BUDGET = 16000;

// The desk's clock. 23:30 UTC on 27 Dec 2026 is 00:30 on 28 Dec in Belgrade (UTC+1 in
// winter), so a date taken in UTC instead of Belgrade time shows up as the day before.
export const NOW = new Date("2026-12-27T23:30:00Z");
export const BELGRADE_TODAY = "2026-12-28";

// Amounts worked out by hand from data/carriers.json, in para (1 RSD = 100 para).
// A parcel of 1.2 kg to the buyer's address with 4,500 RSD cash on delivery:
//   Post Express: band up to 2 kg 500 + COD fee 67 fixed + payout 50 (tier up to 5,000) = 617
//   D Express:    band up to 2 kg 600 + 1.5% of 4,500 = 67.50, below the minimum 180 -> 180 = 780
//   AKS:          band up to 2 kg 600 + 0.2% of 4,500 = 9 + payout 1.5% = 67.50, below 202 -> 202 = 811
//   BEX:          band up to 2 kg 660 + 1.5% = 67.50, below the minimum 180 -> 180 = 840
//   City Express: band up to 2 kg 715 + COD fee 216 (tier up to 10,000) = 931
export const PARCEL_1_2KG = Object.freeze({ weightKg: 1.2, codRsd: 4500, destination: "address" });
export const TOTALS_1_2KG = Object.freeze({
  post_express: 61700,
  d_express: 78000,
  aks: 81100,
  bex: 84000,
  city_express: 93100,
});
// D Express to a parcel locker, 1 kg in a 30 x 20 x 20 cm box, 12,000 RSD cash on delivery:
//   volumetric 30 x 20 x 20 / 4000 = 3 kg, more than the real 1 kg, so 3 kg is charged;
//   locker band up to 5 kg 924; the box fits the 29 x 44 x 47 compartment;
//   COD fee 1.5% of 12,000 = 180, exactly the minimum 180; no payout fee published.
//   Total 924 + 180 = 1,104 RSD.
export const D_EXPRESS_LOCKER_TOTAL = 110400;
// BEX to an address, 2.5 kg, prepaid: band up to 5 kg 808 RSD, no fees. Total 808 RSD.
export const BEX_PREPAID_TOTAL = 80800;

// Page scripts touch the DOM when they load, so give them a stand-in first.
// It knows the ids in index.html, so a mistyped id fails instead of passing silently.
globalThis.document = StubDocument.fromHtml(await readFile(new URL("../index.html", import.meta.url), "utf8"), `${BASE}/`);
// Node has no Option, which pages use to build select options.
globalThis.Option = StubOption;
// The record form lives in a <dialog> in index.html. The stand-in makes plain elements
// for ids, so give this id a dialog the page's handlers can open and close.
document.elements.set("record-dialog", new StubDialog());
// Pin the desk's clock before any test reads the date. App.page is built when its module
// loads, and its clock is a field the page reads on each call.
const { App } = await import("../js/desk-page.js");
App.page.clock = () => new Date(NOW);
const { registerActions } = await import("../site-actions.js");
// site.js boots the runtime only in a browser. Here it gives the dialog's words.
const { AssistantMount } = await import("../site.js");
// The page's own handlers: the forms and buttons a visitor uses. It draws the page on load.
await import("../js/app.js");

export { App, AssistantMount, StubElement };

/**
 * Builds the runtime objects the browser would build, for the desk's tests.
 */
export class DeskHarness {
  /**
   * Read the published network and manifest.
   *
   * :return: An object with config, manifest and network.
   */
  static async load() {
    const config = JSON.parse(await readFile(new URL(`../${NETWORK_NAME}.network.json`, import.meta.url), "utf8"));
    const manifest = JSON.parse(await readFile(new URL("../agent-manifest.json", import.meta.url), "utf8"));
    return {
      config: config,
      manifest: manifest,
      network: new AgentNetwork(config, NETWORK_NAME),
    };
  }

  /**
   * Return the scope the site's actions are registered under.
   *
   * :return: The base and network name.
   */
  static scope() {
    return {
      base: BASE,
      network: NETWORK_NAME,
    };
  }

  /**
   * Create a registry with the site's actions registered.
   *
   * :return: The action registry.
   */
  static async registry() {
    const registry = new ActionRegistry();
    await registerActions({
      register: registry.register.bind(registry, DeskHarness.scope()),
    });
    return registry;
  }

  /**
   * Build the runner context the engine would pass to runAgent.
   *
   * :param loaded: The result of load().
   * :param registry: The action registry.
   * :param model: The scripted model.
   * :param confirm: The confirmation callback, or undefined to leave it out.
   * :return: The runner context.
   */
  static context(loaded, registry, model, confirm) {
    return {
      network: loaded.network,
      manifest: loaded.manifest,
      actions: registry,
      baseOrigin: BASE,
      displayOrigin: new URL(BASE).host,
      trace: new TraceBus(),
      isTop: true,
      frontMan: loaded.network.findFrontMan(),
      history: [],
      llm: model,
      confirmWebsiteActions: confirm,
    };
  }

  /**
   * Find the front agent's tool for a website action.
   *
   * :param loaded: The result of load().
   * :param ctx: The runner context from context().
   * :param name: The action name, without "website_".
   * :return: The tool entry, or undefined when the front agent is not offered it.
   */
  static async tool(loaded, ctx, name) {
    const spec = loaded.network.getAgentSpec(loaded.network.findFrontMan());
    const table = await buildToolTable(ctx, spec, [], null);
    return table.toolByName.get(`website_${name}`);
  }

  /**
   * Run one action directly, approving any confirmation, and return its result.
   *
   * :param registry: The action registry.
   * :param name: The action name.
   * :param args: The arguments.
   * :return: The action's result.
   */
  static async run(registry, name, args) {
    const plan = registry.prepare({
      kind: "action",
      action: DeskHarness.ref(registry, name),
      arguments: args,
    });
    const receipts = await registry.execute(plan, DeskHarness.approve, `test-${name}`);
    assert.equal(receipts[0].status, "succeeded", receipts[0].error);
    return receipts[0].result;
  }

  /**
   * Run the read action directly and return its result.
   *
   * :param registry: The action registry.
   * :return: The page state.
   */
  static async readState(registry) {
    return DeskHarness.run(registry, READ_ACTION, {});
  }

  /**
   * Everything the desk keeps: the state the assistant reads and every stored entry,
   * since the state lists only the latest 20 entries.
   *
   * :param registry: The action registry.
   * :return: The state and a copy of every entry.
   */
  static async records(registry) {
    return {
      state: await DeskHarness.readState(registry),
      entries: App.page.ledger.entries.map(DeskHarness.copy),
      csv: App.page.ledgerCsv(),
    };
  }

  /**
   * Copy a plain object.
   *
   * :param value: The object.
   * :return: A shallow copy.
   */
  static copy(value) {
    return { ...value };
  }

  /**
   * Find an action's reference by name.
   *
   * :param registry: The action registry.
   * :param name: The action name.
   * :return: The action reference.
   * :raises Error: When no action with that name is registered.
   */
  static ref(registry, name) {
    for (const entry of registry.catalog(DeskHarness.scope())) {
      if (entry.name === name) {
        return entry.ref;
      }
    }
    throw new Error(`Action ${name} is not registered.`);
  }

  /**
   * Approve every confirmation.
   *
   * :return: True.
   */
  static async approve() {
    return true;
  }

  /**
   * Decline every confirmation, as a visitor pressing the decline button would.
   *
   * :return: False.
   */
  static async decline() {
    return false;
  }

  /**
   * The actions the runtime's own dialog was asked about, newest last.
   */
  static runtimeReviews = [];

  /**
   * Stand in for the runtime's own dialog: note the actions and decline them.
   *
   * :param items: The actions waiting for confirmation.
   * :return: False.
   */
  static async recordRuntimeReview(items) {
    DeskHarness.runtimeReviews.push(items);
    return false;
  }

  /**
   * Open the dialog through review() and press the button with this label, or Escape
   * when the label is null. First check that focus starts on the title, which Enter
   * cannot activate.
   *
   * :param item: The action waiting for confirmation.
   * :param label: The button's label, or null for Escape.
   * :return: A promise of the answer review() gives.
   * :raises Error: When the dialog has no button with that label.
   */
  static answerDialog(item, label) {
    const answer = AssistantMount.review([item]);
    const dialog = document.body.children.at(-1);
    assert.equal(dialog?.open, true, "review() did not open the dialog in site.js.");
    const title = dialog.children[0];
    assert.equal(title.textContent, AssistantMount.DIALOGS[item.action].title);
    assert.equal(title.autofocus, true);
    assert.equal(title.tabIndex, -1);
    if (label === null) {
      dialog.pressEscape();
      return answer;
    }
    for (const button of dialog.querySelectorAll("button")) {
      if (button.textContent === label) {
        button.dispatch("click");
        return answer;
      }
    }
    throw new Error(`The dialog has no "${label}" button.`);
  }

  /**
   * Run a review() that must open no dialog, closing any dialog that opens so the test
   * fails instead of waiting for an answer.
   *
   * :param start: A function that starts the call and returns its promise.
   * :return: The call's promise and the number of dialogs that opened.
   */
  static withoutDialog(start) {
    const dialogs = document.body.children.length;
    const call = start();
    const opened = document.body.children.length - dialogs;
    if (opened) {
      document.body.children.at(-1).close();
    }
    return { call, opened };
  }

  /**
   * Forget which page elements were focused, so a test can see what one call focuses.
   */
  static clearFocus() {
    for (const element of document.elements.values()) {
      element.focused = false;
    }
  }

  /**
   * List the page elements that page code focused since clearFocus().
   *
   * :return: Their ids.
   */
  static focusedIds() {
    const ids = [];
    for (const [id, element] of document.elements) {
      if (element.focused) {
        ids.push(id);
      }
    }
    return ids;
  }

  /**
   * List the actions the site's bridge shares with other agent sites, by name.
   *
   * :return: A map of name to definition.
   */
  static async bridgeActions() {
    const byName = new Map();
    const bridge = JSON.parse(await readFile(new URL("../bridge/agent-manifest.json", import.meta.url), "utf8"));
    const module = (bridge.actions || {}).module;
    if (!module) {
      return byName;
    }
    const loaded = await import(new URL(`../bridge/${module}`, import.meta.url).href);
    const definitions = [];
    await loaded.registerActions({register: definitions.push.bind(definitions)});
    for (const definition of definitions) {
      byName.set(definition.name, definition);
    }
    return byName;
  }

  /**
   * Show an error message in a page box, as the page's handlers do after a refusal.
   *
   * :param id: The box's id.
   * :param text: The message.
   */
  static showPageError(id, text) {
    const box = document.getElementById(id);
    box.textContent = text;
    box.hidden = false;
  }

  /**
   * Fill the page's quote form as a visitor types, and submit it.
   *
   * :param values: {weight, cod, destination, length, width, height} as typed text.
   */
  static submitQuoteForm(values) {
    document.getElementById("q-weight").value = values.weight;
    document.getElementById("q-cod").value = values.cod;
    document.getElementById("q-length").value = values.length || "";
    document.getElementById("q-width").value = values.width || "";
    document.getElementById("q-height").value = values.height || "";
    for (const id of ["address", "parcel_locker", "post_office"]) {
      document.getElementById(`q-dest-${id}`).checked = id === values.destination;
    }
    // The delivery time and route, next day and none unless the test says otherwise.
    for (const id of TIMINGS) {
      document.getElementById(`q-timing-${id}`).checked = id === (values.timing || "next_day");
    }
    for (const id of ROUTES) {
      document.getElementById(`q-route-${id}`).checked = id === values.route;
    }
    // The stand-in cannot search the page, so give it the ticked radio and the fields
    // the handler clears its earlier marks from.
    const radio = document.getElementById(`q-dest-${values.destination}`);
    radio.value = values.destination;
    document.provide("input[name='destination']:checked", [radio]);
    const marked = [];
    for (const id of ["q-weight", "q-cod", "q-length", "q-width", "q-height", "q-dest-address"]) {
      if (document.getElementById(id).getAttribute("aria-invalid") !== null) {
        marked.push(document.getElementById(id));
      }
    }
    document.provide("#quote-form [aria-invalid]", marked);
    document.getElementById("quote-form").dispatch("submit");
  }

  /**
   * Find the "Record in ledger" button the comparison shows for one carrier.
   *
   * :param carrierId: The carrier's id.
   * :return: The button.
   * :raises Error: When the comparison shows no such button.
   */
  static recordButton(carrierId) {
    for (const list of document.getElementById("quote-results").children) {
      for (const item of list.children || []) {
        if (item.dataset && item.dataset.carrier === carrierId) {
          for (const child of item.children) {
            if (child.tag === "button") {
              return child;
            }
          }
        }
      }
    }
    throw new Error(`The comparison shows no Record button for ${carrierId}.`);
  }

  /**
   * Press "Record in ledger" for a carrier, type a reference and submit the record form,
   * as a visitor does on the page.
   *
   * :param carrierId: The carrier's id.
   * :param reference: The text typed into the reference field.
   */
  static submitRecordForm(carrierId, reference) {
    const button = DeskHarness.recordButton(carrierId);
    document.getElementById("quote-results").dispatch("click", { target: DeskHarness.inside(button) });
    assert.equal(document.getElementById("record-dialog").open, true, "Record in ledger did not open the record form.");
    document.getElementById("record-reference").value = reference;
    document.getElementById("record-form").dispatch("submit");
  }

  /**
   * Find the status button a ledger row shows.
   *
   * :param id: The entry id.
   * :param status: "paid_out" or "returned".
   * :return: The button.
   * :raises Error: When the ledger shows no such button.
   */
  static closeButton(id, status) {
    for (const row of document.getElementById("ledger-rows").children) {
      for (const cell of row.children) {
        for (const child of cell.children) {
          if (child.dataset && child.dataset.entry === id && child.dataset.close === status) {
            return child;
          }
        }
      }
    }
    throw new Error(`The ledger shows no ${status} button for ${id}.`);
  }

  /**
   * Give a click target whose closest() finds the button it sits in, as a click on the
   * button's text would in a browser.
   *
   * :param button: The button.
   * :return: The click target.
   */
  static inside(button) {
    return { closest: DeskHarness.closestButton.bind(null, button) };
  }

  /**
   * Stand in for Element.closest() on a button's text.
   *
   * :param button: The button the text sits in.
   * :param selector: The selector the page asks about.
   * :return: The button, for the selectors the page's click handlers use.
   */
  static closestButton(button, selector) {
    if (selector === "button.record-open") {
      return button.className.split(" ").includes("record-open") ? button : null;
    }
    if (selector === "button[data-close]") {
      return button.dataset.close ? button : null;
    }
    throw new Error(`The click stand-in cannot match "${selector}".`);
  }

  /**
   * Every string value in a result, at any depth.
   *
   * :param value: Plain JSON.
   * :return: The strings.
   */
  static strings(value) {
    if (typeof value === "string") {
      return [value];
    }
    if (Array.isArray(value)) {
      return value.flatMap(DeskHarness.strings);
    }
    if (value && typeof value === "object") {
      return Object.values(value).flatMap(DeskHarness.strings);
    }
    return [];
  }
}
