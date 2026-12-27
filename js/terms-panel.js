// The carrier-terms card next to the assistant. It shows one rule from Pouzece Rules' open
// data (rules.json, the file that site's verify.py checks against the scanned documents)
// word for word, so the assistant never has to type a carrier's wording itself: the
// action's result tells the model what the card shows, never the quote.
import { RULES_SITE } from "./desk-page.js";

/** The partner's open data, as Pouzece Rules publishes it. */
export const RULES_DATA_URL = new URL("data/rules.json", RULES_SITE.link).href;

/** The topics Pouzece Rules covers, in its order; rules.json must name the same ones. */
export const TERMS_TOPICS = Object.freeze([
  "cod_payout_deadline",
  "delivery_attempts",
  "storage_period",
  "refused_return",
  "recipient_inspection",
  "liability_no_declared_value",
  "liability_declared_value",
  "complaint_deadline",
  "prohibited_contents",
  "max_dimensions_weight",
]);

/**
 * Create an element with a class and text, without parsing HTML.
 *
 * :param tag: Tag name.
 * :param className: Class names, or "".
 * :param text: Text content, or undefined.
 * :return: The element.
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * A link that opens in a new tab.
 *
 * :param text: The link text.
 * :param href: The address.
 * :return: The link.
 */
function link(text, href) {
  const node = el("a", "", text);
  node.href = href;
  node.rel = "noopener";
  node.target = "_blank";
  return node;
}

/**
 * Reads Pouzece Rules' open data and shows one carrier's rule in the card #terms-card.
 */
export class CarrierTerms {
  /**
   * Pouzece Rules, as the runtime's consent card names it: by host, which is also how the
   * runtime keys "Always allow". The partner network carrier_rules lives on this host.
   */
  static CONTACT = Object.freeze({
    peerOrigin: new URL(RULES_SITE.link).host,
    peerLabel: RULES_SITE.name,
  });

  /**
   * What the runtime's card for carrier_rules says first: that an allow also lets the page
   * read the published rules for the card next to the chat. The question for carrier_rules
   * follows it.
   */
  static READ_NOTE = "Also reads its published carrier rules for the card next to the chat. Question: ";

  /**
   * :param options: {fetch, remembered}. fetch reads rules.json; the browser's fetch by
   *   default. remembered(host) tells whether the visitor chose "Always allow" for a host on
   *   the runtime's consent card; site.js reads it from the runtime. Without it, only an
   *   answer passed to answered() opens the contact.
   */
  constructor(options = {}) {
    this.fetch = options.fetch || ((...args) => globalThis.fetch(...args));
    this.remembered = options.remembered || null;
    this.allowed = false;
    this.data = null;
    this.shown = null;
  }

  /**
   * Whether a consent card of the runtime is the one for Pouzece Rules' partner network, the
   * card whose answer also covers reading rules.json.
   *
   * :param info: The card's request, as the runtime passes it to its consent hook.
   * :return: True for a partner-network contact on Pouzece Rules' host.
   */
  static coversRead(info) {
    return Boolean(info) && info.kind === "network" && info.peerOrigin === CarrierTerms.CONTACT.peerOrigin;
  }

  /**
   * The request that card shows: the read note first, so a long question cut short on the
   * card never hides it.
   *
   * :param info: The runtime's request for Pouzece Rules' partner network.
   * :return: A copy whose requestText starts with READ_NOTE.
   */
  static withReadNote(info) {
    return { ...info, requestText: `${CarrierTerms.READ_NOTE}${info.requestText || ""}` };
  }

  /**
   * Keep the visitor's answer on the runtime's card for Pouzece Rules. The card is the one the
   * runtime shows during the message, with the message's clock stopped, so the page asks
   * nothing of its own while the assistant waits.
   *
   * :param decision: The card's answer: "allow" or "always" open the read, anything else
   *   closes it.
   */
  answered(decision) {
    this.allowed = decision === "allow" || decision === "always";
  }

  /**
   * Whether the page may read Pouzece Rules now: data already read needs no new contact; else
   * the visitor allowed Pouzece Rules on the runtime's card, now or with "Always allow".
   *
   * :return: True when the data is in hand or the contact is allowed.
   */
  mayRead() {
    if (this.data || this.allowed) {
      return true;
    }
    return typeof this.remembered === "function" && this.remembered(CarrierTerms.CONTACT.peerOrigin) === true;
  }

  /**
   * The link that opens one rule on Pouzece Rules.
   *
   * :param carrierId: A carrier id.
   * :param topic: A topic id.
   * :return: The URL.
   */
  static ruleUrl(carrierId, topic) {
    return `${RULES_SITE.link}#rule-${carrierId}-${topic}`;
  }

  /**
   * Read rules.json once per page load. A failed read is not kept, so the next call tries again.
   *
   * :return: The parsed data.
   */
  async load() {
    if (!this.data) {
      this.data = this.fetch(RULES_DATA_URL, { cache: "no-cache" }).then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      });
      this.data.catch(() => {
        // A contact that did not give the data: the next one needs a new answer.
        this.data = null;
        this.allowed = false;
      });
    }
    return this.data;
  }

  /**
   * Find one carrier's rule, or what the terms say instead where they do not cover the topic.
   *
   * :param data: The parsed rules.json.
   * :param carrierId: A carrier id.
   * :param topic: A topic id.
   * :return: {carrier, topic, published, short, text, quotes: [{quote, article, source}]} or null.
   *   short and text are Pouzece Rules' own English summary, not the documents' wording.
   */
  static find(data, carrierId, topic) {
    const carrier = (data.carriers || []).find((item) => item.id === carrierId);
    const topicInfo = data.topics ? data.topics[topic] : null;
    if (!carrier || !topicInfo) {
      return null;
    }
    const rule = carrier.rules ? carrier.rules[topic] : null;
    const gap = rule ? null : (carrier.gaps || []).find((item) => item.topic === topic);
    const entry = rule || gap;
    if (!entry) {
      return null;
    }
    const sourceOf = (id) => {
      const source = data.sources ? data.sources[id] : null;
      return source ? { id, title: source.title, url: source.url, date: source.doc_date || null } : null;
    };
    const quotes = [];
    if (entry.quote) {
      quotes.push({ quote: entry.quote, article: entry.article || null, source: sourceOf(entry.source) });
    }
    for (const extra of entry.extra_quotes || []) {
      quotes.push({ quote: extra.quote, article: extra.article || null, source: sourceOf(extra.source || entry.source) });
    }
    return {
      carrier: { id: carrier.id, name: carrier.name },
      topic: { id: topic, label: topicInfo.label_en },
      published: Boolean(rule),
      short: rule ? rule.short_en : null,
      text: rule ? rule.answer_en : gap.text_en,
      quotes,
    };
  }

  /**
   * Show one rule in the card and say what it shows. The result never carries the wording:
   * the visitor reads it on the card, taken from rules.json as published.
   *
   * :param args: {carrierId, topic}.
   * :return: {ok: true, shownOnPage, carrier, topic, published, short, answer, articles, documents, ruleUrl}
   *   or {ok: false, reason, ruleUrl}, also when the visitor has not allowed the contact.
   */
  async show(args) {
    const ruleUrl = CarrierTerms.ruleUrl(args.carrierId, args.topic);
    // The page contacts another origin only after the visitor allows it (spec §3.2), on the
    // runtime's card for carrier_rules. Not allowed, the card stays as it was and nothing is read.
    if (!this.mayRead()) {
      return {
        ok: false,
        reason: `The visitor has not allowed contacting ${RULES_SITE.name} on the card for carrier_rules, so the card next to the chat does not show the wording. Answer from carrier_rules' reply and give the rule's link.`,
        ruleUrl,
      };
    }
    let data;
    try {
      data = await this.load();
    } catch {
      const error = `${RULES_SITE.name} could not be reached, so this card cannot show the wording.`;
      this.render({ error, ruleUrl });
      return { ok: false, reason: `${error} Give the visitor the rule's link instead.`, ruleUrl };
    }
    const found = CarrierTerms.find(data, args.carrierId, args.topic);
    if (!found) {
      const error = `${RULES_SITE.name} has no entry for this carrier and topic.`;
      this.render({ error, ruleUrl });
      return { ok: false, reason: error, ruleUrl };
    }
    this.shown = { carrierId: args.carrierId, topic: args.topic };
    this.render({ found, ruleUrl });
    const documents = [];
    for (const item of found.quotes) {
      if (item.source && !documents.some((doc) => doc.url === item.source.url)) {
        documents.push({ title: item.source.title, url: item.source.url });
      }
    }
    return {
      ok: true,
      shownOnPage: "The card next to the chat shows this rule's exact wording from the documents.",
      carrier: found.carrier.name,
      topic: found.topic.label,
      published: found.published,
      short: found.short,
      answer: found.text,
      articles: [...new Set(found.quotes.map((item) => item.article).filter(Boolean))],
      documents,
      ruleUrl,
    };
  }

  /**
   * How the card names an article: "Article 13.2" for a number, the document's own word
   * otherwise, such as "Član 7".
   *
   * :param article: The article as rules.json gives it.
   * :return: The label.
   */
  static articleLabel(article) {
    return /^\d/.test(article) ? `Article ${article}` : article;
  }

  /**
   * Draw the card: a rule with its wording, or a plain refusal with the rule's link.
   *
   * :param view: {found, ruleUrl} or {error, ruleUrl}.
   */
  render(view) {
    const card = typeof document === "undefined" ? null : document.getElementById("terms-card");
    if (!card) {
      return;
    }
    card.replaceChildren();
    card.hidden = false;
    card.className = view.error ? "terms-card terms-card--error" : "terms-card";
    if (view.error) {
      card.append(el("p", "terms-eyebrow", "Carrier terms"), el("p", "terms-error", view.error));
      const open = el("p", "terms-links");
      open.append(link(`Open this rule on ${RULES_SITE.name}`, view.ruleUrl));
      card.append(open);
      return;
    }
    const { found } = view;
    card.append(el("p", "terms-eyebrow", `${found.topic.label} · from ${RULES_SITE.name}`), el("h3", "terms-title", found.carrier.name));
    card.append(el("p", "terms-answer", found.text));
    if (found.quotes.length) {
      card.append(el("p", "terms-label", found.published ? "Exact wording" : "What the terms say instead"));
    }
    // Quotes grouped by document, each document named once after its quotes.
    const groups = new Map();
    for (const item of found.quotes) {
      const key = item.source ? item.source.url : "";
      if (!groups.has(key)) {
        groups.set(key, { source: item.source, quotes: [] });
      }
      groups.get(key).quotes.push(item);
    }
    for (const group of groups.values()) {
      for (const item of group.quotes) {
        const figure = el("figure", "terms-quote");
        const block = el("blockquote", "", item.quote);
        block.setAttribute("lang", "sr");
        figure.append(block);
        if (item.article) {
          figure.append(el("figcaption", "", CarrierTerms.articleLabel(item.article)));
        }
        card.append(figure);
      }
      if (group.source) {
        const doc = el("p", "terms-source");
        doc.append(link(group.source.title, group.source.url));
        if (group.source.date) {
          doc.append(el("span", "num", ` · ${group.source.date}`));
        }
        card.append(doc);
      }
    }
    const links = el("p", "terms-links");
    links.append(link(`Open this rule on ${RULES_SITE.name}`, view.ruleUrl));
    card.append(links);
    // Restart the highlight, so a second rule shown in a row is noticed too: the class was
    // dropped above, and reading the layout makes the browser see it added anew.
    void card.offsetWidth;
    card.className = "terms-card terms-card--fresh";
  }
}

/** The single card object, as the assistant's action expects. */
export const TERMS = new CarrierTerms();
