// The printed wording of a scanned document, and the words of a quote the OCR text layer
// misread. Quotes in data/carriers.json give the printed wording; each source lists the
// misreadings put right (layer_fixes, each read by eye against the printed page), so
// scripts/verify-sources.mjs checks a quote against the text layer through that list and the
// tests refuse a quote that still holds a misreading. collectQuotes is the one list of every
// quote in the data, which both the verifier and the tests walk.

const CYRILLIC = /[\u0400-\u04ff]/;
const LATIN = /[a-zčćšžđ]/i;
/** Latin words a Cyrillic document prints: units and sizes such as "20 kg" and "60x50x50 cm". */
const LATIN_IN_CYRILLIC = /^\d*(?:kg|cm|mm|m)$|^\d+(?:x\d+)+(?:cm|mm)?$/;

/**
 * Escape a string for use inside a regular expression.
 *
 * :param text: Any text.
 * :return: The text with every special character escaped.
 */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The printed text: the text layer with each listed misreading replaced where it stands as a
 * whole word or phrase (not inside a longer word), in the listed order.
 *
 * :param layer: The document's text layer, whitespace collapsed.
 * :param fixes: The source's layer_fixes, [{layer, print, where}].
 * :return: {text, missing}: the printed text, and every listed misreading the layer does not hold.
 */
export function printedText(layer, fixes = []) {
  let text = layer;
  const missing = [];
  for (const fix of fixes) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(fix.layer)}(?![\\p{L}\\p{N}_])`, "gu");
    const next = text.replace(pattern, () => fix.print);
    if (next === text) {
      missing.push(fix.layer);
    }
    text = next;
  }
  return { text, missing };
}

/**
 * The words of a quote that the scanned text layer misread and the printed page does not
 * have: a word with letters of both alphabets ("већu"), a Latin word in a Cyrillic quote or a
 * Cyrillic word in a Latin one ("сепа" for "cena"), a digit or bracket among letters ("R5D",
 * "I(oja"), a semicolon inside a number ("100;00"), the letter O beside a digit, and "iii" for "ili".
 *
 * :param quote: A quote.
 * :return: The misread words; empty for a clean quote.
 */
export function misreadWords(quote) {
  const text = String(quote);
  // Each word without the punctuation around it ("(lomljivom)," is "lomljivom").
  const words = text.split(/\s+/).map((word) => word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
  // The quote's alphabet, from its words other than units and sizes ("до 2 kg" is Cyrillic).
  const letters = words.filter((word) => !LATIN_IN_CYRILLIC.test(word)).join(" ");
  const cyrillic = (letters.match(/[\u0400-\u04ff]/g) || []).length > (letters.match(/[a-zčćšžđ]/gi) || []).length;
  return words.filter((word) => {
    if (!word) {
      return false;
    }
    const mixed = CYRILLIC.test(word) && LATIN.test(word);
    const foreign = cyrillic ? LATIN.test(word) && !LATIN_IN_CYRILLIC.test(word) : CYRILLIC.test(word);
    const digitAmongLetters = /(?![xX])\p{L}\d+(?![xX])\p{L}/u.test(word) || /\d[OoО]|^[OoО]\d/.test(word) || /[<>()]|\d;\d/.test(word);
    return mixed || foreign || digitAmongLetters || word === "iii";
  });
}

/**
 * Collect every quote in the data with the source it belongs to.
 *
 * :param data: The parsed carriers.json.
 * :return: A list of {source, quote, where}.
 */
export function collectQuotes(data) {
  const found = [];
  const walk = (node, source, where) => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => walk(item, source, `${where}[${index}]`));
      return;
    }
    if (!node || typeof node !== "object") {
      return;
    }
    const here = node.source || source;
    for (const [key, value] of Object.entries(node)) {
      if ((key === "quote" || key.endsWith("_quote")) && typeof value === "string") {
        const own = key === "quote" ? null : node[`${key.slice(0, -"_quote".length)}_source`];
        found.push({ source: own || here, quote: value, where: `${where}.${key}` });
      } else if (key === "quotes" && Array.isArray(value)) {
        value.filter((item) => typeof item === "string").forEach((quote, index) => found.push({ source: here, quote, where: `${where}.quotes[${index}]` }));
      } else if (typeof value === "object") {
        walk(value, here, `${where}.${key}`);
      }
    }
  };
  for (const [id, source] of Object.entries(data.sources)) {
    if (source.doc_date_quote) {
      found.push({ source: id, quote: source.doc_date_quote, where: `sources.${id}.doc_date_quote` });
    }
  }
  data.carriers.forEach((carrier) => walk(carrier, null, carrier.id));
  return found;
}
