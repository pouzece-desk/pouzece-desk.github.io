// Checks that the answer the chat shows has each Serbian word in one script: the model
// sometimes switches between Latin and Cyrillic in the middle of a word, also inside a
// document's title in an English answer. The broken words below are from live answers of
// gemini-2.5-flash on this desk. Text in one script, English, numbers, web addresses and
// whole Latin words in a Cyrillic line stay as they are.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import test from "node:test";
import "./site_harness.mjs";
import { ScriptRepair } from "../js/script-repair.js";
import { SOURCES } from "../data/carriers.js";
import { AssistantMount } from "../site.js";

/**
 * Checks for ScriptRepair and the page's use of it.
 */
class ScriptRepairTest {
  /** The titles of the desk's own documents, as the page passes them. */
  static TITLES = Object.values(SOURCES).map((source) => source.title);

  /** Latin and Cyrillic spellings turn into each other letter for letter, with lj, nj and dž as one letter. */
  static testLettersTurnIntoEachOther() {
    assert.equal(ScriptRepair.toLatin("обављање"), "obavljanje");
    assert.deepEqual(["Џеп", "ЉУБАВ", "Ђак"].map((word) => ScriptRepair.toLatin(word)), ["Džep", "LJUBAV", "Đak"]);
    assert.equal(ScriptRepair.toCyrillic("obavljanje"), "обављање");
    assert.equal(ScriptRepair.toCyrillic("Džep Ljubav NJIVA đak"), "Џеп Љубав ЊИВА ђак");
    assert.equal(ScriptRepair.toCyrillic("week"), null, "q and w have no Serbian Cyrillic letter");
    assert.equal(ScriptRepair.scriptOf("обavljanje"), "mixed");
    assert.equal(ScriptRepair.scriptOf("Pošta"), "latin");
    assert.equal(ScriptRepair.scriptOf("Пошта"), "cyrillic");
    assert.equal(ScriptRepair.scriptOf("7800"), null);
  }

  /** A title written with words in both scripts in an English answer is put back as the data writes it. */
  static testTitleInBothScriptsIsPutBack() {
    const aks = "Cenovnik poštanskih usluga u unutrašnjem poštanskom saobraćaju (Standardni cenovnik)";
    assert.ok(ScriptRepairTest.TITLES.includes(aks));
    const answers = [
      "Source: Cenovnik poštanskih usluga u unutrašnjem poštanskom saобраћају (Standardni cenovnik) by AKS EXPRESS KURIR",
      "Source documents:\n\nCenovnik poštanskih usluga u unutrašnjem poštansком саобраћају (Standardni cenovnik) by AKS",
      "* Cenovnik poštanskih usluga u unutrašnjem poštansком saobraћаjу (Standardni cenovnik)",
    ];
    for (const answer of answers) {
      const mended = ScriptRepair.text(answer, ScriptRepairTest.TITLES);
      assert.ok(mended.includes(aks), mended);
      assert.equal(ScriptRepair.scriptOf(mended.replace(/[^\p{L}]/gu, "")), "latin", mended);
    }
  }

  /** In a Cyrillic answer, a word that switches to Latin halfway is written in Cyrillic. */
  static testMixedWordInCyrillicLineIsMended() {
    const cases = [
      ["Пошта чува пакет 5 радних дана (у пакетoмату 2 радна дана).", "Пошта чува пакет 5 радних дана (у пакетомату 2 радна дана)."],
      ["Члан 23: исporučну пошиљку прималац преузима лично.", "Члан 23: испоручну пошиљку прималац преузима лично."],
      ["Извор: Општи услови за обavljanje поштанских услуга", "Извор: Општи услови за обављање поштанских услуга"],
    ];
    for (const [answer, expected] of cases) {
      assert.equal(ScriptRepair.text(answer, ScriptRepairTest.TITLES), expected);
    }
  }

  /** In a Latin line, a word that switches to Cyrillic halfway is written in Latin. */
  static testMixedWordInLatinLineIsMended() {
    assert.equal(ScriptRepair.text("Po članu 12 uslova o obavljanju poštansких usluga, rok je 8 dana.", []),
      "Po članu 12 uslova o obavljanju poštanskih usluga, rok je 8 dana.");
  }

  /** Text in one script, English, numbers, addresses and whole Latin words in a Cyrillic line stay as they are. */
  static testOtherTextStays() {
    const unchanged = [
      "For a 7,800 RSD cash-on-delivery order with AKS, the COD fee is 15.60 RSD.",
      "Пошта чува пакет 5 радних дана. Извор: AKS Express, Pošta Srbije, https://www.posta.rs/doc.pdf",
      "Kolika je naknada za otkupninu kod City Express za 15.000 dinara?",
      "Ценовник поштанских услуга у унутрашњем поштанском саобраћају (Стандардни ценовник)",
      "Карица поред ћаскања приказује тачан текст.",
      "[Општи услови](https://posta.rs/oбavljanje.pdf) и https://posta.rs/saобраћај.pdf",
      "",
    ];
    for (const text of unchanged) {
      assert.equal(ScriptRepair.text(text, ScriptRepairTest.TITLES), text);
    }
    assert.equal(ScriptRepair.text(null, []), null);
  }

  /**
   * Only a whole title of three words or more, on one line, is put back: two words that
   * happen to match a short title, or a title broken over lines, stay as the model wrote them.
   */
  static testOnlyWholeTitlesOnOneLine() {
    const titles = ["Pošta Srbije", "Opšti uslovi za obavljanje poštanskih usluga 2026"];
    assert.equal(ScriptRepair.text("Пошта Srbije", titles), "Пошта Srbije");
    assert.equal(ScriptRepair.text("Opšti uslovi za\nобављање poštanskih usluga 2026", titles), "Opšti uslovi za\nобављање poštanskih usluga 2026");
    assert.equal(ScriptRepair.text("Opšti uslovi za обављање poštanskih usluga 2026, član 5", titles), "Opšti uslovi za obavljanje poštanskih usluga 2026, član 5");
  }

  /** A mixed word with a Latin letter Serbian does not use, or with no clear script, stays. */
  static testUnclearWordStays() {
    assert.equal(ScriptRepair.text("Пошта wеб", []), "Пошта wеб");
    assert.equal(ScriptRepair.text("abвг", []), "abвг");
  }

  /**
   * The chat gets the mended answer when the turn completes; every other event, the
   * steering channel and the answer in the model's history stay as the runtime gave them.
   */
  static async testPageShowsTheMendedAnswer() {
    const broken = "Source: Cenovnik poštanskih usluga u unutrašnjem poštansком saобраћају (Standardni cenovnik)";
    const history = [];
    const steered = [];
    const progress = { type: "agent.started", visibility: "user", source: "poštansком" };
    let original = null;
    const engine = {
      consent: new Map(),
      onActionConfirm: async () => false,
      onConsent: async () => "decline",
      streamTurn(userText, options) {
        const result = { text: broken, turnId: "t1" };
        original = result;
        history.push({ role: "assistant", content: result.text });
        return {
          steer: (text) => steered.push(text) > 0,
          async *[Symbol.asyncIterator]() {
            yield progress;
            yield { type: "turn.completed", result, args: [userText, options] };
          },
        };
      },
    };
    const saved = { engine: AssistantMount.engine, review: AssistantMount.defaultReview, consent: AssistantMount.defaultConsent };
    try {
      AssistantMount.wire(engine);
      const stream = engine.streamTurn("What is the COD fee with AKS?", { interaction: null });
      assert.equal(stream.steer("cheaper first"), true);
      const events = [];
      for await (const event of stream) {
        events.push(event);
      }
      assert.equal(events[0], progress);
      assert.equal(events[1].result.text, "Source: Cenovnik poštanskih usluga u unutrašnjem poštanskom saobraćaju (Standardni cenovnik)");
      assert.equal(events[1].result.turnId, "t1");
      assert.deepEqual(events[1].args, ["What is the COD fee with AKS?", { interaction: null }]);
      assert.deepEqual(steered, ["cheaper first"]);
      assert.equal(history[0].content, broken, "the model's history must keep the answer as the model wrote it");
      assert.equal(original.text, broken, "the runtime's own result must stay as the runtime gave it");
    } finally {
      AssistantMount.engine = saved.engine;
      AssistantMount.defaultReview = saved.review;
      AssistantMount.defaultConsent = saved.consent;
    }
  }
}

test("Latin and Cyrillic spellings turn into each other letter for letter", ScriptRepairTest.testLettersTurnIntoEachOther);
test("a title written in both scripts is put back as the data writes it", ScriptRepairTest.testTitleInBothScriptsIsPutBack);
test("a mixed word in a Cyrillic line is written in Cyrillic", ScriptRepairTest.testMixedWordInCyrillicLineIsMended);
test("a mixed word in a Latin line is written in Latin", ScriptRepairTest.testMixedWordInLatinLineIsMended);
test("text in one script, English, numbers and addresses stay as they are", ScriptRepairTest.testOtherTextStays);
test("only a whole title of three words or more on one line is put back", ScriptRepairTest.testOnlyWholeTitlesOnOneLine);
test("a mixed word with no clear Serbian spelling stays", ScriptRepairTest.testUnclearWordStays);
test("the chat shows the mended answer and the model's history keeps the original", ScriptRepairTest.testPageShowsTheMendedAnswer);
