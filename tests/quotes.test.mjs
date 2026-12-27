// Quotes give the documents' printed wording. The scanned price lists' OCR text layer misreads
// some words; each source lists the misreadings put right (layer_fixes, read by eye against the
// printed page), scripts/verify-sources.mjs checks every quote against the text layer through
// that list, and these tests refuse a quote that still holds a misreading, in either alphabet.
// Run: node --test "tests/*.test.mjs"
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { collectQuotes, misreadWords, printedText } from "../scripts/quote-text.mjs";

const DATA = JSON.parse(readFileSync(new URL("../data/carriers.json", import.meta.url), "utf8"));

test("every string the data keeps as a quote is one the verifier checks", () => {
  const collected = new Set(collectQuotes(DATA).map((item) => item.quote));
  const missed = [];
  const walk = (node, path) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, `${path}[${index}]`));
    } else if (node && typeof node === "object") {
      for (const [key, value] of Object.entries(node)) {
        if (key !== "layer_fixes") {
          walk(value, `${path}.${key}`);
        }
      }
    } else if (typeof node === "string") {
      const key = path.split(".").pop().replace(/\[\d+\]$/, "");
      if (/quote/.test(key) && !key.endsWith("_source") && !collected.has(node)) {
        missed.push(path);
      }
    }
  };
  walk(DATA, "");
  assert.deepEqual(missed, []);
  // The volumetric divisors are quoted too (AKS 6666, BEX 5000).
  const divisors = collectQuotes(DATA).filter((item) => item.where.endsWith(".volumetric.divisor_quote"));
  assert.deepEqual(divisors.map((item) => item.source), ["aks_ups", "bex_ups"]);
});

test("each listed misreading is a scanned document's, with its printed word and page", () => {
  const listed = Object.entries(DATA.sources).filter(([, source]) => source.layer_fixes);
  assert.ok(listed.length > 0);
  for (const [id, source] of listed) {
    assert.equal(source.kind, "pdf-scan", id);
    for (const fix of source.layer_fixes) {
      assert.ok(fix.layer && fix.print && fix.where, `${id}: ${JSON.stringify(fix)}`);
      assert.notEqual(fix.layer, fix.print, id);
    }
  }
});

test("every quote is the printed text: no text-layer misreading is left, in either alphabet", () => {
  const dirty = collectQuotes(DATA).filter((item) => misreadWords(item.quote).length)
    .map((item) => `${item.where}: ${misreadWords(item.quote).join(", ")}`);
  assert.deepEqual(dirty, []);
  // The detector catches each kind of misreading the layers make, and passes the printed words.
  assert.deepEqual(misreadWords("Cena sa PDV (R5D) 412,50"), ["R5D"]);
  assert.deepEqual(misreadWords("Zaštitna сепа роједпот koletu"), ["сепа", "роједпот"]);
  assert.deepEqual(misreadWords("Откупни износ не може бити већu од означене вредности"), ["већu"]);
  assert.deepEqual(misreadWords("за сваки kg unu део од"), ["unu"]);
  assert.deepEqual(misreadWords("Preuzimanje u Beogradu I(oja 31"), ["I(oja"]);
  assert.deepEqual(misreadWords("minimalno 100;00 RSD"), ["100;00"]);
  assert.deepEqual(misreadWords("najveća dimenzija ne prelazi 8Ocm"), ["8Ocm"]);
  assert.deepEqual(misreadWords("до 2 kg 452,00"), []);
  assert.deepEqual(misreadWords("Уручење пошиљака (преко димензија 60x50x50 cm)"), []);
  assert.deepEqual(misreadWords("preko 0.5kg do1 kg 433,33 86,67 520,00"), []);
  assert.deepEqual(misreadWords("Osiguranje otkupnih pošiljaka > 20.000,00 RSD 1% od vrednosti"), []);
});

test("the printed text puts each listed misreading right only as a whole word, and reports a stale one", () => {
  const fixes = [{ layer: "до", print: "do", where: "p. 1" }, { layer: "R5D", print: "RSD", where: "p. 1" }];
  assert.deepEqual(printedText("до 0,5 375,00 (R5D) додатно", fixes), { text: "do 0,5 375,00 (RSD) додатно", missing: [] });
  assert.deepEqual(printedText("do 0,5", [{ layer: "i1i", print: "ili", where: "p. 1" }]), { text: "do 0,5", missing: ["i1i"] });
  // The data's own quotes come out of their documents' printed text this way: a quote that
  // keeps the layer's word, or a list that drops a fix, no longer matches.
  const bex = DATA.sources.bex_ups.layer_fixes;
  assert.ok(bex.some((fix) => fix.layer === "R5D" && fix.print === "RSD"));
  assert.equal(printedText("Cena sa PDV (R5D)", bex).text, "Cena sa PDV (RSD)");
});
