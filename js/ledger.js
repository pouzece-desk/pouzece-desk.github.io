// The seller's cash-on-delivery ledger: one entry per parcel sent with pouzece, kept in this
// browser only. Entries are append-only by design, like a cash book: an entry cannot be
// edited or deleted, only moved forward from "awaiting" to "paid_out" or "returned".
import { belgradeToday } from "./format.js";

/** Statuses an entry can have, in the only order they can move. */
export const LEDGER_STATUSES = Object.freeze(["awaiting", "paid_out", "returned"]);

/** Longest seller reference, such as an order number from their shop. */
export const MAX_REFERENCE_LENGTH = 40;

/** Most entries one browser keeps, so the page and the agent's reads stay small. */
export const MAX_ENTRIES = 500;

/**
 * An in-memory ledger with an optional storage back end (localStorage in the browser).
 */
export class Ledger {
  /**
   * :param storage: An object with getItem/setItem, or null to keep entries in memory only.
   * :param key: The storage key.
   */
  constructor(storage, key = "pouzece-desk.ledger.v1") {
    this.storage = storage;
    this.key = key;
    this.entries = [];
    this.nextNumber = 1;
    this.load();
  }

  /** Read saved entries; a broken or foreign value is ignored, never trusted. */
  load() {
    if (!this.storage) {
      return;
    }
    let saved = null;
    try {
      saved = JSON.parse(this.storage.getItem(this.key) || "null");
    } catch {
      saved = null;
    }
    if (!saved || !Array.isArray(saved.entries)) {
      return;
    }
    this.entries = saved.entries.filter(Ledger.isEntry).slice(0, MAX_ENTRIES);
    this.nextNumber = Number.isInteger(saved.nextNumber) && saved.nextNumber > this.entries.length ? saved.nextNumber : this.entries.length + 1;
  }

  /** Save entries, if there is storage. */
  save() {
    if (this.storage) {
      this.storage.setItem(this.key, JSON.stringify({ entries: this.entries, nextNumber: this.nextNumber }));
    }
  }

  /**
   * Tell whether a saved value has the shape of an entry.
   *
   * :param value: Any parsed value.
   * :return: True for a well-formed entry.
   */
  static isEntry(value) {
    return Boolean(value)
      && typeof value.id === "string"
      && typeof value.carrierId === "string"
      && Number.isInteger(value.codPara)
      && Number.isInteger(value.totalPara)
      && LEDGER_STATUSES.includes(value.status);
  }

  /**
   * Tell whether text holds something written like a phone number.
   *
   * A run of digits, spaces, dots, slashes and dashes counts as a phone number when it starts
   * the way numbers are dialled: "+", "00", a Serbian trunk "0" with at least 9 digits
   * (011 123 4567, 064 123 4567), or the country code 381 with at least 11 digits.
   * Order numbers such as "INV 2026 0042" or "2026/12/0042" start with another digit and pass;
   * an order number that itself starts with 0 and has 9 or more digits is refused as phone-like.
   *
   * :param value: Normalised reference text.
   * :return: True when the text holds a phone-like run.
   */
  static looksLikePhone(value) {
    const runs = value.match(/\+?\d[\d\s./-]*\d/g) ?? [];
    // A phone number can follow an order number in the same run ("1042 064 123 4567"),
    // so each group start inside a run is tried as the start of a number.
    const starts = runs.flatMap((run) => {
      const groups = run.split(/[\s./-]+/);
      return groups.map((_, index) => groups.slice(index).join(" "));
    });
    return starts.some((run) => {
      const digits = run.replace(/\D/g, "");
      if (run.startsWith("+")) {
        return digits.length >= 8;
      }
      if (digits.startsWith("00")) {
        return digits.length >= 10;
      }
      if (digits.startsWith("381")) {
        return digits.length >= 11;
      }
      return digits.startsWith("0") && digits.length >= 9;
    });
  }

  /**
   * Normalise a seller reference.
   *
   * :param reference: Free text from the seller, such as "Order 1042".
   * :return: {ok: true, value} or {ok: false, reason, field}.
   */
  static checkReference(reference) {
    const value = String(reference ?? "").trim().replace(/\s+/g, " ");
    if (!value) {
      return { ok: false, field: "reference", reason: "Add your own reference for this parcel, such as your order number." };
    }
    if (value.length > MAX_REFERENCE_LENGTH) {
      return { ok: false, field: "reference", reason: `Keep the reference to ${MAX_REFERENCE_LENGTH} characters.` };
    }
    if (value.includes("@") || Ledger.looksLikePhone(value)) {
      return { ok: false, field: "reference", reason: "Use your order number, not the buyer's email or phone number: the ledger keeps no personal data." };
    }
    return { ok: true, value };
  }

  /**
   * Tell whether a new entry can be added: the read-only check the irreversible action runs first.
   *
   * :param reference: The seller's reference.
   * :return: {ok: true, reference} or {ok: false, reason, field}.
   */
  checkAppend(reference) {
    if (this.entries.length >= MAX_ENTRIES) {
      return { ok: false, field: "reference", reason: `This browser's ledger is full (${MAX_ENTRIES} entries). Export it first.` };
    }
    const checked = Ledger.checkReference(reference);
    if (!checked.ok) {
      return checked;
    }
    if (this.entries.some((entry) => entry.reference.toLowerCase() === checked.value.toLowerCase())) {
      return { ok: false, field: "reference", reason: `The ledger already has a parcel with the reference "${checked.value}".` };
    }
    return { ok: true, reference: checked.value };
  }

  /**
   * Append one entry. The caller has already priced the parcel.
   *
   * :param fields: {reference, carrierId, carrierName, destination, timing, chargeableKg, codPara, shippingPara, codFeePara, payoutFeePara, totalPara}.
   * :param now: The current Date.
   * :return: The new entry, or {ok: false, reason, field}.
   */
  append(fields, now) {
    const checked = this.checkAppend(fields.reference);
    if (!checked.ok) {
      return checked;
    }
    const entry = {
      id: `PD-${String(this.nextNumber).padStart(4, "0")}`,
      reference: checked.reference,
      carrierId: fields.carrierId,
      carrierName: fields.carrierName,
      destination: fields.destination,
      timing: fields.timing,
      chargeableKg: fields.chargeableKg,
      codPara: fields.codPara,
      shippingPara: fields.shippingPara,
      codFeePara: fields.codFeePara,
      payoutFeePara: fields.payoutFeePara,
      totalPara: fields.totalPara,
      status: "awaiting",
      recordedOn: belgradeToday(now),
      closedOn: null,
    };
    this.entries.push(entry);
    this.nextNumber += 1;
    this.save();
    return { ...entry };
  }

  /**
   * Close an awaiting entry as paid out or returned. Closed entries never change again.
   *
   * :param id: The entry id, such as "PD-0003".
   * :param status: "paid_out" or "returned".
   * :param now: The current Date.
   * :return: The updated entry, or {ok: false, reason, field}.
   */
  close(id, status, now) {
    const entry = this.entries.find((item) => item.id === id);
    if (!entry) {
      return { ok: false, field: "id", reason: `There is no ledger entry ${id}.` };
    }
    if (status !== "paid_out" && status !== "returned") {
      return { ok: false, field: "status", reason: "An entry can only be marked paid_out or returned." };
    }
    if (entry.status !== "awaiting") {
      return { ok: false, field: "status", reason: `${id} is already ${entry.status.replace("_", " ")} and cannot change.` };
    }
    entry.status = status;
    entry.closedOn = belgradeToday(now);
    this.save();
    return { ...entry };
  }

  /**
   * Totals the seller cares about: money still with carriers, and fees spent.
   *
   * :return: {count, awaitingCount, awaitingCodPara, paidOutCodPara, returnedCount, feesPara, byCarrier}.
   */
  summary() {
    const byCarrier = {};
    let awaitingCodPara = 0;
    let paidOutCodPara = 0;
    let feesPara = 0;
    let awaitingCount = 0;
    let returnedCount = 0;
    for (const entry of this.entries) {
      feesPara += entry.totalPara;
      const carrier = byCarrier[entry.carrierId] || { carrierName: entry.carrierName, awaitingCount: 0, awaitingCodPara: 0 };
      if (entry.status === "awaiting") {
        awaitingCount += 1;
        awaitingCodPara += entry.codPara;
        carrier.awaitingCount += 1;
        carrier.awaitingCodPara += entry.codPara;
      } else if (entry.status === "paid_out") {
        paidOutCodPara += entry.codPara;
      } else {
        returnedCount += 1;
      }
      byCarrier[entry.carrierId] = carrier;
    }
    return { count: this.entries.length, awaitingCount, awaitingCodPara, paidOutCodPara, returnedCount, feesPara, byCarrier };
  }

  /**
   * Copies of all entries, newest first.
   *
   * :return: A list of plain entry objects.
   */
  list() {
    return this.entries.map((entry) => ({ ...entry })).reverse();
  }
}
