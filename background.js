// Basic Auth Autofill – Service Worker
// Fängt Basic-Auth-Abfragen ab und antwortet mit gespeicherten Zugangsdaten.

import { loadEntries, getVault, getKey, lock, rememberOrigin } from "./vault.js";

// Merkt sich, für welche Requests wir schon Zugangsdaten geschickt haben.
// Sind die Daten falsch, fragt der Server erneut – dann zeigen wir den
// normalen Chrome-Dialog statt in einer Endlosschleife zu landen.
const attempted = new Set();

function globToRegex(glob) {
  const escaped = glob
    .trim()
    .toLowerCase()
    .replace(/[.+^${}()|[\]\\]/g, "\\$&")
    .replace(/\*/g, ".*")
    .replace(/\?/g, ".");
  return new RegExp("^" + escaped + "$");
}

// Muster-Beispiele:
//   example.com            -> nur dieser Host (jeder Port)
//   *.example.com          -> alle Subdomains
//   intranet.local:8080    -> Host + bestimmter Port
//   https://example.com/admin/*  -> komplette URL mit Pfad
function matches(pattern, url) {
  const p = (pattern || "").trim().toLowerCase();
  if (!p) return false;
  if (p.includes("://")) {
    return globToRegex(p).test(url.href.toLowerCase());
  }
  const re = globToRegex(p);
  return re.test(url.host.toLowerCase()) || re.test(url.hostname.toLowerCase());
}

async function findCredentials(details) {
  const entries = await loadEntries();
  if (entries === null) {
    // Tresor gesperrt -> normaler Dialog, Icon zeigt das Schloss
    await updateBadge();
    return null;
  }
  let url;
  try {
    url = new URL(details.url);
  } catch {
    return null;
  }
  return (
    entries.find((e) => {
      if (e.enabled === false) return false;
      // Über unverschlüsseltes HTTP nur, wenn für den Eintrag erlaubt
      if (url.protocol !== "https:" && !e.allowHttp) return false;
      if (!matches(e.pattern, url)) return false;
      if (e.realm && details.realm && e.realm !== details.realm) return false;
      return true;
    }) || null
  );
}

chrome.webRequest.onAuthRequired.addListener(
  (details, respond) => {
    // Proxy-Authentifizierung nicht anfassen
    if (details.isProxy) {
      respond({});
      return;
    }
    // Nur Basic (und Digest) – andere Schemes ignorieren
    const scheme = (details.scheme || "").toLowerCase();
    if (scheme && scheme !== "basic" && scheme !== "digest") {
      respond({});
      return;
    }
    // Schon einmal probiert -> Daten falsch, normalen Dialog zeigen
    if (attempted.has(details.requestId)) {
      attempted.delete(details.requestId);
      respond({});
      return;
    }

    findCredentials(details)
      .then((entry) => {
        if (!entry) {
          respond({});
          return;
        }
        attempted.add(details.requestId);
        rememberOrigin(new URL(details.url).origin).catch(() => {});
        respond({
          authCredentials: { username: entry.username, password: entry.password }
        });
      })
      .catch((err) => {
        console.error("Basic Auth Autofill:", err);
        respond({});
      });
  },
  { urls: ["<all_urls>"] },
  ["asyncBlocking"]
);

function cleanup(details) {
  attempted.delete(details.requestId);
}
chrome.webRequest.onCompleted.addListener(cleanup, { urls: ["<all_urls>"] });
chrome.webRequest.onErrorOccurred.addListener(cleanup, { urls: ["<all_urls>"] });

// Icon-Farbe zeigt den Zustand:
//   rot    = gesperrt
//   grün   = entsperrt
//   orange = noch kein Master-Passwort eingerichtet
const TITLES = {
  locked: "Basic Auth Autofill – gesperrt (klicken zum Entsperren)",
  unlocked: "Basic Auth Autofill – entsperrt",
  setup: "Basic Auth Autofill – noch kein Master-Passwort (klicken zum Einrichten)"
};

function iconPaths(state) {
  const paths = {};
  for (const size of [16, 32, 48, 128]) paths[size] = `icons/${state}-${size}.png`;
  return paths;
}

async function updateBadge() {
  let state;
  if ((await getVault()) === null) state = "setup";
  else state = (await getKey()) === null ? "locked" : "unlocked";
  await chrome.action.setIcon({ path: iconPaths(state) });
  await chrome.action.setBadgeText({ text: "" });
  await chrome.action.setTitle({ title: TITLES[state] });
}

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "autolock") {
    await lock();
    await updateBadge();
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" || (area === "local" && "vault" in changes)) {
    updateBadge();
  }
});

chrome.runtime.onStartup.addListener(updateBadge);
chrome.runtime.onInstalled.addListener(updateBadge);
updateBadge();

// Klick auf das Icon öffnet die Einstellungen
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
