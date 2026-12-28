// Mends Serbian words that the model writes in two alphabets at once, such as "обavljanje"
// or "saобраћају", in the answer the visitor sees. The carriers' documents are in Serbian,
// some in Latin and some in Cyrillic script, and the model now and then switches script
// in the middle of a word, also inside a document's title in an English answer.
// Only the shown text changes: the answer kept in the model's history stays as it was.

// Serbian Cyrillic and its Latin spelling, letter for letter (Ђ is Đ, Љ is Lj, and so on).
const CYRILLIC = "АБВГДЂЕЖЗИЈКЛЉМНЊОПРСТЋУФХЦЧЏШ";
const LATIN = ["A", "B", "V", "G", "D", "Đ", "E", "Ž", "Z", "I", "J", "K", "L", "Lj", "M", "N", "Nj",
  "O", "P", "R", "S", "T", "Ć", "U", "F", "H", "C", "Č", "Dž", "Š"];

const TO_LATIN = new Map();
const TO_CYRILLIC = new Map();
for (let i = 0; i < CYRILLIC.length; i++) {
  const upper = CYRILLIC[i];
  const lower = upper.toLowerCase();
  TO_LATIN.set(upper, LATIN[i]);
  TO_LATIN.set(lower, LATIN[i].toLowerCase());
  TO_CYRILLIC.set(LATIN[i], upper);
  TO_CYRILLIC.set(LATIN[i].toUpperCase(), upper);
  TO_CYRILLIC.set(LATIN[i].toLowerCase(), lower);
}

const SERBIAN_CYRILLIC = new RegExp(`[${CYRILLIC}${CYRILLIC.toLowerCase()}]`, "u");
const SERBIAN_LATIN = /[A-Za-zČčĆćĐđŠšŽž]/u;
// Tags of an HTML report that sit inside a line of text; any other tag ends a line.
const INLINE_TAGS = new Set(["a", "b", "strong", "em", "i", "small", "code", "span"]);
const HTML_TAG = /<\/?([a-zA-Z][\w-]*)?[^>]*>/g;
const INLINE_MARK = "\uE000";
const BLOCK_MARK = "\uE001";
// Letters of a word, numbers, and the web addresses to leave alone.
const TOKEN = /https?:\/\/[^\s)\]>]+|\]\([^)\s]*\)|\p{L}+|\p{N}+/gu;

/**
 * Mends the visitor-facing text of the assistant's answers.
 */
export class ScriptRepair {
  /**
   * Spell a word in Latin script. Letters that are not Serbian Cyrillic stay as they are.
   *
   * :param word: A word in any script.
   * :return: The word with every Serbian Cyrillic letter in Latin, such as "obavljanje".
   */
  static toLatin(word) {
    const letters = [...word];
    // A capital Љ, Њ or Џ in a word of capitals is LJ, NJ or DŽ, not Lj.
    const capitals = letters.length > 1 && letters.every((c) => c === c.toUpperCase());
    return letters.map((c) => {
      const latin = TO_LATIN.get(c) ?? c;
      return capitals ? latin.toUpperCase() : latin;
    }).join("");
  }

  /**
   * Spell a word in Cyrillic script, reading lj, nj and dž as one letter each.
   *
   * :param word: A word in any script.
   * :return: The word in Serbian Cyrillic, or null when it has a Latin letter Serbian
   *   does not use, such as q or w.
   */
  static toCyrillic(word) {
    let out = "";
    for (let i = 0; i < word.length;) {
      const pair = TO_CYRILLIC.get(word.slice(i, i + 2));
      if (pair) {
        out += pair;
        i += 2;
        continue;
      }
      const c = word[i];
      if (/[A-Za-z]/.test(c) && !TO_CYRILLIC.has(c)) {
        return null;
      }
      out += TO_CYRILLIC.get(c) ?? c;
      i += 1;
    }
    return out;
  }

  /**
   * Tell which script a word is written in.
   *
   * :param word: A word.
   * :return: "cyrillic", "latin", "mixed" when it has letters of both, or null when it
   *   has neither, such as a number.
   */
  static scriptOf(word) {
    const cyrillic = SERBIAN_CYRILLIC.test(word);
    const latin = SERBIAN_LATIN.test(word);
    if (cyrillic && latin) {
      return "mixed";
    }
    return cyrillic ? "cyrillic" : latin ? "latin" : null;
  }

  /**
   * Mend an answer: put back each document title written in two scripts, then write each
   * word that mixes the two scripts in the script of its line.
   *
   * :param text: The answer as the model wrote it.
   * :param titles: The titles of the documents the answer may name, as the data gives them.
   * :return: The answer with those words mended; any other text is unchanged.
   */
  static text(text, titles = []) {
    if (typeof text !== "string") {
      return text;
    }
    const withTitles = ScriptRepair.titles(text, titles);
    return withTitles.split("\n").map(ScriptRepair.line).join("\n");
  }

  /**
   * Mend the text the visitor reads in the widgets of an answer (render_cruse): titles,
   * descriptions, labels, button texts, option texts, info fields, table cells, chart
   * texts, report Markdown and the text of HTML reports. What the page or the runtime acts
   * on stays as it was: ids, kinds, action names and arguments, field keys, enum values,
   * defaults, colors, icons and numbers. The runtime keeps its own copy of the widgets
   * with actions, so a submitted widget runs what the model proposed.
   *
   * :param presentation: The answer's presentation, {version, components}, or null.
   * :param titles: The titles of the documents the answer may name, as the data gives them.
   * :return: A mended copy; the presentation given is not changed.
   */
  static presentation(presentation, titles = []) {
    if (!presentation || !Array.isArray(presentation.components)) {
      return presentation;
    }
    const text = (value) => ScriptRepair.text(value, titles);
    const texts = (values) => (Array.isArray(values) ? values.map(text) : values);
    const isRecord = (value) => !!value && typeof value === "object" && !Array.isArray(value);
    // A copy of the object with each key it has mended by its rule; keys it lacks stay absent.
    const mended = (source, rules) => {
      const out = { ...source };
      for (const [key, mend] of Object.entries(rules)) {
        if (Object.hasOwn(source, key)) {
          out[key] = mend(source[key]);
        }
      }
      return out;
    };
    const option = (o) => {
      if (!isRecord(o)) {
        return o;
      }
      // A choice without a value sends its title: it sends the title as the model wrote it.
      const value = o.value === undefined && typeof o.title === "string" ? { value: o.title } : {};
      return { ...mended(o, { title: text, subtitle: text, meta: text }), ...value };
    };
    const field = (f) => (isRecord(f)
      ? mended(f, { title: text, description: text, "x-ui": (ui) => (isRecord(ui) ? mended(ui, { enumLabels: texts }) : ui) })
      : f);
    const rules = {
      title: text,
      description: text,
      label: text,
      confirmLabel: text,
      cancelLabel: text,
      confirmText: text,
      cancelText: text,
      choosePrefix: text,
      submitLabel: text,
      markdown: text,
      summary: text,
      unit: text,
      html: (html) => (typeof html === "string" ? ScriptRepair.html(html, titles) : html),
      columns: texts,
      labels: texts,
      rows: (rows) => (Array.isArray(rows) ? rows.map(texts) : rows),
      options: (options) => (Array.isArray(options) ? options.map(option) : options),
      fields: (fields) => (isRecord(fields)
        ? Object.fromEntries(Object.entries(fields).map(([key, value]) => [text(key), text(value)]))
        : fields),
      series: (series) => (Array.isArray(series) ? series.map((s) => (isRecord(s) ? mended(s, { name: text }) : s)) : series),
      schema: (schema) => (isRecord(schema) && isRecord(schema.properties)
        ? { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([key, f]) => [key, field(f)])) }
        : schema),
    };
    const components = presentation.components.map((component) => (isRecord(component) ? mended(component, rules) : component));
    return { ...presentation, components };
  }

  /**
   * Mend the text of an HTML report and leave its tags, attributes and addresses alone. A
   * block tag, such as a table cell, a paragraph or a list item, ends a line, so each cell
   * takes the script of its own words; an inline tag, such as b or a, only parts two words.
   *
   * :param html: The report's HTML.
   * :param titles: The document titles from the data.
   * :return: The HTML with the words of its text mended.
   */
  static html(html, titles = []) {
    const tags = html.match(HTML_TAG) || [];
    // Characters that are neither letters nor numbers stand in for the tags.
    const plain = html.replace(HTML_TAG, (tag, name) => (INLINE_TAGS.has(String(name).toLowerCase())
      ? INLINE_MARK : `${BLOCK_MARK}\n`));
    const restore = (text) => text.replace(new RegExp(`${BLOCK_MARK}\n`, "g"), BLOCK_MARK).split(/[\uE000\uE001]/);
    let parts = restore(ScriptRepair.text(plain, titles));
    if (parts.length !== tags.length + 1) {
      // A title across a tag would take the tag with it: mend word by word instead.
      parts = restore(ScriptRepair.text(plain));
    }
    return parts.map((part, i) => part + (i < tags.length ? tags[i] : "")).join("");
  }

  /**
   * Put back each title that the answer writes with words in both scripts, such as
   * "Cenovnik ... poštanskom саобраћају": the words match the title once spelled in Latin.
   * A title the answer writes in one script throughout is the visitor's script and stays.
   *
   * :param text: The answer.
   * :param titles: The document titles from the data.
   * :return: The answer with those titles as the data writes them.
   */
  static titles(text, titles) {
    const words = ScriptRepair.words(text);
    const spans = [];
    for (const title of new Set(titles)) {
      const titleWords = ScriptRepair.words(title).filter((w) => !w.skip);
      if (titleWords.length < 3) {
        continue;
      }
      const key = titleWords.map((w) => ScriptRepair.toLatin(w.text).toLowerCase());
      for (let i = 0; i + key.length <= words.length; i++) {
        const found = words.slice(i, i + key.length);
        if (found.some((w, k) => w.skip || ScriptRepair.toLatin(w.text).toLowerCase() !== key[k])) {
          continue;
        }
        const start = found[0].index;
        const end = found[found.length - 1].index + found[found.length - 1].text.length;
        // A title broken over lines is not this title.
        if (text.slice(start, end).includes("\n")) {
          continue;
        }
        const scripts = new Set(found.map((w) => ScriptRepair.scriptOf(w.text)).filter(Boolean));
        // Carriers name documents alike ("Opšti uslovi ..." in Latin, "Општи услови ..." in
        // Cyrillic): a title written mostly in the other script is that other document's title,
        // or the visitor's script, so the words are mended one by one instead.
        const own = ScriptRepair.scriptOf(titleWords.map((w) => w.text).join(""));
        const count = (script) => found.filter((w) => ScriptRepair.scriptOf(w.text) === script).length;
        const outvoted = (own === "latin" || own === "cyrillic") && count(own) < count(own === "latin" ? "cyrillic" : "latin");
        if ((scripts.size > 1 || scripts.has("mixed")) && !outvoted) {
          const last = titleWords[titleWords.length - 1];
          spans.push({ start, end, replacement: title.slice(titleWords[0].index, last.index + last.text.length) });
        }
      }
    }
    // Longest first, so a title that contains a shorter one wins; then right to left.
    spans.sort((a, b) => (b.end - b.start) - (a.end - a.start));
    const kept = spans.filter((span, i) => !spans.slice(0, i).some((o) => span.start < o.end && o.start < span.end));
    kept.sort((a, b) => b.start - a.start);
    let out = text;
    for (const span of kept) {
      out = out.slice(0, span.start) + span.replacement + out.slice(span.end);
    }
    return out;
  }

  /**
   * Write each word of one line that mixes the two scripts in the script most of the
   * line's other letters are in. Whole words in either script, numbers and web addresses
   * stay as they are.
   *
   * :param line: One line of the answer.
   * :return: The line with its mixed words mended.
   */
  static line(line) {
    const words = ScriptRepair.words(line);
    const mixed = words.filter((w) => !w.skip && ScriptRepair.scriptOf(w.text) === "mixed");
    if (!mixed.length) {
      return line;
    }
    let cyrillic = 0;
    let latin = 0;
    for (const w of words) {
      const script = w.skip ? null : ScriptRepair.scriptOf(w.text);
      if (script === "cyrillic") {
        cyrillic += w.text.length;
      } else if (script === "latin") {
        latin += w.text.length;
      }
    }
    let out = line;
    for (const w of mixed.reverse()) {
      const mended = ScriptRepair.mend(w.text, cyrillic, latin);
      if (mended) {
        out = out.slice(0, w.index) + mended + out.slice(w.index + w.text.length);
      }
    }
    return out;
  }

  /**
   * Write one mixed word in a single script: the line's, or else the one most of the
   * word's own letters are in.
   *
   * :param word: A word with letters of both scripts.
   * :param cyrillic: How many letters of the line's other words are Cyrillic.
   * :param latin: How many letters of the line's other words are Latin.
   * :return: The word in one script, or null when there is no clear script or the word
   *   has a letter Serbian does not use.
   */
  static mend(word, cyrillic, latin) {
    let target = cyrillic > latin ? "cyrillic" : latin > cyrillic ? "latin" : null;
    if (!target) {
      const own = [...word].filter((c) => SERBIAN_CYRILLIC.test(c)).length;
      const rest = [...word].filter((c) => SERBIAN_LATIN.test(c)).length;
      target = own > rest ? "cyrillic" : rest > own ? "latin" : null;
    }
    if (target === "latin") {
      return ScriptRepair.toLatin(word);
    }
    return target === "cyrillic" ? ScriptRepair.toCyrillic(word) : null;
  }

  /**
   * Split text into its words, numbers and web addresses, with where each starts.
   *
   * :param text: Any text.
   * :return: The tokens as {text, index, skip}; skip is true for numbers and addresses.
   */
  static words(text) {
    return [...text.matchAll(TOKEN)].map((m) => ({
      text: m[0],
      index: m.index,
      skip: !/^\p{L}+$/u.test(m[0]),
    }));
  }
}
