// Checks every number in data/carriers.json against its source, as published today:
// downloads each source document, compares its SHA-256 with the one recorded, and checks
// that every quote recorded for that source is still in the document's printed text: for a
// scanned PDF, its OCR text layer with the misreadings listed under the source (layer_fixes,
// each read by eye against the printed page) put right. A listed misreading the layer does
// not hold is a problem too, so the list cannot keep a stale entry.
// Usage: node scripts/verify-sources.mjs   (needs pdftotext from poppler-utils for PDFs)
//
// The regulator's register (ceneusluga.rs) does not send its intermediate certificate.
// Browsers fetch it themselves; Node does not, so this script adds Sectigo's public
// intermediate (scripts/ca/, from the certificate's own AIA address) and keeps full TLS
// verification on.
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { collectQuotes, printedText } from "./quote-text.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const ca = `${root}scripts/ca/sectigo-public-server-authentication-ca-dv-r36.pem`;
if (!process.env.NODE_EXTRA_CA_CERTS) {
  const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, NODE_EXTRA_CA_CERTS: ca },
  });
  process.exit(child.status ?? 2);
}

/**
 * Collapse whitespace so a quote matches across line breaks and column padding.
 *
 * :param text: Any text.
 * :return: The text with runs of whitespace as one space.
 */
export function normalise(text) {
  return String(text).replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

/** Named HTML entities that Serbian pages use for letters and spaces. */
const HTML_ENTITIES = {
  nbsp: " ", amp: "&", quot: "\"", apos: "'", lt: "<", gt: ">", ndash: "-", mdash: "-",
  scaron: "š", Scaron: "Š", zcaron: "ž", Zcaron: "Ž", ccaron: "č", Ccaron: "Č", cacute: "ć", Cacute: "Ć", dstrok: "đ", Dstrok: "Đ",
};

/**
 * Download a document, keeping cookies across redirects: some carrier sites set a session
 * cookie and redirect to the same address before they serve the file, as browsers expect.
 *
 * :param url: The document's address.
 * :return: The response body as a Buffer.
 * :raises Error: On an HTTP error or more than 10 redirects.
 */
async function download(url) {
  let address = url;
  const cookies = new Map();
  for (let hop = 0; hop < 10; hop += 1) {
    const cookie = [...cookies].map(([name, value]) => `${name}=${value}`).join("; ");
    const response = await fetch(address, { redirect: "manual", headers: { "User-Agent": "pouzece-desk-verify/1.0", ...(cookie ? { Cookie: cookie } : {}) } });
    for (const line of response.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const at = pair.indexOf("=");
      cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim());
    }
    if (response.status >= 300 && response.status < 400 && response.headers.get("location")) {
      address = new URL(response.headers.get("location"), address).href;
      continue;
    }
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return Buffer.from(await response.arrayBuffer());
  }
  throw new Error("more than 10 redirects");
}

/**
 * Turn a downloaded document into plain text.
 *
 * :param bytes: The document.
 * :param kind: "pdf-text", "pdf-scan" or "html".
 * :return: Its text.
 */
function documentText(bytes, kind) {
  if (kind === "html") {
    return bytes.toString("utf8").replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ")
      .replace(/&#x([0-9a-f]+);/gi, (match, code) => String.fromCodePoint(parseInt(code, 16)))
      .replace(/&#(\d+);/g, (match, code) => String.fromCodePoint(Number(code)))
      .replace(/&([a-z]+);/gi, (match, name) => HTML_ENTITIES[name] ?? match);
  }
  const dir = mkdtempSync(join(tmpdir(), "pouzece-verify-"));
  try {
    writeFileSync(join(dir, "doc.pdf"), bytes);
    execFileSync("pdftotext", ["-layout", join(dir, "doc.pdf"), join(dir, "doc.txt")]);
    return readFileSync(join(dir, "doc.txt"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const data = JSON.parse(readFileSync(`${root}data/carriers.json`, "utf8"));
const quotes = collectQuotes(data);
let problems = 0;
let checked = 0;
for (const [id, source] of Object.entries(data.sources)) {
  let bytes;
  try {
    bytes = await download(source.url);
  } catch (error) {
    problems += 1;
    console.log(`UNREACHABLE ${id} ${source.url}: ${error.cause ? error.cause.code || error.cause.message : error.message}`);
    continue;
  }
  const sha = createHash("sha256").update(bytes).digest("hex");
  const same = sha === source.sha256;
  const printed = printedText(normalise(documentText(bytes, source.kind)), source.layer_fixes || []);
  const text = printed.text;
  for (const misreading of printed.missing) {
    problems += 1;
    console.log(`STALE FIX   ${id}: the listed misreading "${misreading}" is not in the text layer`);
  }
  const own = quotes.filter((item) => item.source === id);
  const missing = own.filter((item) => !text.includes(normalise(item.quote)));
  checked += own.length - missing.length;
  if (!same && source.kind !== "html") {
    problems += 1;
    console.log(`CHANGED     ${id}: the document is no longer the one recorded (sha256 ${sha.slice(0, 12)}, recorded ${String(source.sha256).slice(0, 12)}). Re-read it and update data/carriers.json.`);
  }
  for (const item of missing) {
    problems += 1;
    console.log(`MISSING     ${id} ${item.where}: "${item.quote}"`);
  }
  if (same || source.kind === "html") {
    console.log(`OK          ${id}: ${own.length - missing.length}/${own.length} quotes found${source.kind === "html" && !same ? " (page markup changed, quotes still checked)" : ""}`);
  }
}
console.log(`${checked} quotes found in their sources, ${problems} problem${problems === 1 ? "" : "s"}.`);
process.exit(problems ? 1 : 0);
