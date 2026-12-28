// Mounts the assistant inside the existing page. Load it with:
//   <script type="module" src="site.js"></script>
// The page needs the mount markup from assistant-section.html.
import { App } from "./js/desk-page.js";
import { CarrierTerms, TERMS } from "./js/terms-panel.js";
import { ScriptRepair } from "./js/script-repair.js";
import { SOURCES } from "./data/carriers.js";

/**
 * Boots the browser runtime in the page's assistant section.
 *
 * It points the runtime at this folder, so the manifest, network and actions load from
 * the same place as the page. Before each irreversible action, it shows its own
 * confirmation dialog, written for the visitor.
 */
export class AssistantMount {
  /**
   * The first chat message once the visitor has a key: what the assistant can do here.
   */
  static GREETING = "Tell me about a parcel: weight, the cash-on-delivery amount and where it goes. I will compare carriers from their published price lists, with a source for every number, and can record it in your ledger.";

  /**
   * The confirmation dialog's words for each irreversible action. Name each button after
   * what it does, so that "Cancel" never has two meanings. With no irreversible action,
   * leave this empty.
   */
  static DIALOGS = {
    "record_parcel": {
      title: "Record this parcel in your ledger?",
      sentence: "The entry is kept in this browser and cannot be deleted later. You can mark it paid out or returned.",
      confirm: "Record parcel",
      decline: "Don't record",
    },
    "close_ledger_entry": {
      title: "Close this ledger entry?",
      sentence: "A closed entry cannot be changed again.",
      confirm: "Close entry",
      decline: "Keep it open",
    },
  };


  /**
   * Boot the runtime and report the result in the status line.
   *
   * :return: The runtime engine, or null when boot failed.
   */
  static async start() {
    const status = document.querySelector("#assistant-status");
    const siteBase = new URL("./", import.meta.url).href;
    try {
      // Load the runtime here, so a missing or broken runtime is reported too.
      const { boot } = await import("./runtime/index.js");
      const booted = await boot("#agent-app", {
        originUrl: siteBase,
        sandboxWorkerUrl: new URL("runtime/sandbox-worker.js", siteBase).href,
      });
      AssistantMount.wire(booted.engine);
      AssistantMount.sayOnce();
      const needsKey = AssistantMount.needsKey(booted.engine);
      status.textContent = needsKey
        ? "Assistant needs your AI provider key. Add it in AI model settings below."
        : "Assistant connected to this page.";
      if (!needsKey) {
        AssistantMount.greet();
      }
      return booted.engine;
    } catch (error) {
      // The page must keep working without the assistant.
      status.textContent = "The assistant could not load. You can still use the page directly.";
      console.error("Assistant startup failed", error);
      return null;
    }
  }

  /**
   * Tell whether the chat needs the visitor's key before it can answer. This is the same
   * test as the runtime's "API key required" badge in runtime/ui.js.
   *
   * :param engine: The runtime's engine.
   * :return: True when the site uses a real model, does not pay for it, and has no key.
   */
  static needsKey(engine) {
    return !engine.mockLLM
      && !engine.publisherFundedLLM
      && (!engine.byokKey || engine.byokKey === "demo");
  }

  /**
   * Replace the runtime's general first chat message with GREETING. "New chat" keeps the
   * first message, so the greeting stays for the whole visit.
   */
  static greet() {
    const first = document.querySelector("#ns-msgs .ns-msg.bot");
    if (first) {
      first.textContent = AssistantMount.GREETING;
    }
  }

  /**
   * Put this page's dialogs and consent card in the runtime's place, keeping the runtime's
   * own for everything else.
   *
   * :param engine: The booted runtime engine.
   */
  static wire(engine) {
    AssistantMount.engine = engine;
    AssistantMount.defaultReview = engine.onActionConfirm;
    engine.onActionConfirm = AssistantMount.review;
    AssistantMount.defaultConsent = engine.onConsent;
    engine.onConsent = AssistantMount.consent;
    // The carrier-terms card reads Pouzece Rules only after the visitor allowed Pouzece Rules
    // on the runtime's consent card (see consent), or chose "Always allow" for its host there.
    TERMS.remembered = (host) => engine.consent.get(host) === "always";
    AssistantMount.repairAnswers(engine);
  }

  /**
   * Without a key the runtime writes the same "To start, connect an AI provider..." both as the
   * chat's first message and as the hint under AI model settings. The hint stays hidden while
   * the chat already says it word for word; any other hint (a missing key, a failed connect)
   * shows as the runtime sets it. The runtime's files stay as they are.
   */
  static sayOnce() {
    const hint = document.querySelector("#ns-profile-hint");
    if (!hint) {
      return;
    }
    const sync = () => AssistantMount.hideRepeated(hint, document.querySelector("#ns-msgs .ns-msg.bot"));
    new MutationObserver(sync).observe(hint, { childList: true, characterData: true, subtree: true });
    sync();
  }

  /**
   * Hide the settings hint while the chat's first message already says it word for word.
   *
   * :param hint: The runtime's hint under AI model settings.
   * :param first: The chat's first message, or null before there is one.
   */
  static hideRepeated(hint, first) {
    const text = hint.textContent.trim();
    hint.hidden = Boolean(text && first && first.textContent.includes(text));
  }

  /**
   * Show each answer with its Serbian words in one script. The model sometimes switches
   * between Latin and Cyrillic in the middle of a word, also in a document's title, such as
   * "poštansком saобраћају"; ScriptRepair mends the text of the finished turn that the chat
   * shows, and the text of its widgets. The answer in the model's history and the widgets
   * the runtime keeps to run their actions, both saved before, stay as the model wrote them.
   *
   * :param engine: The booted runtime engine.
   */
  static repairAnswers(engine) {
    const streamTurn = engine.streamTurn.bind(engine);
    engine.streamTurn = (userText, options) => {
      const stream = streamTurn(userText, options);
      return {
        steer: (text) => stream.steer(text),
        async *[Symbol.asyncIterator]() {
          for await (const event of stream) {
            if (event.type === "turn.completed" && event.result) {
              const titles = await AssistantMount.documentTitles();
              const result = { ...event.result, text: ScriptRepair.text(event.result.text, titles) };
              if (event.result.presentation) {
                result.presentation = ScriptRepair.presentation(event.result.presentation, titles);
              }
              yield { ...event, result };
            } else {
              yield event;
            }
          }
        },
      };
    };
  }

  /**
   * Give the titles of the documents an answer may name: this site's price lists and, once
   * the carrier-terms card has read them, Pouzece Rules' published terms.
   *
   * :return: The titles as the data writes them.
   */
  static async documentTitles() {
    const titles = Object.values(SOURCES).map((source) => source.title);
    const rules = TERMS.data ? await TERMS.data.catch(() => null) : null;
    for (const source of Object.values(rules?.sources || {})) {
      if (typeof source.title === "string") {
        titles.push(source.title);
      }
    }
    return titles;
  }

  /**
   * Ask the visitor to confirm actions before they run. One of this page's actions listed
   * in DIALOGS gets this page's dialog. Anything else, such as a partner site's action,
   * gets the runtime's own dialog.
   *
   * :param items: The actions waiting for confirmation, each with action, origin, effect
   *   and arguments.
   * :return: True when the visitor confirms.
   * :raises Error: The site's reason, when its own check refuses the action, or when a
   *   chat form bundles one of this page's DIALOGS actions with other actions.
   */
  static async review(items) {
    let confirmed = false;
    const pageOrigin = new URL(document.URL).origin;
    // This page's dialog shows one action with its details and runs the site's own check.
    // A chat form that bundles such an action with others would skip both, so nothing
    // runs.
    if (items.length > 1) {
      for (const item of items) {
        if (item.origin === pageOrigin && Object.hasOwn(AssistantMount.DIALOGS, item.action)) {
          throw new Error(`Nothing ran. "${AssistantMount.DIALOGS[item.action].confirm}" needs its own confirmation, so ask the assistant to do that on its own.`);
        }
      }
    }
    // A partner's action can have the same name as one of this page's. It gets the
    // runtime's dialog, which names the partner's origin, and this page's check never runs.
    const own = items.length === 1 && items[0].origin === pageOrigin;
    if (own && Object.hasOwn(AssistantMount.DIALOGS, items[0].action)) {
      const content = AssistantMount.dialogContent(items[0]);
      if (content.refusal) {
        // A dialog would offer a button that cannot work. The runtime runs nothing
        // and gives the agent this reason as an "Error from tool" message.
        throw new Error(content.refusal);
      }
      confirmed = await new Promise(AssistantMount.openDialog.bind(null, content));
    } else {
      confirmed = await AssistantMount.defaultReview(items);
    }
    AssistantMount.keepFocusInChat();
    return confirmed;
  }

  /**
   * Ask the visitor, with the runtime's consent card, whether to contact a partner site.
   * Focus the card while it waits, then put focus back in the chat. The card for Pouzece
   * Rules' partner network also asks to read its published rules for the carrier-terms card,
   * and its answer is the one that card goes by: one card, shown while the message's clock
   * is stopped, never a second one of the page's own while the assistant's time runs.
   *
   * :param info: What the card shows, such as the partner's label and host and the request.
   * :return: The card's answer, unchanged: "allow", "always" or "decline". The runtime
   *   declines the call when this returns anything else.
   */
  static async consent(info) {
    const coversRead = CarrierTerms.coversRead(info);
    // defaultConsent() adds the card at once. The card has no role, and the stylesheet
    // hides the status line while it waits, so name the card and focus its title.
    const answer = AssistantMount.defaultConsent(info);
    if (coversRead) {
      AssistantMount.noteReadOnCard();
    }
    AssistantMount.focusConsentCard();
    const decision = await answer;
    if (coversRead) {
      TERMS.answered(decision);
    }
    // Answering the card removes its buttons, so focus may fall to the page body.
    AssistantMount.keepFocusInChat();
    return decision;
  }

  /**
   * Say on the newest consent card, under the partner's host, that an allow also reads
   * Pouzece Rules' published rules for the carrier-terms card. The card is the runtime's,
   * drawn as the runtime draws it; the note goes into it rather than into the request, so
   * the request keeps every one of the 140 characters the card shows of it.
   */
  static noteReadOnCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const place = card ? card.querySelector(".ns-consent-sub") || card : null;
    if (!place) {
      return;
    }
    const note = document.createElement("div");
    note.className = "ns-consent-read";
    note.textContent = CarrierTerms.READ_NOTE;
    place.append(note);
  }

  /**
   * Name the newest consent card after its title, for screen readers. Move focus to that
   * title when focus is in the chat or on the page body, not from the page's own form.
   */
  static focusConsentCard() {
    const cards = document.querySelectorAll("#ns-msgs .ns-consent");
    const card = cards[cards.length - 1];
    const title = card ? card.querySelector(".ns-consent-title") : null;
    if (!title) {
      return;
    }
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", title.textContent);
    // A visitor typing in the page's own form keeps focus, and their keystrokes.
    const active = document.activeElement;
    if (active && active !== document.body && !active.closest("#agent-app")) {
      return;
    }
    // tabIndex -1 lets the title take focus. Enter cannot activate a title, so a stray
    // Enter answers nothing.
    title.tabIndex = -1;
    title.focus();
  }

  /**
   * Work out what the dialog says for one action: its words from DIALOGS, the readable
   * details and the exact call. This is plain data, so tests can check it.
   *
   * :param item: An action waiting for confirmation, with action, origin, effect and
   *   arguments.
   * :return: The title, sentence, button labels, details, exact call text and the
   *   site's refusal, if any.
   */
  static dialogContent(item) {
    let details = {};
    try {
      details = AssistantMount.reviewDetails(item.action, item.arguments) || {};
    } catch (error) {
      // The dialog then opens the exact call, and the visitor decides.
      console.error("Could not add details to the confirmation dialog", error);
    }
    return {
      ...AssistantMount.DIALOGS[item.action],
      details: details,
      refusal: details.refusal,
      exact: `${item.action} on ${item.origin} (${item.effect})\n${JSON.stringify(item.arguments, null, 2)}`,
    };
  }

  /**
   * Give the readable details of one irreversible action, such as items, total, name,
   * email and what undoing it would cost, from the page's own read-only operations, so
   * no rule is copied here. When the operation's own check refuses the call, return
   * {refusal: reason}, and review() opens no dialog.
   *
   * :param action: The action name.
   * :param args: The action's arguments.
   * :return: Details by label, {refusal: reason}, or {} when the action has none.
   */
  static reviewDetails(action, args) {
    if (action === "record_parcel") {
      const check = App.page.checkRecord(args);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      const line = App.page.presentLine(check.line, Math.round(check.request.codRsd * 100));
      const details = {
        "Your reference": check.reference,
        "Carrier": line.carrier,
        "Delivery to": App.page.quote(args).request.destinationLabel,
        "Charged weight": `${line.chargeableKg} kg`,
        "Cash on delivery": App.page.formatRsd(Math.round(check.request.codRsd * 100)),
        "Shipping": line.shipping,
      };
      if (check.request.codRsd > 0) {
        details["Cash-on-delivery fee"] = line.codFee;
        details["Payout fee"] = line.payoutFee;
      }
      details["Total charges"] = line.total;
      return details;
    }
    if (action === "close_ledger_entry") {
      const check = App.page.checkClose(args.id, args.status);
      if (!check.ok) {
        return { refusal: check.reason };
      }
      return {
        "Entry": check.entry.id,
        "Your reference": check.entry.reference,
        "Carrier": check.entry.carrier,
        "Cash on delivery": check.entry.cashOnDelivery,
        "New status": args.status === "paid_out" ? "Paid out" : "Returned",
      };
    }
    return {};
  }

  /**
   * Open the confirmation dialog: a question, a plain sentence, the readable details,
   * the exact call under "Technical details", and two buttons.
   *
   * :param content: What the dialog says, from dialogContent().
   * :param resolve: Receives true when the visitor confirms, and false otherwise.
   */
  static openDialog(content, resolve) {
    const dialog = document.createElement("dialog");
    dialog.className = "assistant-review";
    dialog.setAttribute("aria-labelledby", "assistant-review-title");
    const heading = document.createElement("h2");
    heading.id = "assistant-review-title";
    heading.textContent = content.title;
    // Start on the heading, which Enter cannot activate, so a stray Enter confirms nothing.
    heading.tabIndex = -1;
    heading.autofocus = true;
    const sentence = document.createElement("p");
    sentence.textContent = content.sentence;
    dialog.append(heading, sentence);
    const exact = document.createElement("details");
    const exactLabel = document.createElement("summary");
    exactLabel.textContent = "Technical details";
    const exactText = document.createElement("pre");
    exactText.textContent = content.exact;
    exact.append(exactLabel, exactText);
    const entries = Object.entries(content.details);
    if (entries.length) {
      const list = document.createElement("dl");
      for (const [label, value] of entries) {
        const term = document.createElement("dt");
        term.textContent = label;
        const description = document.createElement("dd");
        description.textContent = String(value);
        list.append(term, description);
      }
      dialog.append(list);
    } else {
      // Without readable details, open the exact call, so the visitor still sees it.
      exact.open = true;
    }
    const confirmButton = document.createElement("button");
    confirmButton.textContent = content.confirm;
    confirmButton.addEventListener("click", dialog.close.bind(dialog, "confirm"));
    const declineButton = document.createElement("button");
    declineButton.className = "assistant-decline";
    declineButton.textContent = content.decline;
    declineButton.addEventListener("click", dialog.close.bind(dialog, "decline"));
    // Escape also closes the dialog, without "confirm".
    dialog.addEventListener("close", AssistantMount.finishDialog.bind(null, dialog, resolve));
    dialog.append(exact, confirmButton, declineButton);
    document.body.append(dialog);
    dialog.showModal();
  }

  /**
   * Remove the closed dialog and report the visitor's choice.
   *
   * :param dialog: The dialog that just closed.
   * :param resolve: Receives true when the visitor pressed the confirm button.
   */
  static finishDialog(dialog, resolve) {
    dialog.remove();
    resolve(dialog.returnValue === "confirm");
  }

  /**
   * Put focus back in the chat input when a dialog or the consent card left it on the
   * page body. A chat form disables its controls when it is sent, so focus can fall to
   * the body, and the next Tab would start at the top of the page.
   */
  static keepFocusInChat() {
    if (document.activeElement === document.body || document.activeElement === null) {
      document.querySelector("#ns-input")?.focus();
    }
  }
}

// Boot only in a browser. Node tests import this file to check the dialog's words.
if (typeof window !== "undefined") {
  await AssistantMount.start();
}
