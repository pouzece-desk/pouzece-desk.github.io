// Money and date formatting shared by the page and the assistant's results.
// Amounts follow the page's language, English: a comma between thousands, a dot before para.

const RSD = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const RSD_FIXED = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Format an amount in para as RSD, such as "1,100 RSD" or "1,234.50 RSD".
 *
 * :param para: Integer amount in para.
 * :return: The amount as text.
 */
export function rsd(para) {
  const value = para / 100;
  const text = Number.isInteger(value) ? RSD.format(value) : RSD_FIXED.format(value);
  return `${text} RSD`;
}

/**
 * Format an ISO date such as "2026-12-27" for people and for the model: "Sun, Dec 27, 2026".
 *
 * :param iso: A date as YYYY-MM-DD.
 * :return: The date with its weekday, or the input when it is not a date.
 */
export function humanDate(iso) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) {
    return String(iso);
  }
  const date = new Date(`${iso}T12:00:00Z`);
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
}

/**
 * Today's date in Belgrade, as YYYY-MM-DD, worked out from the clock on each call.
 *
 * :param now: The current Date.
 * :return: The date as YYYY-MM-DD.
 */
export function belgradeToday(now) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Belgrade", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
