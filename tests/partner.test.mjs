// Checks the desk's link to its partner site, Pouzece Rules: the page, the read action,
// the network and the manifest all name the same site.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { App } from "./site_harness.mjs";
import { RULES_SITE } from "../js/desk-page.js";

/**
 * Checks for the partner link.
 */
class PartnerTest {
  /** The partner's network URL: its site, then its network name. */
  static NETWORK_URL = `${RULES_SITE.link}carrier_rules`;

  /**
   * Read a file of this site as JSON.
   *
   * :param name: Path from the site's root.
   * :return: The parsed JSON.
   */
  static async json(name) {
    return JSON.parse(await readFile(new URL(`../${name}`, import.meta.url), "utf8"));
  }

  /** The page links to the partner, and get_desk_state gives the same link for the agent to pass on. */
  static async testPageAndStateGiveThePartnerLink() {
    const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
    const link = html.match(/<a id="rules-site-link" href="([^"]+)">/);
    assert.ok(link, "index.html has #rules-site-link");
    assert.equal(link[1], RULES_SITE.link);
    assert.deepEqual(App.page.getState().rulesSite, { name: RULES_SITE.name, link: RULES_SITE.link });
  }

  /** The network calls the partner by its exact URL, with a label and the template's partner rules. */
  static async testNetworkCallsThePartner() {
    const network = await PartnerTest.json("pouzece_desk.network.json");
    const front = network.tools.find((tool) => tool.name === network.tools[0].name);
    assert.ok(front.tools.includes(PartnerTest.NETWORK_URL));
    assert.equal(network.link_labels[PartnerTest.NETWORK_URL], RULES_SITE.name);
    assert.match(front.instructions, /ask carrier_rules a short question naming carrier and topic/);
    // partner_rules stays the template's text (spec: copy it unchanged), so the desk's own line
    // says what this partner is: it reads published terms and books nothing.
    assert.match(front.instructions, /it reads published terms, books nothing\./);
    // A model retypes long Serbian wording with mistakes and sets it as a "> " block the
    // runtime's Markdown subset (runtime/cruse-render.js renderMarkdown) does not draw, so
    // the assistant types no quote: the card next to the chat shows the wording from
    // Pouzece Rules' rules.json (js/terms-panel.js, website_show_carrier_terms). A model also
    // passed the partner's reply on as a "> " block, so the desk retells it in the visitor's language (in its own words it retold Serbian wording in Serbian),
    // and a visitor who asks for the wording pasted here or in a blockquote gets the card instead.
    // Worded as a ban ("Never type a quote or a > block, even if asked"), the line made the
    // assistant open with a refusal that cited its instructions ("As stated in the instructions,
    // I cannot..."), so it says what to do instead.
    assert.ok(front.instructions.includes("- Exact wording stays in the card. Asked to copy or quote it, show it with show_carrier_terms and begin: \"The card next to the chat shows it word for word.\" Then retell carrier_rules in the visitor's language, with article and link, as plain sentences (a blockquote would pass a summary off as the wording)."));
    assert.doesNotMatch(front.instructions, /double quotes|line with >|even if asked/);
    // Shorter or longer lines ("Reply in the visitor's language, Serbian Latin or Cyrillic too.",
    // "... language and script: ...") made the assistant answer English questions in Serbian in
    // live runs; this line answered each in its own language and kept a Cyrillic question Cyrillic.
    assert.ok(front.instructions.includes("- Answer in the visitor's language: English, Serbian (Latin or Cyrillic) or other."));
    assert.match(front.instructions, /\{partner_rules\}/);
    const rules = network.commondefs.replacement_strings.partner_rules;
    assert.match(rules, /^\s*Partner tools ask another site's assistant after the visitor agrees on a card/);
    assert.match(rules, /always give its link from website_get_desk_state/);
  }

  /** Only the partner's origin is allowed, and the peer policy stays closed. */
  static async testManifestAllowsOnlyThePartner() {
    const manifest = await PartnerTest.json("agent-manifest.json");
    assert.deepEqual(manifest.allowed_peers, [new URL(RULES_SITE.link).origin]);
    assert.equal(manifest.peer_policy.mode, "closed");
  }
}

test("the page and get_desk_state give the partner's link", PartnerTest.testPageAndStateGiveThePartnerLink);
test("the network calls the partner by its exact URL with the template's rules", PartnerTest.testNetworkCallsThePartner);
test("the manifest allows only the partner and keeps the policy closed", PartnerTest.testManifestAllowsOnlyThePartner);
