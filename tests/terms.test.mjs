// Checks the carrier-terms card: it shows Pouzece Rules' wording exactly as rules.json gives
// it, the action's result never carries that wording (so the model cannot retype it), and a
// failed read leaves a plain refusal with the rule's link instead of an empty card.
// Pouzece Rules' own tests run this card's lookup over its real rules.json.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { App, DeskHarness } from "./site_harness.mjs";
import { CarrierTerms, RULES_DATA_URL, TERMS, TERMS_TOPICS } from "../js/terms-panel.js";
import { AssistantMount } from "../site.js";
import { Engine } from "../runtime/engine.js";
import { DeadlineClock } from "../runtime/runner.js";
import { StubElement } from "./stub_element.mjs";

/**
 * Checks for the carrier-terms card and its action.
 */
class TermsTest {
  /** A small rules.json in the shape Pouzece Rules publishes, with typographic quotation marks as in Pošta's terms. */
  static DATA = {
    topics: {
      storage_period: { label_en: "Storage period" },
      cod_payout_deadline: { label_en: "COD payout deadline" },
    },
    sources: {
      dexpress_ou: { title: "Opšti uslovi D Express", url: "https://example.org/dexpress.pdf", doc_date: "2026-08-01" },
      posta_upu: { title: "Opšti uslovi Pošte", url: "https://example.org/posta.pdf", doc_date: null },
    },
    carriers: [
      {
        id: "d_express",
        name: "D Express",
        rules: {
          storage_period: {
            answer_en: "Held for three working days.",
            quote: "u trajanju od tri radna dana",
            article: "13.2",
            source: "dexpress_ou",
            extra_quotes: [{ quote: "se primalac obaveštava „putem SMS poruke”", article: "13.2" }],
          },
          cod_payout_deadline: null,
        },
        gaps: [
          {
            topic: "cod_payout_deadline",
            text_en: "No deadline is published.",
            quote: "Откупни износ се дозначава",
            source: "dexpress_ou",
            extra_quotes: [{ quote: "пакета масе до 10 (десет) килограма;", article: "Član 7", source: "posta_upu" }],
          },
        ],
      },
    ],
  };

  /**
   * A fetch that answers with rules.json, or fails, and counts its calls.
   *
   * :param fail: True to answer like an unreachable site.
   * :return: The fetch, with calls and urls on it.
   */
  static fetcher(fail = false) {
    const fetch = async (url) => {
      fetch.calls += 1;
      fetch.urls.push(url);
      if (fail) {
        return { ok: false, status: 404, json: async () => ({}) };
      }
      return { ok: true, status: 200, json: async () => structuredClone(TermsTest.DATA) };
    };
    fetch.calls = 0;
    fetch.urls = [];
    return fetch;
  }

  /**
   * A card for Pouzece Rules the visitor allowed on the runtime's consent card.
   *
   * :param fetch: The fetch the card reads with.
   * :return: The CarrierTerms.
   */
  static allowed(fetch) {
    const terms = new CarrierTerms({ fetch });
    terms.answered("allow");
    return terms;
  }

  /** The chat as the consent hook looks for it: no card drawn by the stub runtime, and the chat input. */
  static chat() {
    document.provide("#ns-msgs .ns-consent", []);
    document.provide("#ns-input", [new StubElement("textarea")]);
  }

  /** The runtime's request before it asks carrier_rules, as runner.js builds it. */
  static PARTNER_REQUEST = Object.freeze({ kind: "network", peerLabel: "Pouzece Rules", peerOrigin: "pouzece-rules.github.io", requestText: "What is D Express's storage period?" });

  /**
   * Every node under an element with the given tag, in order.
   *
   * :param node: The element.
   * :param tag: A tag name.
   * :return: The matching nodes.
   */
  static find(node, tag) {
    const out = [];
    for (const child of node.children || []) {
      if (child.tag === tag) {
        out.push(child);
      }
      out.push(...TermsTest.find(child, tag));
    }
    return out;
  }

  /** The card shows each quote of the rule as rules.json gives it; the result has none of them. */
  static async testCardShowsWordingAndResultCarriesNone() {
    const fetch = TermsTest.fetcher();
    const terms = TermsTest.allowed(fetch);
    const result = await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.urls[0], RULES_DATA_URL);
    assert.equal(RULES_DATA_URL, "https://pouzece-rules.github.io/data/rules.json");
    assert.equal(result.ok, true);
    assert.equal(result.published, true);
    // The model answers from Pouzece Rules' own English summary, never from a guess.
    assert.equal(result.answer, "Held for three working days.");
    assert.deepEqual(result.articles, ["13.2"]);
    assert.deepEqual(result.documents, [{ title: "Opšti uslovi D Express", url: "https://example.org/dexpress.pdf" }]);
    assert.equal(result.ruleUrl, "https://pouzece-rules.github.io/#rule-d_express-storage_period");
    const words = JSON.stringify(result);
    for (const quote of ["u trajanju od tri radna dana", "se primalac obaveštava „putem SMS poruke”"]) {
      assert.ok(!words.includes(quote), `The result carries the wording "${quote}".`);
    }
    const card = document.getElementById("terms-card");
    assert.equal(card.hidden, false);
    assert.equal(card.className, "terms-card terms-card--fresh");
    const quotes = TermsTest.find(card, "blockquote");
    assert.deepEqual(quotes.map((node) => node.textContent), ["u trajanju od tri radna dana", "se primalac obaveštava „putem SMS poruke”"]);
    assert.ok(quotes.every((node) => node.getAttribute("lang") === "sr"));
    assert.deepEqual(TermsTest.find(card, "figcaption").map((node) => node.textContent), ["Article 13.2", "Article 13.2"]);
    const links = TermsTest.find(card, "a").map((node) => [node.textContent, node.href]);
    assert.deepEqual(links, [
      ["Opšti uslovi D Express", "https://example.org/dexpress.pdf"],
      ["Open this rule on Pouzece Rules", "https://pouzece-rules.github.io/#rule-d_express-storage_period"],
    ]);
    assert.ok(TermsTest.find(card, "p").some((node) => node.textContent === "Exact wording"));
  }

  /** A topic the terms do not cover shows what they say instead, grouped by document. */
  static async testGapShowsWhatTheTermsSayInstead() {
    const terms = TermsTest.allowed(TermsTest.fetcher());
    const result = await terms.show({ carrierId: "d_express", topic: "cod_payout_deadline" });
    assert.equal(result.ok, true);
    assert.equal(result.published, false);
    assert.equal(result.short, null);
    assert.equal(result.answer, "No deadline is published.");
    assert.deepEqual(result.articles, ["Član 7"]);
    assert.equal(result.documents.length, 2);
    const card = document.getElementById("terms-card");
    assert.ok(TermsTest.find(card, "p").some((node) => node.textContent === "What the terms say instead"));
    assert.deepEqual(TermsTest.find(card, "blockquote").map((node) => node.textContent), ["Откупни износ се дозначава", "пакета масе до 10 (десет) килограма;"]);
    assert.deepEqual(TermsTest.find(card, "figcaption").map((node) => node.textContent), ["Član 7"]);
  }

  /** An unreachable Pouzece Rules leaves a refusal and the rule's link; a new read needs a new allow. */
  static async testUnreachableSiteShowsRefusalAndRetries() {
    const fetch = TermsTest.fetcher(true);
    const terms = TermsTest.allowed(fetch);
    const result = await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(result.ok, false);
    assert.match(result.reason, /could not be reached/);
    assert.equal(result.ruleUrl, "https://pouzece-rules.github.io/#rule-d_express-storage_period");
    const card = document.getElementById("terms-card");
    assert.equal(card.hidden, false);
    assert.equal(card.className, "terms-card terms-card--error");
    assert.ok(TermsTest.find(card, "p").some((node) => /could not be reached, so this card cannot show the wording\./.test(node.textContent)));
    assert.deepEqual(TermsTest.find(card, "a").map((node) => node.href), [result.ruleUrl]);
    assert.equal(TermsTest.find(card, "blockquote").length, 0);
    // A failed read is a contact that did not give the data, so the next one needs a new allow.
    const again = await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.calls, 1);
    assert.equal(again.ok, false);
    assert.match(again.reason, /has not allowed contacting Pouzece Rules/);
    terms.answered("allow");
    await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.calls, 2);
  }

  /** A carrier or topic rules.json does not have is refused, not shown empty. */
  static async testMissingEntryIsRefused() {
    const terms = TermsTest.allowed(TermsTest.fetcher());
    const result = await terms.show({ carrierId: "bex", topic: "storage_period" });
    assert.equal(result.ok, false);
    assert.match(result.reason, /no entry for this carrier and topic/);
    assert.equal(document.getElementById("terms-card").className, "terms-card terms-card--error");
  }

  /** Declined, the page reads nothing from Pouzece Rules and leaves the card as it was. */
  static async testDeclinedConsentReadsNothing() {
    const fetch = TermsTest.fetcher();
    const terms = new CarrierTerms({ fetch });
    terms.answered("decline");
    const card = document.getElementById("terms-card");
    card.replaceChildren();
    card.hidden = true;
    card.className = "terms-card";
    const result = await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.calls, 0);
    assert.equal(result.ok, false);
    assert.equal(result.reason, "The visitor has not allowed contacting Pouzece Rules on the card for carrier_rules, so the card next to the chat does not show the wording. Answer from carrier_rules' reply and give the rule's link.");
    assert.equal(result.ruleUrl, "https://pouzece-rules.github.io/#rule-d_express-storage_period");
    assert.equal(card.hidden, true);
    assert.equal(card.className, "terms-card");
    assert.equal(card.children.length, 0);
  }

  /** With no answer on the runtime's card, the page never contacts Pouzece Rules. */
  static async testNoConsentCardReadsNothing() {
    const fetch = TermsTest.fetcher();
    const result = await new CarrierTerms({ fetch }).show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.calls, 0);
    assert.equal(result.ok, false);
  }

  /**
   * Only the runtime's "allow" or "always" for Pouzece Rules opens the contact; any other
   * answer, even one the runtime never gives, does not. A remembered "Always allow" counts
   * only for Pouzece Rules' host and only when the runtime says true.
   */
  static async testOnlyAllowOpensTheContact() {
    for (const answer of ["decline", "Allow", "", undefined, null, true]) {
      const fetch = TermsTest.fetcher();
      const terms = new CarrierTerms({ fetch });
      terms.answered(answer);
      const result = await terms.show({ carrierId: "d_express", topic: "storage_period" });
      assert.equal(fetch.calls, 0, `Answer ${JSON.stringify(answer)} opened the contact.`);
      assert.equal(result.ok, false);
    }
    for (const answer of ["allow", "always"]) {
      const fetch = TermsTest.fetcher();
      const terms = new CarrierTerms({ fetch });
      terms.answered(answer);
      assert.equal((await terms.show({ carrierId: "d_express", topic: "storage_period" })).ok, true, answer);
      assert.equal(fetch.calls, 1);
    }
    const hosts = [];
    for (const said of ["yes", 1, false]) {
      const fetch = TermsTest.fetcher();
      await new CarrierTerms({ fetch, remembered: () => said }).show({ carrierId: "d_express", topic: "storage_period" });
      assert.equal(fetch.calls, 0, `remembered() answering ${JSON.stringify(said)} opened the contact.`);
    }
    const fetch = TermsTest.fetcher();
    const result = await new CarrierTerms({ fetch, remembered: (host) => hosts.push(host) && host === "pouzece-rules.github.io" }).show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(result.ok, true);
    assert.deepEqual(hosts, ["pouzece-rules.github.io"]);
  }

  /** Data read once on this page needs no second contact, so the visitor is asked once. */
  static async testReadDataIsNotAskedAgain() {
    const fetch = TermsTest.fetcher();
    const terms = TermsTest.allowed(fetch);
    await terms.show({ carrierId: "d_express", topic: "storage_period" });
    // The data is in hand, so even a later decline on another card asks for no new contact.
    terms.answered("decline");
    const second = await terms.show({ carrierId: "d_express", topic: "cod_payout_deadline" });
    assert.equal(second.ok, true);
    assert.equal(fetch.calls, 1);
  }

  /**
   * The page's consent hook shows the runtime's card for Pouzece Rules' partner network with
   * the read note under the host and keeps its answer for the carrier-terms card. The request
   * reaches the card as the runtime asked it, so a question of 140 characters shows whole.
   * Other cards pass through untouched and get no note. "Always allow" for the host is read
   * from the runtime.
   */
  static async testRuntimeCardForPouzeceRulesCoversTheRead() {
    const shown = [];
    const hosts = [];
    let answer = "allow";
    const engine = {
      consent: new Map(),
      onActionConfirm: async () => false,
      streamTurn: () => ({ steer: () => false, async *[Symbol.asyncIterator]() {} }),
      // As the runtime does, add the card to the chat at once, then wait for the answer.
      onConsent: async (info) => {
        shown.push(info);
        const card = new StubElement("div");
        const host = new StubElement("div");
        host.textContent = info.peerOrigin;
        const title = new StubElement("div");
        title.textContent = `Contact ${info.peerLabel} on your behalf?`;
        card.provide(".ns-consent-title", [title]);
        card.provide(".ns-consent-sub", [host]);
        hosts.push(host);
        document.provide("#ns-msgs .ns-consent", [card]);
        return answer;
      },
    };
    const notes = (host) => host.children.filter((node) => node.className === "ns-consent-read").map((node) => node.textContent);
    const question = `Which carriers publish a storage period for parcels held at a parcel locker, and how many days does each of them keep a parcel there?`.padEnd(140, ".");
    assert.equal(question.length, 140);
    const saved = { remembered: TERMS.remembered, allowed: TERMS.allowed, engine: AssistantMount.engine, review: AssistantMount.defaultReview, consent: AssistantMount.defaultConsent };
    try {
      TermsTest.chat();
      AssistantMount.wire(engine);
      assert.equal(engine.onConsent, AssistantMount.consent);
      assert.equal(engine.onActionConfirm, AssistantMount.review);
      TERMS.allowed = false;
      assert.equal(await AssistantMount.consent({ ...TermsTest.PARTNER_REQUEST, requestText: question }), "allow");
      assert.deepEqual(shown[0], { ...TermsTest.PARTNER_REQUEST, requestText: question }, "the card for Pouzece Rules does not show the request as the runtime asked it");
      assert.equal(shown[0].requestText.slice(0, 140), question, "the card cuts the question short");
      assert.deepEqual(notes(hosts[0]), ["Also reads its published carrier rules for the card next to the chat."]);
      assert.equal(hosts[0].textContent, "pouzece-rules.github.io");
      assert.equal(TERMS.allowed, true);
      answer = "decline";
      assert.equal(await AssistantMount.consent({ ...TermsTest.PARTNER_REQUEST }), "decline");
      assert.equal(TERMS.allowed, false);
      // Another partner, or Pouzece Rules' host in another kind of contact: the card as the
      // runtime asked it, and the carrier-terms card keeps its answer.
      answer = "allow";
      const other = [
        { kind: "network", peerLabel: "Other", peerOrigin: "other.example", requestText: "Q" },
        { kind: "mcp", phase: "call", peerLabel: "Destination service", peerOrigin: "pouzece-rules.github.io", requestText: "Q" },
      ];
      for (const info of other) {
        await AssistantMount.consent({ ...info });
        assert.deepEqual(shown.at(-1), info);
        assert.deepEqual(notes(hosts.at(-1)), [], `the card for ${info.peerLabel} says it reads Pouzece Rules' rules`);
        assert.equal(TERMS.allowed, false);
      }
      assert.equal(TERMS.remembered("pouzece-rules.github.io"), false);
      engine.consent.set("pouzece-rules.github.io", "always");
      assert.equal(TERMS.remembered("pouzece-rules.github.io"), true);
      assert.equal(TERMS.remembered("other.example"), false);
    } finally {
      TERMS.remembered = saved.remembered;
      TERMS.allowed = saved.allowed;
      AssistantMount.engine = saved.engine;
      AssistantMount.defaultReview = saved.review;
      AssistantMount.defaultConsent = saved.consent;
    }
  }

  /**
   * A visitor who reads the card for Pouzece Rules longer than the message has left still
   * gets the answer: on the real runtime the card stops the message's clock, and the
   * carrier-terms card then reads the rules without a second card. Control: a card asked
   * without the message's clock, as the page's own card was, lets the 90 seconds run out.
   */
  static async testLongReadOfTheCardDoesNotCutTheAnswer() {
    const engine = new Engine({ originUrl: "http://localhost:8080" });
    let cards = 0;
    // The visitor reads the card for 600 ms, then allows.
    engine.onConsent = () => new Promise((resolve) => {
      cards += 1;
      setTimeout(() => resolve("allow"), 600);
    });
    const saved = { remembered: TERMS.remembered, allowed: TERMS.allowed, fetch: TERMS.fetch, data: TERMS.data, engine: AssistantMount.engine, review: AssistantMount.defaultReview, consent: AssistantMount.defaultConsent };
    const message = () => {
      const composition = { deadline: Date.now() + 300 };
      composition.clock = new DeadlineClock(composition);
      return composition;
    };
    try {
      TermsTest.chat();
      AssistantMount.wire(engine);
      TERMS.allowed = false;
      TERMS.data = null;
      TERMS.fetch = TermsTest.fetcher();
      const composition = message();
      // As runner.js asks before it calls carrier_rules: ctx.requestConsent with the message.
      assert.equal(await engine.requestConsent({ ...TermsTest.PARTNER_REQUEST }, composition), "allow");
      assert.equal(composition.clock.isUp(), false, "the message ran out of time while the visitor read the card");
      const result = await TERMS.show({ carrierId: "d_express", topic: "storage_period" });
      assert.equal(result.ok, true);
      assert.equal(cards, 1, "the page asked a second card");
      assert.equal(TERMS.fetch.calls, 1);
      assert.equal(composition.clock.isUp(), false);
      composition.clock.end();
      // Control of the instrument: the same card without the message's clock.
      const control = message();
      await engine.requestConsent({ ...TermsTest.PARTNER_REQUEST });
      assert.equal(control.clock.isUp(), true, "control: a card outside the clock must let the time run out");
      control.clock.end();
    } finally {
      TERMS.remembered = saved.remembered;
      TERMS.allowed = saved.allowed;
      TERMS.fetch = saved.fetch;
      TERMS.data = saved.data;
      AssistantMount.engine = saved.engine;
      AssistantMount.defaultReview = saved.review;
      AssistantMount.defaultConsent = saved.consent;
    }
  }

  /** The action takes the desk's carriers and Pouzece Rules' topics, and says it returns no wording. */
  static async testActionIsRegistered() {
    const registry = await DeskHarness.registry();
    const entry = registry.catalog(DeskHarness.scope()).find((item) => item.name === "show_carrier_terms");
    assert.ok(entry);
    assert.equal(entry.effect, "write");
    assert.deepEqual(entry.inputSchema.required, ["carrierId", "topic"]);
    assert.deepEqual(entry.inputSchema.properties.carrierId.enum, App.page.carrierIds());
    assert.deepEqual(entry.inputSchema.properties.topic.enum, [...TERMS_TOPICS]);
    assert.match(entry.description, /never the wording itself, which the visitor reads in the card\./);
  }
}

test("the card shows the rule's wording and the result carries none of it", TermsTest.testCardShowsWordingAndResultCarriesNone);
test("a topic the terms do not cover shows what they say instead", TermsTest.testGapShowsWhatTheTermsSayInstead);
test("an unreachable Pouzece Rules leaves a refusal with the rule's link and a new read needs a new allow", TermsTest.testUnreachableSiteShowsRefusalAndRetries);
test("a carrier or topic rules.json lacks is refused", TermsTest.testMissingEntryIsRefused);
test("declined, the page reads nothing from Pouzece Rules and leaves the card as it was", TermsTest.testDeclinedConsentReadsNothing);
test("with no answer on the runtime's card, the page never contacts Pouzece Rules", TermsTest.testNoConsentCardReadsNothing);
test("only the runtime's allow for Pouzece Rules opens the contact", TermsTest.testOnlyAllowOpensTheContact);
test("rules read once on the page are not asked for again", TermsTest.testReadDataIsNotAskedAgain);
test("the runtime's card for Pouzece Rules also asks to read its rules and keeps the answer", TermsTest.testRuntimeCardForPouzeceRulesCoversTheRead);
test("a long read of the card does not cut the answer at 90 seconds", TermsTest.testLongReadOfTheCardDoesNotCutTheAnswer);
test("show_carrier_terms takes the desk's carriers and the rules' topics", TermsTest.testActionIsRegistered);
