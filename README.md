# Pouzece Desk

An open agentic website for small online sellers in Serbia. In a survey of payment card
users there, 63% chose cash to the courier (pouzeće) for online purchases
([MasterIndex Srbija, December 2025](https://biznis.kurir.rs/9863274/masterindex-srbija-beskontaktno-placanje-kljucna-funkcionalnost-za-61-korisnika-sigurnost-i-brzina)).
Shipping, the cash-on-delivery fee and the fee for paying the collected money to the
seller's account add up differently at every carrier. The desk
compares five carriers for one parcel from the price lists they file with the regulator,
with a link to the source of every number, and keeps a ledger of the money still with
carriers.

The page works on its own, without an AI key. The assistant in the page does the same with
the same rules, and asks a second site, [Pouzece Rules](https://pouzece-rules.github.io/),
what a carrier's general terms say.

Live site: https://pouzece-desk.github.io/

## What it is

- **The page** (`index.html`): a calculator (when the parcel should arrive, from and to for
  same-day delivery, weight, cash-on-delivery amount, address, parcel locker or post office,
  optional box size) that lists every carrier cheapest first, with when it delivers, shipping, the cash-on-delivery fee, the payout fee, what the seller keeps, the
  surcharges the total leaves out, and the source documents; "Lowest total" marks the cheapest
  only when two carriers or more are priced. Carriers that cannot take the parcel say why. A ledger records parcels, with when each arrives, in this browser only: entries cannot be deleted,
  only marked paid out or returned, and export to CSV. A sources table lists every document.
- **The assistant**: a chat in the page that runs in the visitor's browser on the visitor's
  own LLM key (BYOK). It answers only from the site's actions, never from the model's own
  knowledge, and the browser asks the visitor to confirm before anything is written to the
  ledger. The visitor's messages and the page data the assistant reads go to the LLM
  provider the visitor picks in the settings. Nothing goes to the carriers.
- **Data**: `data/carriers.json` is the source of truth: Post Express (Pošta Srbije),
  D Express, City Express, AKS Express Kurir and BEX Express. Every price, fee and limit has
  a quote of the document's printed wording and its source: the carrier's price list in the
  regulator's public register (RATEL, ceneusluga.rs) or the carrier's own website. Where a
  scanned price list's OCR text layer misreads a word ("R5D" for "RSD"), the quote gives the
  printed word, read by eye against the page, and the source lists each such correction
  (`layer_fixes`), which `scripts/verify-sources.mjs` applies when it checks the quotes. A
  carrier without a public document for something is shown as "No published data", never
  guessed.
- **Delivery times**: carriers are compared only within one delivery time, chosen first: next
  working day, same day, same day by a set hour, at an agreed time, or within 5 working days.
  A same-day price and a next-day price buy different things, so they are never ranked
  together. Each service in `data/carriers.json` names its time (`timing`) and quotes the
  carrier's own promise and its conditions (`delivery`: hours, area, cash on delivery,
  caveats) from its general terms, price list or website. Where a carrier offers a time only
  in some towns (D Express same day in Belgrade and Novi Sad, Pošta's "Данас за одмах"
  inside one town), the visitor says from and to, and a carrier off the route says so with
  the line of the document that limits it. A carrier that publishes no service for a time,
  or does not publish whether cash on delivery works with it, shows "No published data"
  with no price. Pošta's 5-working-day service is its cash-on-delivery parcel (Откупни
  пакет): its weight price covers the collection, so the fee on the amount is the
  declared-value fee on a declared value equal to the amount.

### The agent network

Network `pouzece_desk`, front agent `pouzece_desk_assistant`, default model
`alibaba/qwen3.8-flash` on hosted Otari (the visitor can pick another provider and model).

| Action | Effect | What it does |
| --- | --- | --- |
| `get_desk_state` | read | Today's date, the carriers and what each publishes, the date prices were retrieved, the comparison on the page and the ledger totals and latest entries. It holds no fees: for cash on delivery it says only whether a carrier offers it, so every amount, with the rule behind it, comes from `quote_parcel` or `cod_fees`. |
| `quote_parcel` | read | Prices one parcel with every carrier, with each rule and its source document, and the carriers that cannot take it and why. Changes nothing. |
| `cod_fees` | read | Gives every carrier's cash-on-delivery fee and payout fee on one amount, lowest first, with each rule and its source document. These fees depend on the amount alone, so it takes no weight or destination: asked only for a cash-on-delivery fee, a model otherwise filled `quote_parcel`'s required weight with a figure the visitor never gave. Changes nothing. |
| `show_quote_on_page` | write | Fills the page's calculator with the same parcel and shows the comparison there. |
| `show_carrier_terms` | write | Shows one carrier's rule from Pouzece Rules' open data (`data/rules.json`) in the card next to the chat: the summary and the exact wording from the carrier's documents, with the article and links (`js/terms-panel.js`). It reads Pouzece Rules only after the visitor allowed Pouzece Rules on the runtime's consent card for `carrier_rules`, which says under the host that an allow also reads the published rules for this card (or chose Always allow for its host): one card, shown while the message's clock is stopped, and no second card of the page's own. Not allowed, the card stays closed, nothing is read, and the result tells the assistant to answer from `carrier_rules`' reply with the rule's link. Returns the summary, articles, documents and the rule's link, never the wording. |
| `record_parcel` | irreversible | Records one parcel in the ledger, under the seller's own reference. The page's own dialog shows the details and runs the page's own check first. |
| `close_ledger_entry` | irreversible | Marks an awaiting entry as paid out or returned, after the visitor confirms. |

The assistant cannot create shipments or labels, book pickups, track parcels, contact
carriers or buyers, handle money, or give contract prices, and says so.

The assistant types no quote. A model retypes long Serbian wording with mistakes, and it
sets quotes as `> ` blocks that the runtime's Markdown subset does not draw. So the wording
reaches the visitor only from the data, word for word: a carrier's terms in the card that
`show_carrier_terms` fills, the price lists in the calculator and the sources table. Asked
for the exact wording, the assistant points to that card and retells what Pouzece Rules
answers in the visitor's language, with the article and link.

### Other agent sites

The network URL is `https://pouzece-desk.github.io/pouzece_desk`. Other agent sites can run it from their own chat
after their visitor agrees on a consent card. Its bridge (`bridge/bridge-actions.js`)
shares three reads with every site, since they return only public prices: `get_desk_state`
without the ledger, `quote_parcel` and `cod_fees`. The ledger and the writes stay on this page.

## Linked site

The desk calls one partner site, Pouzece Rules, for what a carrier's general terms say,
such as how long a parcel is kept or what happens when a buyer refuses it.

- **Partner network**: `https://pouzece-rules.github.io/carrier_rules`, listed in
  `allowed_peers` in `agent-manifest.json` and labelled "Pouzece Rules" in
  `pouzece_desk.hocon`. `peer_policy.mode` is `closed`, so no other site is called.
- **The consent card** comes before any contact. It shows the label, the partner's host
  and the first 140 characters of the request. **Always allow** skips the card for every
  partner on that host until the page is reloaded. The carrier-terms card's read of
  `data/rules.json` is a contact too, so the card for the partner network asks for it: under
  the host it says "Also reads its published carrier rules for the card next to the chat",
  outside the request, so the card still shows the question's first 140 characters, and its
  answer is the one the carrier-terms card goes by; an **Always allow** for the host
  `pouzece-rules.github.io` covers both (`CarrierTerms` in `js/terms-panel.js`,
  `AssistantMount.consent`, `AssistantMount.noteReadOnCard` and `AssistantMount.wire` in
  `site.js`). The page shows no card of its own: the runtime's card stops the message's 90-second clock
  while the visitor reads it, and a card of the page's own would not.
- **The request** is a short question, such as which carriers publish a storage period.
  The assistant is told never to put names, emails, phone numbers or booking codes in
  it. The runtime does not filter it, so the visitor checks it on the card. These partner
  rules are the agentify-website template's text, kept unchanged as the spec requires, so
  they also speak of bookings; the desk's own line adds that Pouzece Rules only reads
  published terms and books nothing.
- **The wording** of a rule the partner answers about is shown by the desk itself: the
  card next to the chat reads `https://pouzece-rules.github.io/data/rules.json`, the file
  Pouzece Rules' `tools/verify.py` checks against the documents, once per page load and
  only after the visitor allows it. If that file cannot be read, the card says so and
  links the rule on Pouzece Rules, and the next read asks again.
- **Where it runs**: the partner's network runs in this browser, on the visitor's key,
  with only the two reads its bridge shares (`get_carrier_rules`, `compare_topic`). Both
  return public terms; the partner shares no write. A call costs more tokens than the
  card's estimate, since the partner's own assistant also reads and answers.
- **Two linked sites on one machine**: open them under different host names, so the
  runtime's key cookie of one does not reach the other. Point the desk at the local
  partner (`http://localhost:8482/carrier_rules` in `pouzece_desk.hocon` and
  `http://localhost:8482` in `allowed_peers`), rebuild, then serve:

      node skills/agentify-website/scripts/serve_site.mjs /path/to/pouzece-desk --port 8480 --open-as 127.0.0.1
      node skills/agentify-website/scripts/serve_site.mjs /path/to/pouzece-rules --port 8482 --open-as localhost
      node skills/agentify-website/scripts/check_partner.mjs http://localhost:8482/carrier_rules --origin http://127.0.0.1:8480

## Build

You need Node.js 22 or newer and a checkout of
[cognizant-ai-labs/agentic-web](https://github.com/cognizant-ai-labs/agentic-web).

    AGENTIC_WEB_DIR=/path/to/agentic-web node scripts/build.mjs          # writes everything
    AGENTIC_WEB_DIR=/path/to/agentic-web node scripts/build.mjs --check  # the same, and fails on any problem

`scripts/build-data.mjs` checks `data/carriers.json` and writes `data/carriers.js`. Then the
agentify-website build turns `pouzece_desk.hocon` into `pouzece_desk.network.json` and
writes `agent-mcp.json`, `.well-known/nsdeploy*.json`, `bridge/action-bridge.html` and
`bridge/agent-manifest.json`. Do not edit those files, or `data/carriers.js`, by hand.

## Check it

    node --test tests/

The tests use the real runtime and the real page code with a scripted model, and call no
LLM: pricing, the ledger, the page's own forms, each action, the confirmation dialogs and
the partner link.

To check the data against the documents as published today:

    node scripts/verify-sources.mjs

It downloads every source, compares its SHA-256 with the one recorded and checks that every
quote is still in the document's printed text (the text layer with the source's `layer_fixes`
put right; a listed misreading the layer no longer holds is reported). It needs pdftotext (poppler-utils); `scripts/ca`
holds the intermediate certificate the regulator's register does not send.

## Run it locally

From the root of the agentic-web checkout:

    node skills/agentify-website/scripts/serve_site.mjs /path/to/pouzece-desk --port 8080

Then open http://127.0.0.1:8080/. The calculator, the ledger and the sources work without
a key. For the assistant, enter your own key under AI model settings. On a local host name
the runtime also keeps the key in a cookie any local site can read, so use a key with a low
spending limit, and afterwards delete the saved setup and close the tab.

## Serbian in two scripts

The carriers' documents are in Serbian, some in Latin script and some in Cyrillic, and the
model now and then switches script in the middle of a word, also inside a document's title
in an English answer ("poštansком saобраћају"). The page mends the answer it shows when the
turn completes (`ScriptRepair` in `js/script-repair.js`, `AssistantMount.repairAnswers` in
`site.js`): a title the answer writes with words in both scripts goes back to how the data
writes it (this site's price lists, and Pouzece Rules' terms once the carrier-terms card has
read them), and a word that mixes the scripts takes the script of its line, letter for
letter with lj, nj and dž as one letter. Whole words in either script, English, numbers and
web addresses stay as they are, so a typo within one script stays too. The widgets of the
answer (`render_cruse`) are mended the same way, in the text the visitor reads: titles,
labels, buttons, options, info fields, table cells, chart texts and reports, where each cell,
paragraph or list item of an HTML report is a line of its own. What the page and the runtime
act on stays: ids, action names and arguments, field keys, enum values, defaults and values.
A title written mostly in the other script is left to the word-by-word mending, since carriers
name documents alike in both scripts ("Opšti uslovi ..." of D Express and "Општи услови ..."
of Pošta Srbije): putting it back would turn a Cyrillic line into Latin.
The answer in the model's history, which the runtime keeps for the next message, and the
widgets the runtime keeps to run their actions are the ones the model wrote.

## Files

| Path | What it is |
| --- | --- |
| `index.html`, `styles.css`, `favicon.svg` | The page |
| `js/` | Pricing, quotes, ledger, formatting, the page object and the script repair of answers |
| `site.js` | Mounts the assistant, its confirmation dialogs and the script repair of answers |
| `site-actions.js` | The page's actions for the assistant |
| `pouzece_desk.hocon` | The agent network; `pouzece_desk.network.json` is built from it |
| `agent-manifest.json`, `links.json` | Discovery, partners and linking |
| `bridge/` | What other agent sites may call |
| `data/carriers.json` | The data; `data/carriers.js` is built from it |
| `scripts/` | Build and source check |
| `tests/` | The tests |
| `runtime/` | The agentic-web browser runtime, unmodified |

## Hosting

The site is static and served by GitHub Pages from the repository root. `.nojekyll` keeps
`.well-known/` in the published site. GitHub Pages sends `Access-Control-Allow-Origin: *`
on every file, which the agent files need so that other sites can read them. It cannot send
the `Content-Security-Policy` the agentify-website skill suggests for
`runtime/sandbox-worker.js`; on a host that can, add it as
`bundle_and_hosting.md` in the skill says.

## Limits

- Published prices only: contract prices, promotions and surcharges a carrier does not
  publish can differ. Every quote says so and gives the date prices were retrieved.
- The ledger lives in this browser's storage. Another browser or a cleared storage starts
  empty; export to CSV to keep a copy.
- The desk sends nothing to carriers and creates no shipments.
- Pošta's 5-working-day parcel is priced only with cash on delivery: the price list's prepaid
  parcel (Пакет) is not in the data. Same-day areas of Pošta are set by an act of Pošta that
  its published terms do not list, and each such price says so.

## License

MIT (see `LICENSE`). The files in `runtime/` are an unmodified copy of the agentic-web
browser runtime under the Apache License 2.0 (see `NOTICE` and `runtime/LICENSE.txt`).
