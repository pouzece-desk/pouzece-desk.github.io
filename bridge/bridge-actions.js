// The actions this site shares with other agent sites, through its action bridge.
// The build names this file in bridge/agent-manifest.json. When another site's assistant
// calls this site, the bridge loads it in a hidden frame on this site's origin, which has
// no page. Only the names in the manifest's "actions.agentTools" reach a partner's agents.
//
// Both reads return only public data: the carriers' published price lists and what the
// page itself shows. They never read the visitor's ledger, which stays on the page.
import { quoteParcel, carrierOverview } from "../js/quote-service.js";
import { SNAPSHOT } from "../data/carriers.js";
import { belgradeToday, humanDate } from "../js/format.js";

/**
 * Shares the desk's public reads with every agent site that calls its network.
 */
class BridgeActions {
  /** Every site on the web: both reads return only published, public prices and rules. */
  static EVERY_SITE = ["*"];

  /** The parcel fields, the same as the page's own quote_parcel. */
  static PARCEL_PROPERTIES = {
    weightKg: { type: "number", minimum: 0.001, maximum: 100, description: "Real parcel weight in kg, e.g. 1.2." },
    codRsd: { type: "number", minimum: 0, maximum: 1000000, description: "Cash-on-delivery amount in RSD the buyer pays the courier. 0 for a prepaid parcel." },
    destination: { type: "string", enum: ["address", "parcel_locker", "post_office"], description: "Where the parcel goes." },
    lengthCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box length in cm. Give all three sides or none." },
    widthCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box width in cm." },
    heightCm: { type: "number", minimum: 0.1, maximum: 300, description: "Box height in cm." },
  };

  /**
   * Register the shared reads.
   *
   * :param actions: The runtime registry facade with a register(definition) method.
   */
  static registerActions(actions) {
    actions.register(BridgeActions.readStateAction());
    actions.register(BridgeActions.quoteAction());
  }

  /** The shared read of the carriers and the date of the prices. */
  static readStateAction() {
    return {
      name: "get_desk_state",
      description: "Read today's date, the carriers and what each publishes (cash on delivery, parcel lockers, gaps) and the date prices were retrieved. Changes nothing. Call it before answering about carriers or sources.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
      execute: BridgeActions.readState,
    };
  }

  /**
   * The carriers and dates, without any visitor data.
   *
   * :return: Plain JSON.
   */
  static readState() {
    const today = belgradeToday(new Date());
    return {
      today,
      todayHuman: humanDate(today),
      pricesAsOf: SNAPSHOT.retrieved,
      pricesAsOfHuman: humanDate(SNAPSHOT.retrieved),
      carriers: carrierOverview(),
      page: new URL("../index.html", import.meta.url).href,
    };
  }

  /** The shared read that prices one parcel with every carrier. */
  static quoteAction() {
    return {
      name: "quote_parcel",
      description: "Price one parcel with every carrier from their published price lists: shipping, cash-on-delivery fee, payout fee and total for each, cheapest first, with each rule and its source document, plus carriers that cannot take it and why. Changes nothing. Report amounts exactly as returned.",
      effect: "read",
      availability: "bridge",
      callerOrigins: BridgeActions.EVERY_SITE,
      inputSchema: { type: "object", additionalProperties: false, required: ["weightKg", "codRsd", "destination"], properties: BridgeActions.PARCEL_PROPERTIES },
      execute: (args) => quoteParcel(args),
    };
  }
}

// The bridge calls the module's registerActions export.
export const registerActions = BridgeActions.registerActions;
