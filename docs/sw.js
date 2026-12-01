/* Notes de frais : service worker. Réseau d'abord (toujours la dernière version publiée),
   copie locale seulement si le téléphone est hors ligne. Changer VERSION à chaque publication. */
const VERSION = "1.3.1";
const CACHE = "ndf-" + VERSION;
const SHELL = ["./", "index.html", "app.css", "app.js", "lecture.js", "xlsx.js", "config.js", "manifest.webmanifest",
  "icons/icon-192.png", "icons/icon-512.png", "icons/logo-96.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith("ndf-") && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;   // lecteur de tickets, PDF et script Google : jamais interceptés
  // cache: "no-cache" : le navigateur revérifie chaque fichier auprès de GitHub (sinon copie gardée 10 min, page et code désaccordés)
  e.respondWith(fetch(req, { cache: "no-cache" }).then((res) => {
    if (res.ok) { const copie = res.clone(); caches.open(CACHE).then((c) => c.put(req, copie)); }
    return res;
  }).catch(() => caches.match(req, { ignoreSearch: true })));
});
