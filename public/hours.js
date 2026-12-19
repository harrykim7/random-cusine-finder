// Tiny parser for the common subset of OpenStreetMap opening_hours strings, e.g.
//   "Mo-Fr 11:00-22:00; Sa,Su 12:00-23:00"   "24/7"   "Tu-Su 17:00-01:00; Mo off"
// isOpenAt() returns true / false, or null when the string uses syntax we don't understand
// (months, holidays, sunrise...), so callers show nothing rather than a wrong badge.
const DAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const TIME = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})\+?$/;

function parseDays(sel) {
  const days = new Set();
  for (const part of sel.split(",")) {
    if (part === "PH" || part === "SH") continue; // public/school holidays: ignored
    const [a, b] = part.split("-");
    const i = DAYS.indexOf(a), j = b === undefined ? i : DAYS.indexOf(b);
    if (i < 0 || j < 0) return null;
    for (let k = i; ; k = (k + 1) % 7) { days.add(k); if (k === j) break; } // wraps, e.g. Fr-Mo
  }
  return days;
}

function parseTimes(text) {
  if (/^(off|closed)$/i.test(text)) return [];
  const ranges = [];
  for (const part of text.split(",")) {
    const m = TIME.exec(part.trim());
    if (!m) return null;
    const from = +m[1] * 60 + +m[2];
    let to = +m[3] * 60 + +m[4];
    if (to <= from) to += 24 * 60; // runs past midnight
    ranges.push([from, to]);
  }
  return ranges;
}

/** Weekly schedule: array of 7 lists of [fromMin, toMin] (Monday first), or null. */
export function parseOpeningHours(spec) {
  if (typeof spec !== "string" || !spec.trim()) return null;
  const s = spec.trim();
  if (s === "24/7") return Array.from({ length: 7 }, () => [[0, 24 * 60]]);
  const week = Array.from({ length: 7 }, () => []);
  const rules = s.split(/\s*;\s*|,\s+(?=(?:Mo|Tu|We|Th|Fr|Sa|Su|PH)[\s,-])/).filter(Boolean);
  let prevAllDays = false;
  for (const rule of rules) {
    const m = /^((?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)(?:[-,](?:Mo|Tu|We|Th|Fr|Sa|Su|PH|SH))*)?\s*(.*)$/.exec(rule.trim());
    const days = m[1] ? parseDays(m[1]) : new Set([0, 1, 2, 3, 4, 5, 6]);
    const times = m[2] ? parseTimes(m[2]) : null; // days without times: unsupported
    if (!days || !times) return null;
    // Later rules override earlier ones for their days, except that consecutive rules with no
    // day selector ("11:00-14:30; 17:00-22:30", a common tagging slip for ",") add up.
    const additive = !m[1] && prevAllDays;
    for (const d of days) week[d] = additive ? [...week[d], ...times] : times;
    prevAllDays = !m[1];
  }
  return week;
}

export function isOpenAt(spec, date = new Date()) {
  const week = parseOpeningHours(spec);
  if (!week) return null;
  const day = (date.getDay() + 6) % 7, min = date.getHours() * 60 + date.getMinutes();
  if (week[day].some(([a, b]) => min >= a && min < b)) return true;
  const prev = (day + 6) % 7; // yesterday's ranges that run past midnight
  return week[prev].some(([, b]) => b > 24 * 60 && min < b - 24 * 60);
}
