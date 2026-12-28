// Registers the desk's operations with the agent runtime. agent-manifest.json loads this
// module through "actions.module"; the names in "actions.agentTools" become website_<name>.
// Every action wraps a method of the page object, so the assistant and the page's own
// forms follow one set of rules. Nothing here sends data anywhere.
import { App } from "./js/desk-page.js";
import { MAX_REFERENCE_LENGTH } from "./js/ledger.js";
import { TERMS, TERMS_TOPICS } from "./js/terms-panel.js";

/** Argument schemas shared by the quote and record actions. */
const PARCEL_PROPERTIES = {
  weightKg: { type: "number", minimum: 0.001, maximum: 100, description: "Real parcel weight in kg, from the visitor, e.g. 1.2." },
  codRsd: { type: "number", minimum: 0, maximum: 1000000, description: "Cash-on-delivery amount in RSD the buyer pays the courier. 0 for a prepaid parcel." },
  destination: { type: "string", enum: ["address", "parcel_locker", "post_office"], description: "Where the parcel goes." },
  lengthCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box length in cm. Give all three sides or none." },
  widthCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box width in cm." },
  heightCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box height in cm." },
};

/**
 * Describes the desk's operations as actions the agents can call.
 */
class SiteActions {
  /**
   * Register every site action with the runtime.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(SiteActions.readStateAction());
    actions.register(SiteActions.quoteAction());
    actions.register(SiteActions.codFeesAction());
    actions.register(SiteActions.showQuoteAction());
    actions.register(SiteActions.showTermsAction());
    actions.register(SiteActions.recordAction());
    actions.register(SiteActions.closeEntryAction());
  }

  /** The read action with today's date, the carriers, the shown quote and the ledger. */
  static readStateAction() {
    return {
      name: "get_desk_state",
      description: "Read today's date, the carriers and what each publishes (cash on delivery, parcel lockers, gaps), the date prices were retrieved, the comparison shown on the page, and the seller's ledger (money still with carriers, latest entries). Call it before answering about carriers, sources or the ledger, and again in each turn that needs it: the visitor can also use the page. It holds no fees: every amount, and the rule behind it, comes from website_quote_parcel, or website_cod_fees for cash-on-delivery fees alone.",
      effect: "read",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: () => App.page.getState(),
    };
  }

  /** The read action that prices one parcel with every carrier. */
  static quoteAction() {
    return {
      name: "quote_parcel",
      description: "Price one parcel with every carrier from their published price lists: shipping, cash-on-delivery fee, payout fee and total for each, cheapest first, with each rule and its source document, plus carriers that cannot take it and why. Changes nothing on the page. Ask for weight, cash-on-delivery amount and destination if missing; for cash-on-delivery fees alone, call website_cod_fees instead. Report amounts exactly as returned, never compute your own.",
      effect: "read",
      inputSchema: { type: "object", additionalProperties: false, required: ["weightKg", "codRsd", "destination"], properties: PARCEL_PROPERTIES },
      execute: (args) => App.page.quote(args),
    };
  }

  /** The read action with every carrier's cash-on-delivery fees on one amount, no parcel needed. */
  static codFeesAction() {
    return {
      name: "cod_fees",
      description: "Give every carrier's cash-on-delivery fee and payout fee on one amount, lowest first, with each rule and its source document, plus carriers that do not take it and why. These fees depend on the amount alone, so it needs no weight or destination: call it when the visitor asks only about cash-on-delivery fees. Changes nothing. Report amounts exactly as returned, never compute your own.",
      effect: "read",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["codRsd"],
        properties: { codRsd: { type: "number", minimum: 0.01, maximum: 1000000, description: "Cash-on-delivery amount in RSD the buyer pays the courier." } },
      },
      execute: (args) => App.page.codFees(args),
    };
  }

  /** The write action that shows a comparison on the page. */
  static showQuoteAction() {
    return {
      name: "show_quote_on_page",
      description: "Show the comparison for one parcel in the page's calculator and fill its form with the same values, replacing what the calculator showed. Call it only when the visitor asks to see it on the page. Returns the same result as website_quote_parcel.",
      effect: "write",
      inputSchema: { type: "object", additionalProperties: false, required: ["weightKg", "codRsd", "destination"], properties: PARCEL_PROPERTIES },
      execute: (args) => App.page.showQuote(args),
    };
  }

  /** The write action that shows one carrier's rule, word for word, next to the chat. */
  static showTermsAction() {
    return {
      name: "show_carrier_terms",
      description: "Show one carrier's rule from Pouzece Rules' open data in the card next to the chat: the summary and the exact wording from the carrier's documents, with the article and links. Call it only when the visitor asks about a carrier's terms, after carrier_rules has answered: once for each rule in its answer, with the same carrier and topic, so the visitor reads the wording there. Returns Pouzece Rules' English summary of the rule, its articles, documents and link, never the wording itself, which the visitor reads in the card. It reads Pouzece Rules only after the visitor allows carrier_rules on the consent card or chose Always allow; else ok false, card closed.",
      effect: "write",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["carrierId", "topic"],
        properties: {
          carrierId: { type: "string", enum: App.page.carrierIds(), description: "Carrier id." },
          topic: { type: "string", enum: [...TERMS_TOPICS], description: "Topic id, as Pouzece Rules names it." },
        },
      },
      execute: (args) => TERMS.show(args),
    };
  }

  /** The irreversible action that records a parcel in the ledger. */
  static recordAction() {
    return {
      name: "record_parcel",
      description: "Record one parcel in the seller's cash-on-delivery ledger in this browser. Entries cannot be deleted. First ask which carrier and the seller's own reference (an order number, never a buyer's name, email or phone). In the turn you call it, first call website_quote_parcel with the same parcel and wait for its result: pass that carrier's totalPara as expectedTotalPara. The browser asks the visitor to confirm. Returns the entry and the ledger totals, or ok false with the site's reason.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["carrierId", "weightKg", "codRsd", "destination", "reference", "expectedTotalPara"],
        properties: {
          carrierId: { type: "string", enum: App.page.carrierIds(), description: "Carrier id from website_quote_parcel." },
          ...PARCEL_PROPERTIES,
          reference: { type: "string", minLength: 1, maxLength: MAX_REFERENCE_LENGTH, description: "The seller's own reference, such as an order number." },
          expectedTotalPara: { type: "integer", minimum: 0, maximum: 100000000, description: "totalPara of this carrier from website_quote_parcel in this turn." },
        },
      },
      execute: (args) => App.page.recordShipment(args),
    };
  }

  /** The irreversible action that closes a ledger entry. */
  static closeEntryAction() {
    return {
      name: "close_ledger_entry",
      description: "Mark an awaiting ledger entry as paid_out (the carrier paid the collected money) or returned (the buyer refused or did not collect). Call it only when the visitor says so, with an entry id from website_get_desk_state. Closed entries cannot change again, so the browser asks the visitor to confirm. Returns the entry and the ledger totals.",
      effect: "irreversible",
      inputSchema: {
        type: "object",
        additionalProperties: false,
        required: ["id", "status"],
        properties: {
          id: { type: "string", minLength: 7, maxLength: 12, description: "Entry id such as PD-0001, from website_get_desk_state." },
          status: { type: "string", enum: ["paid_out", "returned"], description: "What happened to the parcel's money." },
        },
      },
      execute: (args) => App.page.closeEntry(args.id, args.status),
    };
  }
}

// The runtime calls the module's registerActions export.
export const registerActions = SiteActions.registerActions;
