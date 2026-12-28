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
   * Two carriers name their terms alike, D Express in Latin ("Opšti uslovi za obavljanje
   * poštanskih usluga") and Pošta Srbije in Cyrillic: a title mostly in Cyrillic stays Cyrillic
   * and only its broken word is mended, and one mostly in Latin is put back in Latin.
   */
  static testTitleOfTheOtherScriptDoesNotFlipTheLine() {
    const titles = ["Opšti uslovi za obavljanje poštanskih usluga", "Општи услови за обављање поштанских услуга изван опсега универзалне поштанске услуге"];
    assert.ok(ScriptRepairTest.TITLES.includes(titles[0]) && ScriptRepairTest.TITLES.includes(titles[1]));
    assert.equal(ScriptRepair.text("Извор: Општи услови за обavljanje поштанских услуга", titles), "Извор: Општи услови за обављање поштанских услуга");
    assert.equal(ScriptRepair.text("Source: Opšti uslovi za обављање poštanskih usluga", titles), "Source: Opšti uslovi za obavljanje poštanskih usluga");
    // Half and half is not outvoted: the title is put back in its own script.
    assert.equal(ScriptRepair.text("Source: Opšti uslovi za обављање поштанских услуга", [titles[0]]), "Source: Opšti uslovi za obavljanje poštanskih usluga");
  }

  /** Ids written in Cyrillic, or with a broken word, stay as the model wrote them: the runtime finds widgets by id. */
  static testCyrillicIdsStay() {
    const given = { version: 1, components: [
      { kind: "info", id: "цене", title: "Цeне", fields: { "Пошта": "450 RSD" } },
      { kind: "choice", id: "Пoшта-избор", title: "Изaбери", options: [{ title: "Пoшта", value: "Пoшта" }] },
    ] };
    const mended = ScriptRepair.presentation(given, []);
    assert.deepEqual(mended.components.map((c) => c.id), ["цене", "Пoшта-избор"]);
    assert.deepEqual([mended.components[0].title, mended.components[1].title, mended.components[1].options[0].title], ["Цене", "Изабери", "Пошта"]);
    assert.equal(mended.components[1].options[0].value, "Пoшта");
  }

  /** A widget that the model built for one answer, with words broken as in live answers. */
  static brokenWidgets() {
    return {
      version: 1,
      components: [
        { kind: "info", id: "fee", title: "Otkupnina: poštansком saobraćaju", description: "Iznos za обavljanje",
          fields: { "Cena обavljanja": "150 RSD", "Pošiljka": 1, "Usluga": "обavljanje" }, icon: "📦", color: "#2563eb" },
        { kind: "choice", id: "pick", title: "Izaberite", choosePrefix: "Biram",
          options: [{ title: "Пошта Србиje", subtitle: "обavljanje", meta: "7800" }, { title: "AKS", value: "aks" }] },
        { kind: "confirm", id: "ok", title: "Потврда", confirmText: "Da, обavljanje", confirmLabel: "Потврdi", cancelLabel: "Nе sada" },
        { kind: "action", id: "rec", title: "Upis", label: "Upiši pošiljку", action: "record_parcel", arguments: { reference: "poštansком" } },
        { kind: "form", id: "parcel", title: "Pošiljka", submitLabel: "Пошаljи",
          schema: { required: ["carrier", "pošiljка"], properties: { "pošiljка": { type: "string", title: "Broj" }, carrier: { type: "string", title: "Kurir", description: "Izbor kurirа",
            enum: ["posta", "aks"], default: "posta", "x-ui": { widget: "radio", enumLabels: ["Pošta Srbijе", "AKS"] } } } },
          submit: { actions: [{ action: "record_parcel", arguments: { carrier: "{{carrier}}" } }] } },
        { kind: "table", id: "prices", title: "Cene", columns: ["Kurir", "Cenа"], rows: [["Пошта Србиje", 450], ["AKS", null]] },
        { kind: "chart", id: "chart", chartType: "bar", title: "Cene", summary: "Najjeftinija je Пошта Србиje", unit: "RSD",
          labels: ["Пошта Србиje", "AKS"], series: [{ name: "Cenа", values: [450, 520] }] },
        { kind: "report", id: "rep", title: "Izvor", markdown: "Izvor: Cenovnik poštanskih usluga u unutrašnjem poštanskom саобраћају (Standardni cenovnik)" },
      ],
    };
  }

  /**
   * The words the visitor reads in each kind of widget are mended; what the page and the
   * runtime act on stays: ids, kinds, action names and arguments, field keys, enum values,
   * defaults, values, icons, colors and numbers. The given widgets are not changed.
   */
  static testWidgetTextIsMended() {
    const given = ScriptRepairTest.brokenWidgets();
    const before = structuredClone(given);
    const out = ScriptRepair.presentation(given, ScriptRepairTest.TITLES);
    assert.deepEqual(given, before, "the runtime's own presentation must stay as the model wrote it");
    const [info, choice, confirm, action, form, table, chart, report] = out.components;
    assert.equal(info.title, "Otkupnina: poštanskom saobraćaju");
    assert.equal(info.description, "Iznos za obavljanje");
    assert.deepEqual(info.fields, { "Cena obavljanja": "150 RSD", "Pošiljka": 1, "Usluga": "obavljanje" });
    assert.deepEqual([info.icon, info.color], ["📦", "#2563eb"]);
    assert.deepEqual(choice.options, [
      { title: "Пошта Србије", subtitle: "obavljanje", meta: "7800", value: "Пошта Србиje" },
      { title: "AKS", value: "aks" },
    ], "a choice without a value still sends the title the model wrote");
    assert.equal(choice.choosePrefix, "Biram");
    assert.deepEqual([confirm.title, confirm.confirmText, confirm.confirmLabel, confirm.cancelLabel],
      ["Потврда", "Da, obavljanje", "Потврди", "Ne sada"]);
    assert.equal(action.label, "Upiši pošiljku");
    assert.deepEqual([action.action, action.arguments], ["record_parcel", { reference: "poštansком" }]);
    const carrier = form.schema.properties.carrier;
    assert.deepEqual([form.submitLabel, carrier.title, carrier.description, carrier["x-ui"].enumLabels],
      ["Пошаљи", "Kurir", "Izbor kurira", ["Pošta Srbije", "AKS"]]);
    assert.deepEqual(Object.keys(form.schema.properties), ["pošiljка", "carrier"], "field keys are what the actions bind to");
    assert.deepEqual([carrier.enum, carrier.default, carrier["x-ui"].widget, form.schema.required, form.submit],
      [["posta", "aks"], "posta", "radio", ["carrier", "pošiljка"], before.components[4].submit]);
    assert.deepEqual([table.columns, table.rows], [["Kurir", "Cena"], [["Пошта Србије", 450], ["AKS", null]]]);
    assert.deepEqual([chart.summary, chart.labels, chart.series], ["Najjeftinija je Пошта Srbije", ["Пошта Србије", "AKS"],
      [{ name: "Cena", values: [450, 520] }]]);
    assert.equal(report.markdown, "Izvor: Cenovnik poštanskih usluga u unutrašnjem poštanskom saobraćaju (Standardni cenovnik)");
    assert.deepEqual(out.components.map((c) => [c.kind, c.id]), before.components.map((c) => [c.kind, c.id]));
    for (const [i, component] of out.components.entries()) {
      assert.deepEqual(Object.keys(component), Object.keys(before.components[i]), "no field is added to or taken from a widget");
    }
    assert.equal(ScriptRepair.presentation(null), null);
  }

  /** An HTML report has the words of its text mended; tags, attributes and addresses stay. */
  static testHtmlReportKeepsItsTags() {
    const html = "<table><tr><td>Пошта обavljanje</td><td>Kurirska služba</td></tr></table>" +
      "<p><a href=\"https://www.posta.rs/cenovnik\">poštansком</a> saobraćaju<br>Пошта Србиje</p>";
    assert.equal(ScriptRepair.html(html),
      "<table><tr><td>Пошта обављање</td><td>Kurirska služba</td></tr></table>" +
      "<p><a href=\"https://www.posta.rs/cenovnik\">poštanskom</a> saobraćaju<br>Пошта Србије</p>",
      "a cell or a line after br takes the script of its own words; a link is part of its line");
    assert.equal(ScriptRepair.html("<p>Пошта Србије <b>обavljanje</b></p>"), "<p>Пошта Србије <b>обављање</b></p>",
      "a word in b takes the script of its line");
    assert.equal(ScriptRepair.html("<p>Cenovnik poštanskih usluga u unutrašnjem poštanskom саобраћају (Standardni cenovnik)</p>",
      ScriptRepairTest.TITLES), "<p>Cenovnik poštanskih usluga u unutrašnjem poštanskom saobraćaju (Standardni cenovnik)</p>");
    const title = "<p>Cenovnik poštanskih usluga u unutrašnjem <b>poštansком</b> saобраћају (Standardni cenovnik)</p>";
    assert.equal(ScriptRepair.html(title, ScriptRepairTest.TITLES),
      "<p>Cenovnik poštanskih usluga u unutrašnjem <b>poštanskom</b> saobraćaju (Standardni cenovnik)</p>",
      "a title across a tag keeps the tag and its words are mended one by one");
    const out = ScriptRepair.presentation({ version: 1, components: [{ kind: "html", id: "h", title: "Izvor", html }] });
    assert.equal(out.components[0].html, ScriptRepair.html(html));
  }

  /**
   * The chat gets the mended answer and widgets when the turn completes; every other event,
   * the steering channel, the answer in the model's history and the runtime's own widgets
   * stay as the runtime gave them.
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
        const result = { text: broken, turnId: "t1", presentation: ScriptRepairTest.brokenWidgets() };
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
      assert.deepEqual(events[1].result.presentation, ScriptRepair.presentation(ScriptRepairTest.brokenWidgets(), ScriptRepairTest.TITLES));
      assert.equal(events[1].result.presentation.components[0].title, "Otkupnina: poštanskom saobraćaju");
      assert.deepEqual(events[1].args, ["What is the COD fee with AKS?", { interaction: null }]);
      assert.deepEqual(steered, ["cheaper first"]);
      assert.equal(history[0].content, broken, "the model's history must keep the answer as the model wrote it");
      assert.equal(original.text, broken, "the runtime's own result must stay as the runtime gave it");
      assert.deepEqual(original.presentation, ScriptRepairTest.brokenWidgets(), "the widgets the runtime keeps for their actions must stay");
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
test("the words of each kind of widget are mended and what the page acts on stays", ScriptRepairTest.testWidgetTextIsMended);
test("an HTML report keeps its tags and has its words mended", ScriptRepairTest.testHtmlReportKeepsItsTags);
test("the chat shows the mended answer and widgets and the model's history keeps the original", ScriptRepairTest.testPageShowsTheMendedAnswer);
test("a title mostly in the other script does not flip the line's script", ScriptRepairTest.testTitleOfTheOtherScriptDoesNotFlipTheLine);
test("ids in Cyrillic or with broken words stay as the model wrote them", ScriptRepairTest.testCyrillicIdsStay);
