const MONTHS: Record<string, number> = {};
const add = (names: string, offset = 0) => names.split(" ").forEach((n, i) => (MONTHS[n] = i + 1 + offset));
add("january february march april may june july august september october november december");
add("januar februar märz april mai juni juli august september oktober november dezember");
add("janvier février mars avril mai juin juillet août septembre octobre novembre décembre");
add("enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre");
add("gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre");
add("janeiro fevereiro março abril maio junho julho agosto setembro outubro novembro dezembro");
add("januari februari maart april mei juni juli augustus september oktober november december");
add("января февраля марта апреля мая июня июля августа сентября октября ноября декабря");
MONTHS.setiembre = 9;
MONTHS.jan = 1;
MONTHS.feb = 2;
MONTHS.mar = 3;
MONTHS.apr = 4;
MONTHS.jun = 6;
MONTHS.jul = 7;
MONTHS.aug = 8;
MONTHS.sep = 9;
MONTHS.sept = 9;
MONTHS.oct = 10;
MONTHS.nov = 11;
MONTHS.dec = 12;

const pad = (n: number) => String(n).padStart(2, "0");

function iso(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Reads a written-out date in any of the locales e-readers export: "January 4, 2026",
 * "3 March 2026", "14. Februar 2026", "9 de marzo de 2026", "2026年3月9日", "2026-03-09".
 */
export function parseLooseDate(input: string): string | null {
  const s = input.normalize("NFC");
  const cjk = /(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(s);
  if (cjk) return iso(+cjk[1], +cjk[2], +cjk[3]);
  const isoMatch = /\b((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/.exec(s);
  if (isoMatch) return iso(+isoMatch[1], +isoMatch[2], +isoMatch[3]);
  const year = /\b((?:19|20)\d{2})\b/.exec(s);
  if (!year) return null;
  for (const m of s.matchAll(/\p{L}+/gu)) {
    const month = MONTHS[m[0].toLowerCase()];
    if (!month) continue;
    const before = s.slice(0, m.index);
    const after = s.slice(m.index + m[0].length);
    const dayBefore = /(\d{1,2})\.?\s+(?:de\s+)?$/u.exec(before);
    const dayAfter = /^\.?\s+(\d{1,2})\b(?!\s*[:.]\d)/u.exec(after);
    const day = dayBefore ? +dayBefore[1] : dayAfter ? +dayAfter[1] : null;
    if (day !== null) return iso(+year[1], month, day);
  }
  return null;
}

/** Year of a date string we couldn't fully read, if one is there. */
export function looseYear(input: string): number | null {
  const cjk = /(\d{4})\s*年/.exec(input);
  if (cjk) return +cjk[1];
  const m = /\b((?:19|20)\d{2})\b/.exec(input);
  return m ? +m[1] : null;
}
