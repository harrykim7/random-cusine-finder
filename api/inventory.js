// GET /api/inventory?lat&lng&radiusKm -> which cuisines exist near a point.
import { getInventory, inventorySummary } from "../lib/inventory.js";
import { RADIUS } from "./restaurants.js";

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

export default async function handler(req, res) {
  const sp = new URL(req.url, "http://localhost").searchParams;
  const lat = Number(sp.get("lat")), lng = Number(sp.get("lng"));
  if (!sp.get("lat")?.trim() || !sp.get("lng")?.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return send(res, 400, { error: "lat and lng are required numbers" });
  }
  const r = Number(sp.get("radiusKm"));
  const radiusKm = sp.get("radiusKm") !== null && Number.isFinite(r) ? clamp(r, RADIUS.min, RADIUS.max) : RADIUS.default;
  try {
    const inv = await getInventory(clamp(lat, -90, 90), clamp(lng, -180, 180), radiusKm);
    send(res, 200, inv ? { ...inventorySummary(inv), radiusKm } : { available: false, radiusKm });
  } catch (e) {
    send(res, 502, { available: false, error: e.message });
  }
}
