import { test } from "node:test";
import assert from "node:assert/strict";
import { isOpenAt } from "../public/hours.js";

// 2026-12-14 is a Monday.
const at = (day, hhmm) => { const [h, m] = hhmm.split(":").map(Number); return new Date(2026, 11, 14 + day, h, m); };

test("simple weekday ranges", () => {
  const s = "Mo-Fr 11:00-22:00; Sa,Su 12:00-23:00";
  assert.equal(isOpenAt(s, at(0, "10:59")), false);
  assert.equal(isOpenAt(s, at(0, "11:00")), true);
  assert.equal(isOpenAt(s, at(5, "11:30")), false);
  assert.equal(isOpenAt(s, at(6, "22:30")), true);
});

test("24/7, off days and split shifts", () => {
  assert.equal(isOpenAt("24/7", at(3, "03:00")), true);
  const s = "Tu-Su 11:30-14:00,17:00-21:30; Mo off";
  assert.equal(isOpenAt(s, at(0, "12:00")), false);
  assert.equal(isOpenAt(s, at(1, "15:00")), false);
  assert.equal(isOpenAt(s, at(1, "18:00")), true);
});

test("ranges past midnight carry into the next day", () => {
  const s = "Fr,Sa 18:00-02:00";
  assert.equal(isOpenAt(s, at(5, "01:30")), true);  // Saturday 01:30, from Friday
  assert.equal(isOpenAt(s, at(0, "01:30")), false); // Monday 01:30: Sunday isn't listed
  assert.equal(isOpenAt(s, at(5, "02:00")), false); // closes at 02:00
});

test("comma-separated rule groups and wrapping day ranges", () => {
  assert.equal(isOpenAt("Mo-Fr 10:00-20:00, Sa 10:00-14:00", at(5, "13:00")), true);
  assert.equal(isOpenAt("Fr-Mo 09:00-17:00", at(6, "10:00")), true);
  assert.equal(isOpenAt("Fr-Mo 09:00-17:00", at(2, "10:00")), false);
});

test("unknown syntax gives null instead of a guess", () => {
  assert.equal(isOpenAt("Jan-Mar Mo-Fr 10:00-18:00", at(0, "12:00")), null);
  assert.equal(isOpenAt("sunrise-sunset", at(0, "12:00")), null);
  assert.equal(isOpenAt("", at(0, "12:00")), null);
  assert.equal(isOpenAt("Mo-Fr", at(0, "12:00")), null);
});

test("consecutive rules without days add up (common tagging slip)", () => {
  const s = "11:00-14:30; 17:00-22:30";
  assert.equal(isOpenAt(s, at(2, "12:00")), true);
  assert.equal(isOpenAt(s, at(2, "16:00")), false);
  assert.equal(isOpenAt(s, at(2, "18:00")), true);
});
