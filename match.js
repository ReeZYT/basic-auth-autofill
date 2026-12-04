// Gemeinsame Muster-Logik für Service Worker und Popup.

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
//   example.com                  -> nur dieser Host (jeder Port)
//   *.example.com                -> alle Subdomains
//   intranet.local:8080          -> Host + bestimmter Port
//   https://example.com/admin/*  -> komplette URL mit Pfad
export function matches(pattern, url) {
  const p = (pattern || "").trim().toLowerCase();
  if (!p) return false;
  if (p.includes("://")) {
    return globToRegex(p).test(url.href.toLowerCase());
  }
  const re = globToRegex(p);
  return re.test(url.host.toLowerCase()) || re.test(url.hostname.toLowerCase());
}

// Würde der Service Worker diesen Eintrag für die URL verwenden?
export function isUsable(entry, url) {
  if (entry.enabled === false) return false;
  if (url.protocol !== "https:" && !entry.allowHttp) return false;
  return true;
}

// Ein konkreter Host aus einem Muster, z. B. für Favicons. null bei Wildcards.
export function hostFromPattern(pattern) {
  let p = (pattern || "").trim().toLowerCase();
  if (p.includes("://")) p = p.split("://")[1];
  p = p.split("/")[0].replace(/^\*\./, "").split(":")[0];
  if (!p || /[*?]/.test(p)) return null;
  return p;
}
