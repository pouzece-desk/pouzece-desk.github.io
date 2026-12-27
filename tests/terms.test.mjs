// Checks the carrier-terms card: it shows Pouzece Rules' wording exactly as rules.json gives
// it, the action's result never carries that wording (so the model cannot retype it), and a
// failed read leaves a plain refusal with the rule's link instead of an empty card.
// Pouzece Rules' own tests run this card's lookup over its real rules.json.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import { App, DeskHarness } from "./site_harness.mjs";
import { CarrierTerms, RULES_DATA_URL, TERMS_TOPICS } from "../js/terms-panel.js";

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
    const terms = new CarrierTerms({ fetch });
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
    const terms = new CarrierTerms({ fetch: TermsTest.fetcher() });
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

  /** An unreachable Pouzece Rules leaves a refusal and the rule's link, and the next call reads again. */
  static async testUnreachableSiteShowsRefusalAndRetries() {
    const fetch = TermsTest.fetcher(true);
    const terms = new CarrierTerms({ fetch });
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
    await terms.show({ carrierId: "d_express", topic: "storage_period" });
    assert.equal(fetch.calls, 2);
  }

  /** A carrier or topic rules.json does not have is refused, not shown empty. */
  static async testMissingEntryIsRefused() {
    const terms = new CarrierTerms({ fetch: TermsTest.fetcher() });
    const result = await terms.show({ carrierId: "bex", topic: "storage_period" });
    assert.equal(result.ok, false);
    assert.match(result.reason, /no entry for this carrier and topic/);
    assert.equal(document.getElementById("terms-card").className, "terms-card terms-card--error");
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
test("an unreachable Pouzece Rules leaves a refusal with the rule's link and is read again", TermsTest.testUnreachableSiteShowsRefusalAndRetries);
test("a carrier or topic rules.json lacks is refused", TermsTest.testMissingEntryIsRefused);
test("show_carrier_terms takes the desk's carriers and the rules' topics", TermsTest.testActionIsRegistered);
