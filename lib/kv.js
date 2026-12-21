// Tiny key-value layer.
// Uses Upstash Redis / Vercel KV over REST when configured, so the cache and the
// Nominatim throttle are shared across serverless instances. Falls back to an
// in-memory store for local development.
//
// Env (either pair): KV_REST_API_URL + KV_REST_API_TOKEN  (Vercel KV)
//                    UPSTASH_REDIS_REST_URL + UPSTASH_REDIS_REST_TOKEN

const memory = new Map(); // key -> { value, expires }

function remote() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  return url && token ? { url: url.replace(/\/$/, ""), token } : null;
}

async function command(cfg, args) {
  const r = await fetch(cfg.url, {
    method: "POST",
    headers: { Authorization: `Bearer ${cfg.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(3000)
  });
  if (!r.ok) throw new Error(`KV error ${r.status}`);
  return (await r.json()).result;
}

function memGet(key) {
  const hit = memory.get(key);
  if (!hit) return undefined;
  if (hit.expires && hit.expires < Date.now()) { memory.delete(key); return undefined; }
  return hit.value;
}

export function kvBackend() { return remote() ? "redis" : "memory"; }

/** Returns the parsed JSON value, or null if missing. */
export async function kvGet(key) {
  const cfg = remote();
  if (cfg) {
    try {
      const v = await command(cfg, ["GET", key]);
      return v == null ? null : JSON.parse(v);
    } catch (e) { console.warn(e.message); return null; }
  }
  const v = memGet(key);
  return v === undefined ? null : v;
}

export async function kvSet(key, value, ttlSeconds) {
  const cfg = remote();
  if (cfg) {
    try { await command(cfg, ["SET", key, JSON.stringify(value), "EX", String(ttlSeconds)]); }
    catch (e) { console.warn(e.message); }
    return;
  }
  memory.set(key, { value, expires: Date.now() + ttlSeconds * 1000 });
}

/** Atomically takes a short-lived lock. Returns true if this caller got it. */
export async function kvLock(key, ms) {
  const cfg = remote();
  if (cfg) {
    try { return (await command(cfg, ["SET", key, "1", "NX", "PX", String(ms)])) === "OK"; }
    catch (e) { console.warn(e.message); return true; } // fail open: don't block searches on KV outages
  }
  if (memGet(key) !== undefined) return false;
  memory.set(key, { value: 1, expires: Date.now() + ms });
  return true;
}

/** Appends a JSON value to a capped list (newest first). */
export async function kvPush(key, value, max = 100000) {
  const cfg = remote();
  if (cfg) {
    try {
      await command(cfg, ["LPUSH", key, JSON.stringify(value)]);
      await command(cfg, ["LTRIM", key, "0", String(max - 1)]);
    } catch (e) { console.warn(e.message); }
    return;
  }
  const list = memGet(key) ?? [];
  list.unshift(value);
  list.length = Math.min(list.length, max);
  memory.set(key, { value: list, expires: 0 });
}

/** Atomically increments a counter that expires after ttlSeconds (set on first use). Returns the new value. */
export async function kvIncr(key, ttlSeconds) {
  const cfg = remote();
  if (cfg) {
    try {
      const n = await command(cfg, ["INCR", key]);
      if (n === 1) await command(cfg, ["EXPIRE", key, String(ttlSeconds)]);
      return n;
    } catch (e) { console.warn(e.message); return 0; } // fail open
  }
  const n = (memGet(key) ?? 0) + 1;
  memory.set(key, { value: n, expires: memory.get(key)?.expires || Date.now() + ttlSeconds * 1000 });
  return n;
}
