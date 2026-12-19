import { searchRestaurants } from "../lib/search.js";

// Works as a Vercel serverless function and is reused by server.js locally.
export default async function handler(req, res) {
  const url = new URL(req.url, "http://localhost");
  const lat = parseFloat(url.searchParams.get("lat"));
  const lng = parseFloat(url.searchParams.get("lng"));
  const cuisines = (url.searchParams.get("cuisines") || "").split(",").filter(Boolean);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !cuisines.length) {
    res.statusCode = 400;
    res.setHeader("Content-Type", "application/json");
    return res.end(JSON.stringify({ error: "lat, lng and cuisines are required" }));
  }
  try {
    const places = await searchRestaurants({ lat, lng, cuisines });
    res.statusCode = 200;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(places));
  } catch (e) {
    res.statusCode = 502;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: e.message }));
  }
}
