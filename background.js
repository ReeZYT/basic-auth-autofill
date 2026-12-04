// Basic Auth Autofill – Service Worker
// Fängt Basic-Auth-Abfragen ab und antwortet mit gespeicherten Zugangsdaten.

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
  const { entries = [] } = await chrome.storage.local.get("entries");
  let url;
  try {
    url = new URL(details.url);
  } catch {
    return null;
  }
  return (
    entries.find((e) => {
      if (e.enabled === false) return false;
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

// Klick auf das Icon öffnet die Einstellungen
chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
