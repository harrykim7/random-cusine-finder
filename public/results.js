const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const lat = parseFloat(params.get("lat")), lng = parseFloat(params.get("lng"));
const countries = await fetch("data/countries.json").then((r) => r.json());
const country = countries.find((c) => c.code === params.get("country"));

if (!country || !Number.isFinite(lat) || !Number.isFinite(lng)) {
  location.replace("index.html");
  throw new Error("missing params");
}

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const wikiUrl = (t) => "https://en.wikipedia.org/wiki/" + encodeURIComponent(t.replace(/ /g, "_"));

// ---- Map ----
const map = L.map("map").setView([lat, lng], 12);
L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
  maxZoom: 19, attribution: "&copy; OpenStreetMap contributors"
}).addTo(map);
L.circleMarker([lat, lng], { radius: 8, color: "#fff", weight: 3, fillColor: "#2b7de9", fillOpacity: 1 })
  .addTo(map).bindTooltip("You are here");

// ---- Sidebar header + facts ----
document.title = `${country.name} · Random Cuisine`;
const head = $("head");
head.append(el("div", "flag", country.flag), el("h1", "", country.name), el("p", "cuisine-name", country.cuisine + " cuisine · " + country.region));
const place = params.get("place");
if (place) head.append(el("p", "from", "Searching near " + place.split(",").slice(0, 2).join(",")));

const facts = $("facts");
const similar = el("div", "block");
similar.append(el("h3", "", "🌐 Similar cuisines"));
const chips = el("div", "chips");
country.similar.forEach((s) => chips.append(el("span", "chip", s)));
similar.append(chips);
const info = el("div", "block");
info.append(el("h3", "", "📖 Cuisine essentials"));
const dl = el("dl");
for (const [k, v] of [["Flavors", country.flavors], ["Staples", country.staples.join(", ")], ["Fun fact", country.fact]]) {
  dl.append(el("dt", "", k), el("dd", "", v));
}
info.append(dl);
const more = el("a", "more", `Read about ${country.cuisine} cuisine ↗`);
more.href = wikiUrl(country.cuisineWiki); more.target = "_blank"; more.rel = "noopener";
info.append(more);
facts.append(similar, info);

// ---- Dishes (images + summaries from Wikipedia) ----
for (const d of country.dishes) {
  const card = el("article", "dish");
  const img = el("div", "dish-img", "🍽️");
  const body = el("div", "dish-body");
  const title = el("h4", "", d.name);
  if (d.vegetarian) title.append(el("span", "veg", "🌱 Vegetarian"));
  body.append(title, el("p", "", d.description));
  const link = el("a", "more", "Learn more ↗");
  link.href = wikiUrl(d.wiki); link.target = "_blank"; link.rel = "noopener";
  body.append(link);
  card.append(img, body);
  $("dishes").append(card);

  fetch("https://en.wikipedia.org/api/rest_v1/page/summary/" + encodeURIComponent(d.wiki.replace(/ /g, "_")))
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((s) => {
      if (s.thumbnail?.source) {
        const im = new Image();
        im.alt = d.name;
        im.onload = () => { img.textContent = ""; img.append(im); };
        im.src = s.thumbnail.source;
      }
      if (s.extract) {
        const ex = el("p", "extract", s.extract.length > 220 ? s.extract.slice(0, 217).replace(/\s+\S*$/, "") + "…" : s.extract);
        body.insertBefore(ex, link);
      }
    })
    .catch(() => {});
}

// ---- Restaurants ----
const markers = [];
const pinIcon = L.divIcon({ className: "pin", html: "🍴", iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -14] });

function renderPlaces(found) {
  const ul = $("places");
  if (!found.places.length) {
    $("notice").textContent = "Nothing found nearby. Try a different location, or cook one of these dishes at home!";
    return;
  }
  $("notice").textContent = found.cuisine === country.cuisine
    ? `Showing ${country.cuisine} restaurants near you.`
    : `No ${country.cuisine} spots nearby, so here are ${found.cuisine} restaurants instead.`;
  const bounds = L.latLngBounds([[lat, lng]]);
  found.places.forEach((p) => {
    const m = L.marker([p.lat, p.lng], { icon: pinIcon }).addTo(map);
    const pop = el("div", "popup");
    pop.append(el("strong", "", p.name), el("div", "", p.address || ""), el("div", "meta", `${p.distanceKm} km away${p.rating ? " · ★ " + p.rating : ""}`));
    const dir = el("a", "", "Directions ↗");
    dir.href = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}`; dir.target = "_blank"; dir.rel = "noopener";
    pop.append(dir);
    m.bindPopup(pop);
    markers.push(m);
    bounds.extend([p.lat, p.lng]);

    const li = el("li");
    const name = el("button", "place", p.name);
    name.append(el("span", "meta", `${p.distanceKm} km${p.address ? " · " + p.address : ""}`));
    name.addEventListener("click", () => { map.setView([p.lat, p.lng], Math.max(map.getZoom(), 15)); m.openPopup(); });
    li.append(name);
    ul.append(li);
  });
  map.fitBounds(bounds.pad(0.2));
}

$("notice").textContent = "Searching for restaurants…";
try {
  const order = [country.cuisine, ...country.similar];
  const r = await fetch(`/api/restaurants?lat=${lat}&lng=${lng}&cuisines=${encodeURIComponent(order.join(","))}`);
  if (!r.ok) throw new Error((await r.json()).error || "Search failed");
  const by = await r.json();
  const hit = order.find((c) => by[c]?.length >= 2) ?? order.find((c) => by[c]?.length);
  renderPlaces(hit ? { cuisine: hit, places: by[hit] } : { cuisine: null, places: [] });
} catch (e) {
  $("notice").textContent = "Restaurant search failed. The free map service may be busy; try again in a moment.";
}

// ---- Spin again ----
$("again").addEventListener("click", () => {
  const pool = countries.filter((c) => c.code !== country.code);
  const pick = pool[Math.floor(Math.random() * pool.length)];
  params.set("country", pick.code);
  location.search = params.toString();
});
