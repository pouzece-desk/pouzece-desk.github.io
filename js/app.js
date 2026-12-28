// Wires the page's own forms and buttons to the page object. Focus moves and form resets
// live here, never in the operations, because the assistant calls the same operations.
import { App, DeskPage } from "./desk-page.js";
import { TIMINGS, ROUTES } from "./pricing.js";

/**
 * Event handlers for the visitor's own use of the page.
 */
class PageHandlers {
  /** Attach every handler and draw the page. */
  static start() {
    const page = App.page;
    page.renderAll();
    document.getElementById("quote-form").addEventListener("submit", PageHandlers.onQuote);
    for (const id of TIMINGS) {
      document.getElementById(`q-timing-${id}`).addEventListener("change", () => page.syncDeliveryFields());
    }
    page.syncDeliveryFields();
    document.getElementById("quote-results").addEventListener("click", PageHandlers.onResultsClick);
    document.getElementById("record-form").addEventListener("submit", PageHandlers.onRecord);
    document.getElementById("record-cancel").addEventListener("click", PageHandlers.closeRecordDialog);
    document.getElementById("ledger-rows").addEventListener("click", PageHandlers.onLedgerClick);
    document.getElementById("ledger-export").addEventListener("click", PageHandlers.onExport);
  }

  /**
   * Read the quote form into a request.
   *
   * :return: The request fields as the page object takes them.
   */
  static formRequest() {
    const value = (id) => document.getElementById(id).value.trim();
    const checked = document.querySelector("input[name='destination']:checked");
    return {
      timing: DeskPage.checkedValue("q-timing", TIMINGS),
      route: DeskPage.checkedValue("q-route", ROUTES),
      weightKg: value("q-weight"),
      codRsd: value("q-cod") || 0,
      destination: checked ? checked.value : "",
      lengthCm: value("q-length"),
      widthCm: value("q-width"),
      heightCm: value("q-height"),
    };
  }

  /**
   * Show a refusal next to the form field it is about.
   *
   * :param boxId: The id of the error box.
   * :param result: {reason, field}.
   * :param fieldIds: Map from result field names to input ids.
   */
  static showError(boxId, result, fieldIds) {
    const box = document.getElementById(boxId);
    box.textContent = result.reason;
    box.hidden = false;
    const input = fieldIds[result.field] ? document.getElementById(fieldIds[result.field]) : null;
    if (input) {
      input.setAttribute("aria-invalid", "true");
      input.focus();
    }
  }

  /** Submit of the quote form. */
  static onQuote(event) {
    event.preventDefault();
    for (const input of document.querySelectorAll("#quote-form [aria-invalid]")) {
      input.removeAttribute("aria-invalid");
    }
    const result = App.page.showQuote(PageHandlers.formRequest());
    if (!result.ok) {
      PageHandlers.showError("quote-error", result, {
        weightKg: "q-weight", codRsd: "q-cod", destination: "q-dest-address",
        timing: "q-timing-next_day", route: "q-route-same_belgrade",
        lengthCm: "q-length", widthCm: "q-width", heightCm: "q-height",
      });
      return;
    }
    document.getElementById("quote-results").focus();
  }

  /** A click inside the comparison: open the record dialog for one carrier. */
  static onResultsClick(event) {
    const button = event.target.closest("button.record-open");
    if (!button || !App.page.lastQuote) {
      return;
    }
    const dialog = document.getElementById("record-dialog");
    const line = App.page.lastQuote.results.find((item) => item.carrierId === button.dataset.carrier);
    dialog.dataset.carrier = button.dataset.carrier;
    dialog.dataset.total = button.dataset.total;
    document.getElementById("record-summary").textContent = `${line.carrier} · ${line.delivery.timingLabel} · ${line.total} in charges`;
    document.getElementById("record-error").hidden = true;
    document.getElementById("record-reference").value = "";
    dialog.showModal();
    document.getElementById("record-reference").focus();
  }

  /** Submit of the record dialog: the page's own irreversible operation. */
  static onRecord(event) {
    event.preventDefault();
    const dialog = document.getElementById("record-dialog");
    const request = App.page.lastQuote.request;
    const result = App.page.recordShipment({
      carrierId: dialog.dataset.carrier,
      destination: request.destination,
      timing: request.timing,
      route: request.route,
      weightKg: request.weightKg,
      codRsd: request.codRsd,
      lengthCm: request.dimsCm ? request.dimsCm[0] : undefined,
      widthCm: request.dimsCm ? request.dimsCm[1] : undefined,
      heightCm: request.dimsCm ? request.dimsCm[2] : undefined,
      reference: document.getElementById("record-reference").value,
      expectedTotalPara: Number(dialog.dataset.total),
    });
    if (!result.ok) {
      PageHandlers.showError("record-error", result, { reference: "record-reference" });
      return;
    }
    dialog.close();
    document.getElementById("ledger-heading").focus();
  }

  /** Close the record dialog without recording. */
  static closeRecordDialog() {
    document.getElementById("record-dialog").close();
  }

  /** A click on a ledger row's status button. */
  static onLedgerClick(event) {
    const button = event.target.closest("button[data-close]");
    if (!button) {
      return;
    }
    const result = App.page.closeEntry(button.dataset.entry, button.dataset.close);
    if (!result.ok) {
      PageHandlers.showError("ledger-error", result, {});
      return;
    }
    document.getElementById("ledger-heading").focus();
  }

  /** Download the ledger as CSV. */
  static onExport() {
    const blob = new Blob([App.page.ledgerCsv()], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = "pouzece-ledger.csv";
    link.click();
    setTimeout(URL.revokeObjectURL.bind(URL, link.href), 1000);
  }
}

PageHandlers.start();
