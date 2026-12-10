// Basic Auth Autofill – Service Worker
// Fängt Basic-Auth-Abfragen ab und antwortet mit gespeicherten Zugangsdaten.

import { loadEntries, getVault, getKey, lock, rememberOrigin } from "./vault.js";
import { matches, isUsable } from "./match.js";
import { openPopout, getPopoutId, saveSize } from "./popout.js";

// Merkt sich, für welche Requests wir schon Zugangsdaten geschickt haben.
// Sind die Daten falsch, fragt der Server erneut – dann zeigen wir den
// normalen Chrome-Dialog statt in einer Endlosschleife zu landen.
const attempted = new Set();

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
      // Pausiert oder unverschlüsseltes HTTP ohne Freigabe -> nicht verwenden
      if (!isUsable(e, url)) return false;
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
    rememberChallenge(details).catch(() => {});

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

// Merkt sich pro Tab die letzte Login-Abfrage, damit das Popup
// "Diese Seite verlangt einen Login" anzeigen und den Realm vorschlagen kann.
async function rememberChallenge(details) {
  if (details.tabId < 0 || details.type !== "main_frame") return;
  const { challenges = {} } = await chrome.storage.session.get("challenges");
  challenges[details.tabId] = { url: details.url, realm: details.realm || "", at: Date.now() };
  await chrome.storage.session.set({ challenges });
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { challenges = {} } = await chrome.storage.session.get("challenges");
  if (tabId in challenges) {
    delete challenges[tabId];
    await chrome.storage.session.set({ challenges });
  }
});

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
  if ((area === "session" && "key" in changes) || (area === "local" && "vault" in changes)) {
    updateBadge();
  }
});

chrome.runtime.onStartup.addListener(updateBadge);
chrome.runtime.onInstalled.addListener(updateBadge);
updateBadge();

// ---------- Eigenes Fenster (Pop-out) ----------

// Das Popup schließt sich, sobald das neue Fenster den Fokus bekommt.
// Deshalb öffnet der Service Worker das Fenster.
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "popout") return;
  openPopout(msg.tabId, msg.anchor).then(
    (id) => sendResponse({ ok: true, id }),
    (err) => sendResponse({ ok: false, error: String(err) })
  );
  return true;
});

// Fallback, falls das Icon einmal kein Popup hat
chrome.action.onClicked.addListener((tab) => openPopout(tab?.id));

// Größe merken (die Position nicht: es öffnet sich immer unter dem Icon)
chrome.windows.onBoundsChanged.addListener(async (win) => {
  if (win.id === (await getPopoutId())) await saveSize(win);
});

chrome.windows.onRemoved.addListener(async (windowId) => {
  if (windowId === (await getPopoutId())) await chrome.storage.session.remove("popoutId");
});

// Das Icon hat immer das Popup. Bei "Immer als eigenes Fenster" misst das
// Popup nur seine Position unter dem Icon und öffnet dort das Fenster.
// (Setzt auch den Zustand älterer Versionen zurück, die das Popup abgeschaltet haben.)
function resetActionPopup() {
  chrome.action.setPopup({ popup: "popup.html" });
  chrome.storage.local.remove("popoutBounds");
}
chrome.runtime.onStartup.addListener(resetActionPopup);
chrome.runtime.onInstalled.addListener(resetActionPopup);
resetActionPopup();
