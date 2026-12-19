// POST /api/event: one anonymous usage event per results page.
// Only whitelisted, non-identifying fields are kept: never coordinates, addresses or IPs.
// Stored in KV (list "events") when configured, else appended to .data/events.jsonl locally.
import { appendFile, mkdir } from "node:fs/promises";
import { kvBackend, kvPush } from "../lib/kv.js";
import { countries, canonicalCuisine } from "../lib/cuisines.js";

export const TIERS = ["exact", "exact-wider", "fallback", "none"];
const CODES = new Set(countries.map((c) => c.code));
const MAX_BODY = 2048;

/** Returns a clean event, or null if the payload is invalid. Unknown fields are dropped. */
export function cleanEvent(body, now = Date.now()) {
  if (!body || typeof body !== "object") return null;
  const { country, matchedCuisine, tier, resultCount, radiusKm, guaranteed } = body;
  if (!CODES.has(country) || !TIERS.includes(tier)) return null;
  const cuisine = matchedCuisine == null ? null : canonicalCuisine(matchedCuisine);
  if (matchedCuisine != null && !cuisine) return null;
  if (!Number.isInteger(resultCount) || resultCount < 0 || resultCount > 100) return null;
  if (typeof radiusKm !== "number" || !(radiusKm >= 1 && radiusKm <= 25)) return null;
  return { country, matchedCuisine: cuisine, tier, resultCount, radiusKm, guaranteed: guaranteed === true, timestamp: new Date(now).toISOString() };
}

async function readBody(req) {
  let size = 0; const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "null");
}

export default async function handler(req, res) {
  if (req.method !== "POST") { res.statusCode = 405; res.setHeader("Allow", "POST"); return res.end(); }
  let event;
  try { event = cleanEvent(await readBody(req)); } catch { event = null; }
  if (!event) { res.statusCode = 400; return res.end(); }
  try {
    if (kvBackend() === "redis") await kvPush("events", event);
    else {
      await mkdir(".data", { recursive: true });
      await appendFile(".data/events.jsonl", JSON.stringify(event) + "\n");
    }
  } catch (e) { console.warn("event not stored:", e.message); } // e.g. read-only filesystem without KV
  res.statusCode = 204;
  res.end();
}
