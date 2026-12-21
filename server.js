// Tiny local dev server: serves /public and the /api/* functions.
import http from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
try { process.loadEnvFile(); } catch {} // loads .env if present (Node 20.12+)
import restaurants from "./api/restaurants.js";
import inventory from "./api/inventory.js";
import event from "./api/event.js";
import geocode from "./api/geocode.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "public");
const types = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json" };

http.createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://localhost");
  if (pathname === "/api/restaurants") return restaurants(req, res);
  if (pathname === "/api/inventory") return inventory(req, res);
  if (pathname === "/api/event") return event(req, res);
  if (pathname === "/api/geocode") return geocode(req, res);
  const file = path.join(root, pathname === "/" ? "index.html" : pathname);
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
  try {
    const body = await readFile(file);
    res.setHeader("Content-Type", types[path.extname(file)] ?? "application/octet-stream");
    res.end(body);
  } catch { res.statusCode = 404; res.end("Not found"); }
}).listen(process.env.PORT || 3000, () => console.log("http://localhost:" + (process.env.PORT || 3000)));
