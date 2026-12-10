// Basic Auth Autofill – Popup
// Nutzt dieselbe Tresor-Logik wie bisher (vault.js / crypto.js) und dieselbe
// Muster-Logik wie der Service Worker (match.js).

import * as vault from "./vault.js";
import { matches, isUsable, hostFromPattern } from "./match.js";
import { getOpenAsWindow, setOpenAsWindow, saveSize } from "./popout.js";

// Läuft im eigenen, verschiebbaren Fenster (Pop-out) statt im Toolbar-Popup
const IS_WINDOW = document.documentElement.classList.contains("is-window");

const $ = (id) => document.getElementById(id);
const MIN_PW = 10;

const state = {
  entries: [],
  tab: null, //        { id, url: URL } des aktiven Tabs (nur http/https)
  challenge: null, //  letzte Basic-Auth-Abfrage dieses Tabs { url, realm }
  query: "",
  revealed: new Set(),
  editingId: null,
  undo: null
};

// =====================================================================
// Kleine Helfer
// =====================================================================

function svg(name, cls = "i") {
  const ns = "http://www.w3.org/2000/svg";
  const s = document.createElementNS(ns, "svg");
  s.setAttribute("class", cls);
  s.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "#i-" + name);
  s.appendChild(use);
  return s;
}

function setIcon(node, name) {
  node.querySelector("use")?.setAttribute("href", "#i-" + name);
}

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "text") node.textContent = value;
    else if (key === "dataset") Object.assign(node.dataset, value);
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  for (const child of children.flat()) {
    if (child != null && child !== false) node.append(child);
  }
  return node;
}

function iconBtn(icon, label, onClick, extraClass = "") {
  return el(
    "button",
    { class: `icon-btn ${extraClass}`.trim(), type: "button", title: label, "aria-label": label, onclick: onClick },
    svg(icon)
  );
}

const uid = () => crypto.randomUUID();
const isTyping = (node) => node && (node.tagName === "INPUT" || node.tagName === "TEXTAREA" || node.tagName === "SELECT");

function highlight(text, q) {
  if (!q) return [text];
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return [text];
  return [text.slice(0, i), el("mark", { text: text.slice(i, i + q.length) }), text.slice(i + q.length)];
}

function passwordScore(pw) {
  if (!pw) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  if (pw.length < MIN_PW) return 1;
  let score = 2;
  if (pw.length >= 14 || classes >= 3) score++;
  if (pw.length >= 20 || (pw.length >= 14 && classes >= 3)) score++;
  return score;
}

function checkNewPassword(pw, pw2) {
  if (pw.length < MIN_PW) return `Mindestens ${MIN_PW} Zeichen.`;
  if (pw !== pw2) return "Die Passwörter stimmen nicht überein.";
  return null;
}

function setError(id, text, input) {
  $(id).textContent = text || "";
  if (input) input.setAttribute("aria-invalid", text ? "true" : "false");
}

// =====================================================================
// Toast
// =====================================================================

let toastTimer;
function toast(text, { error = false, action = null, onAction = null, duration = 1800 } = {}) {
  const t = $("toast");
  $("toast-text").textContent = text;
  t.classList.toggle("is-error", error);
  setIcon(t, error ? "alert" : "check");
  const btn = $("toast-action");
  btn.hidden = !action;
  btn.textContent = action || "";
  btn.onclick = action
    ? () => {
        hideToast();
        onAction();
      }
    : null;
  t.hidden = false;
  requestAnimationFrame(() => t.classList.add("is-visible"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, duration);
}

function hideToast() {
  const t = $("toast");
  t.classList.remove("is-visible");
  setTimeout(() => {
    if (!t.classList.contains("is-visible")) t.hidden = true;
  }, 260);
}

// =====================================================================
// Kopieren & Bestätigen (zweiter Klick statt window.confirm)
// =====================================================================

async function copy(text, btn, message) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    toast("Kopieren fehlgeschlagen", { error: true });
    return;
  }
  if (btn) {
    btn.classList.add("is-done");
    setIcon(btn, "check");
    clearTimeout(btn._doneTimer);
    btn._doneTimer = setTimeout(() => {
      btn.classList.remove("is-done");
      setIcon(btn, "copy");
    }, 1200);
  }
  toast(message);
}

function armConfirm(btn, onConfirm) {
  if (btn.classList.contains("is-armed")) {
    disarm(btn);
    onConfirm();
    return;
  }
  btn.classList.add("is-armed");
  btn._origLabel = btn.getAttribute("aria-label");
  const slot = btn.querySelector(".confirm-label");
  if (slot) slot.textContent = btn.dataset.confirm;
  else {
    btn._origText = btn.textContent;
    btn.textContent = btn.dataset.confirm;
  }
  btn.setAttribute("aria-label", `${btn.dataset.confirm} Zum Bestätigen erneut klicken.`);
  clearTimeout(btn._armTimer);
  btn._armTimer = setTimeout(() => disarm(btn), 3000);
}

function disarm(btn) {
  if (!btn.classList.contains("is-armed")) return;
  clearTimeout(btn._armTimer);
  btn.classList.remove("is-armed");
  const slot = btn.querySelector(".confirm-label");
  if (slot) slot.textContent = "";
  else if (btn._origText != null) btn.textContent = btn._origText;
  if (btn._origLabel) btn.setAttribute("aria-label", btn._origLabel);
  else btn.removeAttribute("aria-label");
}

// Passwort-Felder mit Auge-Button
document.querySelectorAll("[data-toggle-pw]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const input = $(btn.dataset.togglePw);
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    setIcon(btn, show ? "eye-off" : "eye");
    const label = show ? "Passwort verbergen" : "Passwort anzeigen";
    btn.title = label;
    btn.setAttribute("aria-label", label);
    input.focus();
  });
});

function resetPasswordInput(id) {
  const input = $(id);
  input.type = "password";
  const btn = document.querySelector(`[data-toggle-pw="${id}"]`);
  if (btn) {
    setIcon(btn, "eye");
    btn.title = "Passwort anzeigen";
    btn.setAttribute("aria-label", "Passwort anzeigen");
  }
}

// =====================================================================
// Favicons (mit Buchstaben-Avatar als Fallback)
// =====================================================================

const faviconCache = new Map();
let defaultFavicon = null;

function faviconUrl(pageUrl) {
  const u = new URL(chrome.runtime.getURL("/_favicon/"));
  u.searchParams.set("pageUrl", pageUrl);
  u.searchParams.set("size", "32");
  return u.toString();
}

async function fetchBytes(url) {
  const res = await fetch(url);
  return new Uint8Array(await res.arrayBuffer());
}

function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Chrome liefert für unbekannte Seiten ein Standard-Icon. Das erkennen
// wir und zeigen dann lieber den Buchstaben-Avatar.
function getFavicon(host) {
  if (!faviconCache.has(host)) {
    faviconCache.set(
      host,
      (async () => {
        try {
          defaultFavicon ??= fetchBytes(faviconUrl("https://favicon-default.invalid/"));
          const [fallback, icon] = await Promise.all([defaultFavicon, fetchBytes(faviconUrl(`https://${host}/`))]);
          if (!icon.length || sameBytes(fallback, icon)) return null;
          return URL.createObjectURL(new Blob([icon], { type: "image/png" }));
        } catch {
          return null;
        }
      })()
    );
  }
  return faviconCache.get(host);
}

function hue(text) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function avatar(entry, large = false) {
  const host = hostFromPattern(entry.pattern);
  let base = entry.label || host || entry.pattern || "?";
  if (!entry.label && host) {
    const parts = host.split(".");
    if (parts.length >= 2 && !/^\d+$/.test(parts.at(-1))) base = parts.at(-2);
  }
  const letter = base.replace(/^[^\p{L}\p{N}]+/u, "")[0] || "?";
  const node = el("span", { class: "avatar" + (large ? " avatar--lg" : ""), "aria-hidden": "true", text: letter });
  node.style.setProperty("--h", hue(host || base));
  if (host) {
    getFavicon(host).then((src) => {
      if (src) node.append(el("img", { src, alt: "" }));
    });
  }
  return node;
}

// =====================================================================
// Ansichten
// =====================================================================

function showView(name) {
  for (const v of ["setup", "locked", "main"]) $("view-" + v).hidden = v !== name;
}

async function render() {
  if (!(await vault.getVault())) return renderSetup();
  if (!(await vault.getKey())) return renderLocked();
  return renderMain();
}

// ---------- Ersteinrichtung ----------

async function renderSetup() {
  closeAllPanels();
  showView("setup");
  const { entries = [] } = await chrome.storage.local.get("entries");
  if (entries.length) {
    const n = entries.length;
    $("setup-hint").textContent =
      `${n} vorhandene${n === 1 ? "r Eintrag wird" : " Einträge werden"} übernommen und verschlüsselt. ` +
      `Mindestens ${MIN_PW} Zeichen.`;
  }
  $("setup-pw").focus();
}

$("setup-pw").addEventListener("input", () => {
  $("setup-meter").dataset.score = passwordScore($("setup-pw").value);
  setError("setup-error", "", $("setup-pw"));
});

$("setup-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("setup-pw").value;
  const problem = checkNewPassword(pw, $("setup-pw2").value);
  if (problem) {
    setError("setup-error", problem, pw.length < MIN_PW ? $("setup-pw") : $("setup-pw2"));
    (pw.length < MIN_PW ? $("setup-pw") : $("setup-pw2")).focus();
    return;
  }
  const btn = $("setup-submit");
  btn.disabled = true;
  btn.textContent = "Verschlüssele …";
  try {
    await vault.setup(pw);
    $("setup-pw").value = $("setup-pw2").value = "";
    await render();
    toast("Tresor eingerichtet");
  } finally {
    btn.disabled = false;
    btn.textContent = "Verschlüsselung einrichten";
  }
});

// ---------- Gesperrt ----------

function renderLocked() {
  closeAllPanels();
  state.entries = [];
  state.revealed.clear();
  showView("locked");
  $("forgot-panel").hidden = true;
  $("forgot-toggle").setAttribute("aria-expanded", "false");
  $("unlock-pw").focus();
}

$("unlock-pw").addEventListener("input", () => setError("unlock-error", "", $("unlock-pw")));

$("unlock-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("unlock-pw");
  if (!input.value) {
    setError("unlock-error", "Bitte Master-Passwort eingeben.", input);
    input.focus();
    return;
  }
  const btn = $("unlock-submit");
  btn.disabled = true;
  btn.textContent = "Entsperre …";
  try {
    await vault.unlock(input.value);
    input.value = "";
    resetPasswordInput("unlock-pw");
    await render();
  } catch (err) {
    setError("unlock-error", err.message, input);
    input.select();
  } finally {
    btn.disabled = false;
    btn.textContent = "Entsperren";
  }
});

$("forgot-toggle").addEventListener("click", () => {
  const panel = $("forgot-panel");
  panel.hidden = !panel.hidden;
  $("forgot-toggle").setAttribute("aria-expanded", String(!panel.hidden));
});

async function resetEverything() {
  await vault.reset();
  state.entries = [];
  state.revealed.clear();
  await render();
  toast("Alle Daten gelöscht");
}

$("reset-btn").addEventListener("click", () => armConfirm($("reset-btn"), resetEverything));

// ---------- Hauptansicht ----------

async function renderMain() {
  const entries = await vault.loadEntries();
  if (entries === null) return renderLocked();

  // Ältere Einträge bekommen eine stabile ID
  let changed = false;
  state.entries = entries.map((e) => {
    if (e.id) return e;
    changed = true;
    return { ...e, id: uid() };
  });
  if (changed) await vault.saveEntries(state.entries);

  showView("main");
  renderCurrent();
  renderList();
  if (!openPanelEl()) $("search").focus();
}

async function persist() {
  try {
    await vault.saveEntries(state.entries);
    return true;
  } catch (err) {
    toast(err.message, { error: true });
    await render();
    return false;
  }
}

function realmFits(entry) {
  return !entry.realm || !state.challenge?.realm || entry.realm === state.challenge.realm;
}

// Der Eintrag, den der Service Worker für den aktiven Tab nehmen würde.
// Gibt es keinen verwendbaren, dann den ersten passenden (mit Hinweis).
function currentMatch() {
  if (!state.tab) return null;
  const hits = state.entries.filter((e) => matches(e.pattern, state.tab.url) && realmFits(e));
  return hits.find((e) => isUsable(e, state.tab.url)) || hits[0] || null;
}

// ---------- "Aktuelle Seite"-Card ----------

function renderCurrent() {
  const box = $("current");
  box.replaceChildren();
  if (state.query) return;
  const match = currentMatch();
  if (match) box.append(buildMatchCard(match));
  else if (state.tab && state.challenge) box.append(buildSuggestCard());
}

function buildMatchCard(entry) {
  const url = state.tab.url;
  const paused = entry.enabled === false;
  const httpBlocked = url.protocol !== "https:" && !entry.allowHttp;

  let label = "Jetzt ausfüllen";
  let note = null;
  if (paused) {
    label = "Aktivieren & ausfüllen";
    note = "Dieser Zugang ist pausiert.";
  } else if (httpBlocked) {
    label = "HTTP erlauben & ausfüllen";
    note = "Die Seite nutzt HTTP. Zugangsdaten gehen dann unverschlüsselt raus.";
  }

  const fillBtn = el(
    "button",
    { class: "btn btn--accent", type: "button", id: "btn-fill", title: "Seite neu laden und Login automatisch ausfüllen" },
    svg("zap"),
    label
  );
  fillBtn.addEventListener("click", async () => {
    if (paused || httpBlocked) {
      const target = state.entries.find((e) => e.id === entry.id);
      if (paused) target.enabled = true;
      if (httpBlocked) target.allowHttp = true;
      if (!(await persist())) return;
    }
    await fillNow();
  });

  const copyPw = iconBtn("copy", "Passwort kopieren");
  copyPw.disabled = !entry.password;
  copyPw.addEventListener("click", () => copy(entry.password, copyPw, "Passwort kopiert"));

  return el(
    "section",
    { class: "card card--match", "aria-label": "Aktuelle Seite" },
    el(
      "div",
      { class: "card__eyebrow" },
      el("span", { class: "dot" }),
      el("span", { text: "Aktuelle Seite" }),
      el("span", { text: "·" }),
      el("span", { class: "host mono", text: url.host })
    ),
    el(
      "div",
      { class: "card__entry" },
      avatar(entry, true),
      el(
        "div",
        { class: "card__text" },
        el("span", { class: "card__title" + (entry.label ? "" : " mono"), text: entry.label || entry.pattern }),
        el("div", { class: "row__meta" }, copyable(entry.username, "Benutzer"))
      )
    ),
    el(
      "div",
      { class: "card__actions" },
      fillBtn,
      copyPw,
      iconBtn("edit", "Bearbeiten", () => openEntry(entry))
    ),
    note && el("p", { class: "card__note" }, svg("alert"), note)
  );
}

function buildSuggestCard() {
  const host = state.tab.url.host;
  const realm = state.challenge.realm;
  return el(
    "section",
    { class: "card", "aria-label": "Aktuelle Seite" },
    el(
      "div",
      { class: "card__eyebrow" },
      el("span", { class: "dot dot--warn" }),
      el("span", { text: "Diese Seite verlangt einen Login" })
    ),
    el(
      "div",
      { class: "card__entry" },
      avatar({ pattern: host }, true),
      el(
        "div",
        { class: "card__text" },
        el("span", { class: "card__title mono", text: host }),
        el(
          "div",
          { class: "row__meta" },
          el("span", { text: "Noch kein Zugang gespeichert" }),
          realm && el("span", { class: "tag", title: "Realm", text: realm })
        )
      )
    ),
    el(
      "div",
      { class: "card__actions" },
      el(
        "button",
        { class: "btn btn--accent", type: "button", id: "btn-suggest", onclick: () => openEntry(null, { pattern: host, realm }) },
        svg("plus"),
        "Zugang speichern"
      )
    )
  );
}

async function fillNow() {
  // Neu laden löst die Basic-Auth-Abfrage erneut aus, der Service Worker
  // beantwortet sie dann mit den gespeicherten Zugangsdaten.
  await chrome.tabs.reload(state.tab.id, { bypassCache: true });
  toast("Wird angemeldet …");
  // Das eigene Fenster bleibt offen, nur das Toolbar-Popup schließt sich
  if (!IS_WINDOW) setTimeout(() => window.close(), 650);
}

// ---------- Liste ----------

function copyable(value, what, isPassword = false) {
  const empty = !value;
  const node = el(
    "button",
    {
      class: "copyable" + (isPassword ? " copyable--pw" : "") + (empty ? " copyable--empty" : ""),
      type: "button",
      title: empty ? `Kein ${what} gespeichert` : `${what} kopieren`,
      disabled: empty
    },
    el("span", { class: "copyable__text", text: empty ? `kein ${what}` : value }),
    svg("copy")
  );
  if (!empty) {
    node.addEventListener("click", (e) => {
      e.stopPropagation();
      copy(value, node, `${what} kopiert`);
    });
  }
  return node;
}

function buildRow(entry, q) {
  const revealed = state.revealed.has(entry.id);
  const paused = entry.enabled === false;

  const title = el(
    "button",
    { class: "row__title", type: "button", title: "Bearbeiten", dataset: { nav: "" }, onclick: () => openEntry(entry) },
    el("span", { class: "row__title-text" + (entry.label ? "" : " mono") }, highlight(entry.label || entry.pattern, q)),
    paused && el("span", { class: "tag", text: "Pausiert" }),
    entry.allowHttp && el("span", { class: "tag tag--warn", text: "HTTP", title: "Wird auch über unverschlüsseltes HTTP gesendet" })
  );

  const meta = el(
    "div",
    { class: "row__meta" },
    copyable(entry.username, "Benutzer"),
    entry.label && el("span", { class: "row__pattern mono" }, highlight(entry.pattern, q))
  );

  const copyPw = iconBtn("copy", "Passwort kopieren");
  copyPw.dataset.action = "copy";
  copyPw.disabled = !entry.password;
  copyPw.addEventListener("click", () => copy(entry.password, copyPw, "Passwort kopiert"));

  const eye = iconBtn(revealed ? "eye-off" : "eye", revealed ? "Passwort verbergen" : "Passwort anzeigen", () =>
    toggleReveal(entry.id)
  );
  eye.dataset.action = "reveal";

  const edit = iconBtn("edit", "Bearbeiten", () => openEntry(entry));

  const del = iconBtn("trash", "Löschen", null, "icon-btn--danger");
  del.append(el("span", { class: "confirm-label" }));
  del.dataset.confirm = "Löschen?";
  del.addEventListener("click", () => armConfirm(del, () => deleteEntry(entry.id, li)));

  const li = el(
    "li",
    { class: "row" + (paused ? " is-paused" : ""), dataset: { id: entry.id } },
    avatar(entry),
    el(
      "div",
      { class: "row__body" },
      title,
      meta,
      revealed && el("div", { class: "row__pw" }, copyable(entry.password, "Passwort", true))
    ),
    el("div", { class: "row__actions" }, copyPw, eye, edit, del)
  );
  return li;
}

function renderList() {
  const q = state.query.trim().toLowerCase();
  const current = q ? null : currentMatch();
  const showCard = $("current").childElementCount > 0;
  let items = state.entries.filter((e) => e !== current);
  if (q) {
    items = items.filter((e) => [e.pattern, e.label, e.username, e.realm].some((v) => (v || "").toLowerCase().includes(q)));
  }

  $("list").replaceChildren(...items.map((e) => buildRow(e, q)));

  const total = state.entries.length;
  // Ist die Vorschlags-Card sichtbar, ist sie selbst der Call-to-Action
  $("empty").hidden = total !== 0 || showCard;
  $("no-results").hidden = !(q && items.length === 0);
  if (q && items.length === 0) $("no-results-text").textContent = `Keine Treffer für „${state.query.trim()}“`;
  $("list-head").hidden = items.length === 0;
  $("list-head").querySelector(".section-head__title").textContent = q ? "Treffer" : showCard ? "Weitere" : "Gespeichert";
  $("list-count").textContent = q ? `${items.length}/${total}` : String(items.length);
}

function toggleReveal(id) {
  if (state.revealed.has(id)) state.revealed.delete(id);
  else state.revealed.add(id);
  renderList();
  document.querySelector(`.row[data-id="${id}"] [data-action="reveal"]`)?.focus();
}

async function deleteEntry(id, li) {
  const idx = state.entries.findIndex((e) => e.id === id);
  if (idx < 0) return;
  const [removed] = state.entries.splice(idx, 1);
  if (!(await persist())) return;
  state.revealed.delete(id);
  state.undo = { entry: removed, idx };
  const finish = () => {
    renderCurrent();
    renderList();
  };
  if (li) {
    li.classList.add("is-removing");
    setTimeout(finish, 180);
  } else finish();
  $("search").focus();
  toast("Zugang gelöscht", { action: "Rückgängig", onAction: undoDelete, duration: 5000 });
}

async function undoDelete() {
  const u = state.undo;
  if (!u) return;
  state.undo = null;
  state.entries.splice(Math.min(u.idx, state.entries.length), 0, u.entry);
  if (!(await persist())) return;
  renderCurrent();
  renderList();
  toast("Wiederhergestellt");
}

// ---------- Suche ----------

$("search").addEventListener("input", () => {
  state.query = $("search").value;
  renderCurrent();
  renderList();
});

$("search").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    navItems()[1]?.focus();
  }
});

$("no-results-add").addEventListener("click", () => {
  const q = state.query.trim();
  openEntry(null, /[.:]/.test(q) ? { pattern: q } : { label: q });
});

$("empty-add").addEventListener("click", () => openEntry());
$("btn-new").addEventListener("click", () => openEntry());

// Pfeiltasten: Suche → Ausfüllen-Button → Einträge
function navItems() {
  return [
    $("search"),
    ...$("current").querySelectorAll("#btn-fill, #btn-suggest"),
    ...$("list").querySelectorAll("[data-nav]")
  ];
}

// =====================================================================
// Slide-over Panels
// =====================================================================

let lastFocus = null;

function openPanelEl() {
  return document.querySelector(".panel.is-open");
}

function openPanel(panel, focusTarget) {
  lastFocus = document.activeElement;
  panel.hidden = false;
  $("view-main").inert = true;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      panel.classList.add("is-open");
      focusTarget?.focus();
    })
  );
}

function closePanel(panel, { restoreFocus = true } = {}) {
  if (!panel.classList.contains("is-open")) return;
  panel.classList.remove("is-open");
  $("view-main").inert = false;
  panel.querySelectorAll(".is-armed").forEach(disarm);
  setTimeout(() => {
    if (!panel.classList.contains("is-open")) panel.hidden = true;
  }, 260);
  if (restoreFocus && lastFocus?.isConnected) lastFocus.focus();
  else if (restoreFocus) $("search").focus();
}

function closeAllPanels() {
  document.querySelectorAll(".panel").forEach((p) => {
    p.classList.remove("is-open");
    p.hidden = true;
  });
  $("view-main").inert = false;
}

// Fokus im offenen Panel halten
document.querySelectorAll(".panel").forEach((panel) => {
  panel.addEventListener("keydown", (e) => {
    if (e.key !== "Tab") return;
    const focusable = [
      ...panel.querySelectorAll("button, input, select, summary, [tabindex]:not([tabindex='-1'])")
    ].filter((n) => !n.disabled && n.offsetParent !== null);
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable.at(-1);
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
});

// ---------- Eintrag anlegen / bearbeiten ----------

const defaultPatternHint = $("f-pattern-hint").innerHTML;

function updatePatternHint() {
  const hint = $("f-pattern-hint");
  const pattern = $("f-pattern").value.trim();
  hint.className = "hint";
  if (!pattern || !state.tab) {
    hint.innerHTML = defaultPatternHint;
    return;
  }
  const url = state.tab.url;
  if (!matches(pattern, url)) {
    hint.textContent = `Passt nicht auf die aktuelle Seite (${url.host})`;
    return;
  }
  if (url.protocol !== "https:" && !$("f-allowhttp").checked) {
    hint.classList.add("is-warn");
    hint.textContent = "Passt, aber die Seite nutzt HTTP. Unter „Erweitert“ freigeben.";
    return;
  }
  hint.classList.add("is-ok");
  hint.textContent = "✓ Passt auf die aktuelle Seite";
}

function openEntry(entry = null, preset = {}) {
  state.editingId = entry?.id ?? null;
  const data = entry || { enabled: true, allowHttp: false, ...preset };
  const prefill = data.pattern ?? (state.tab ? state.tab.url.host : "");

  $("entry-title").textContent = entry ? "Zugang bearbeiten" : "Neuer Zugang";
  $("f-pattern").value = prefill;
  $("f-label").value = data.label || "";
  $("f-username").value = data.username || "";
  $("f-password").value = data.password || "";
  $("f-realm").value = data.realm || "";
  $("f-enabled").checked = data.enabled !== false;
  $("f-allowhttp").checked = !!data.allowHttp;
  $("f-advanced").open = !!(data.realm || data.enabled === false || data.allowHttp);
  resetPasswordInput("f-password");
  setError("entry-error", "", $("f-pattern"));
  $("entry-delete").hidden = !entry;
  disarm($("entry-delete"));
  updatePatternHint();

  const focusTarget = entry ? $("f-pattern") : prefill ? $("f-username") : $("f-pattern");
  openPanel($("panel-entry"), focusTarget);
}

$("f-pattern").addEventListener("input", () => {
  setError("entry-error", "", $("f-pattern"));
  updatePatternHint();
});
$("f-allowhttp").addEventListener("change", updatePatternHint);

$("entry-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pattern = $("f-pattern").value.trim();
  if (!pattern) {
    setError("entry-error", "Bitte eine Domain oder ein Muster angeben.", $("f-pattern"));
    $("f-pattern").focus();
    return;
  }
  if (/\s/.test(pattern)) {
    setError("entry-error", "Das Muster darf keine Leerzeichen enthalten.", $("f-pattern"));
    $("f-pattern").focus();
    return;
  }
  const data = {
    pattern,
    label: $("f-label").value.trim(),
    username: $("f-username").value,
    password: $("f-password").value,
    realm: $("f-realm").value.trim(),
    enabled: $("f-enabled").checked,
    allowHttp: $("f-allowhttp").checked
  };
  if (!data.username && !data.password) {
    setError("entry-error", "Benutzer oder Passwort fehlt.");
    $("f-username").focus();
    return;
  }

  const editing = state.editingId;
  if (editing) {
    const idx = state.entries.findIndex((x) => x.id === editing);
    state.entries[idx] = { ...state.entries[idx], ...data };
  } else {
    state.entries.push({ id: uid(), ...data });
  }
  if (!(await persist())) return;

  closePanel($("panel-entry"), { restoreFocus: false });
  renderCurrent();
  renderList();
  const id = editing || state.entries.at(-1).id;
  (document.querySelector(`.row[data-id="${id}"] [data-nav]`) || document.querySelector("#btn-fill") || $("search")).focus();
  toast(editing ? "Gespeichert" : "Zugang angelegt");
});

$("entry-close").addEventListener("click", () => closePanel($("panel-entry")));
$("entry-cancel").addEventListener("click", () => closePanel($("panel-entry")));
$("entry-delete").addEventListener("click", () =>
  armConfirm($("entry-delete"), async () => {
    const id = state.editingId;
    closePanel($("panel-entry"), { restoreFocus: false });
    await deleteEntry(id, document.querySelector(`.row[data-id="${id}"]`));
  })
);

// ---------- Einstellungen ----------

async function openSettings() {
  const minutes = await vault.getAutoLockMinutes();
  const select = $("s-autolock");
  if (![...select.options].some((o) => Number(o.value) === minutes)) {
    select.append(el("option", { value: String(minutes), text: `nach ${minutes} Min.` }));
  }
  select.value = String(minutes);
  $("s-clear").checked = await vault.getClearOnLock();
  $("s-window").checked = await getOpenAsWindow();
  $("s-change-form").hidden = true;
  $("s-change-toggle").setAttribute("aria-expanded", "false");
  $("s-change-toggle").textContent = "Ändern";
  $("s-new").value = $("s-new2").value = "";
  setError("s-change-error", "");
  openPanel($("panel-settings"), $("settings-title"));
}

$("btn-settings").addEventListener("click", openSettings);
$("settings-close").addEventListener("click", () => closePanel($("panel-settings")));

$("s-autolock").addEventListener("change", async () => {
  await vault.setAutoLockMinutes(Number($("s-autolock").value));
  toast("Gespeichert");
});

$("s-clear").addEventListener("change", async () => {
  await vault.setClearOnLock($("s-clear").checked);
  toast("Gespeichert");
});

$("s-window").addEventListener("change", async () => {
  await setOpenAsWindow($("s-window").checked);
  toast($("s-window").checked ? "Icon öffnet jetzt ein eigenes Fenster" : "Icon öffnet wieder das Popup");
});

$("s-change-toggle").addEventListener("click", () => {
  const form = $("s-change-form");
  form.hidden = !form.hidden;
  $("s-change-toggle").setAttribute("aria-expanded", String(!form.hidden));
  $("s-change-toggle").textContent = form.hidden ? "Ändern" : "Abbrechen";
  if (!form.hidden) $("s-new").focus();
});

$("s-change-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("s-new").value;
  const problem = checkNewPassword(pw, $("s-new2").value);
  if (problem) {
    setError("s-change-error", problem);
    (pw.length < MIN_PW ? $("s-new") : $("s-new2")).focus();
    return;
  }
  const btn = $("s-change-submit");
  btn.disabled = true;
  btn.textContent = "Verschlüssele neu …";
  try {
    await vault.changePassword(pw);
    $("s-new").value = $("s-new2").value = "";
    $("s-change-form").hidden = true;
    $("s-change-toggle").textContent = "Ändern";
    $("s-change-toggle").setAttribute("aria-expanded", "false");
    $("s-change-toggle").focus();
    toast("Master-Passwort geändert");
  } catch (err) {
    setError("s-change-error", err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "Passwort ändern";
  }
});

$("s-reset").addEventListener("click", () =>
  armConfirm($("s-reset"), async () => {
    closeAllPanels();
    await resetEverything();
  })
);

// ---------- Sperren ----------

$("btn-lock").addEventListener("click", async () => {
  await vault.lock();
  renderLocked();
  toast("Gesperrt");
});

// =====================================================================
// Tastatur
// =====================================================================

document.addEventListener("keydown", (e) => {
  const panel = openPanelEl();

  if (e.key === "Escape") {
    // Offenes Panel schließen, sonst Suche leeren, sonst scharfe Löschbuttons entschärfen
    if (panel) {
      e.preventDefault();
      closePanel(panel);
      return;
    }
    const armed = document.querySelectorAll(".is-armed");
    if (armed.length) {
      e.preventDefault();
      armed.forEach(disarm);
      return;
    }
    if (!$("view-main").hidden && $("search").value) {
      e.preventDefault();
      $("search").value = "";
      state.query = "";
      renderCurrent();
      renderList();
      $("search").focus();
    }
    return;
  }

  if (panel || $("view-main").hidden) return;

  if (e.key === "/" && !isTyping(e.target)) {
    e.preventDefault();
    $("search").focus();
    $("search").select();
    return;
  }

  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    const items = navItems();
    const active = document.activeElement;
    let idx = items.indexOf(active);
    if (idx < 0) {
      const row = active?.closest?.(".row");
      if (row) idx = items.indexOf(row.querySelector("[data-nav]"));
    }
    if (idx < 0) return;
    e.preventDefault();
    const next = items[Math.max(0, Math.min(items.length - 1, idx + (e.key === "ArrowDown" ? 1 : -1)))];
    next.focus();
    next.scrollIntoView({ block: "nearest" });
  }
});

// Sperre von außen (Auto-Lock, anderes Fenster)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && "key" in changes && !changes.key.newValue && $("view-locked").hidden) {
    vault.getVault().then((v) => (v ? renderLocked() : renderSetup()));
  }
});

// =====================================================================
// Start
// =====================================================================

const isWebTab = (tab) => !!tab?.url && /^https?:/.test(tab.url);

// Welcher Tab ist "die aktuelle Seite"?
// Popup: der aktive Tab im eigenen Fenster.
// Eigenes Fenster: der aktive Tab im zuletzt benutzten Browserfenster,
// sonst der Tab, aus dem das Fenster geöffnet wurde.
async function findSourceTab() {
  if (!IS_WINDOW) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab;
  }
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    if (isWebTab(tab)) return tab;
  } catch {
    // kein normales Fenster offen
  }
  const fromParam = Number(new URLSearchParams(location.search).get("tab"));
  if (fromParam) {
    try {
      return await chrome.tabs.get(fromParam);
    } catch {
      // Tab gibt es nicht mehr
    }
  }
  return null;
}

async function loadTabContext() {
  state.tab = null;
  state.challenge = null;
  try {
    const tab = await findSourceTab();
    if (!isWebTab(tab)) return;
    state.tab = { id: tab.id, url: new URL(tab.url) };
    const { challenges = {} } = await chrome.storage.session.get("challenges");
    const c = challenges[tab.id];
    if (c && new URL(c.url).host === state.tab.url.host) state.challenge = c;
  } catch {
    // Kein Tab-Kontext (z. B. als Optionsseite geöffnet)
  }
}

// Im eigenen Fenster folgt "Aktuelle Seite" dem Tab, den du gerade benutzt
let refreshTimer;
function refreshContextSoon() {
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(async () => {
    const before = state.tab ? `${state.tab.id}|${state.tab.url.href}|${state.challenge?.at}` : "";
    await loadTabContext();
    const after = state.tab ? `${state.tab.id}|${state.tab.url.href}|${state.challenge?.at}` : "";
    if (before !== after && !$("view-main").hidden) {
      renderCurrent();
      renderList();
    }
  }, 150);
}

if (IS_WINDOW) {
  chrome.tabs.onActivated.addListener(refreshContextSoon);
  chrome.tabs.onUpdated.addListener((_, info) => {
    if (info.url || info.status === "complete") refreshContextSoon();
  });
  chrome.windows.onFocusChanged.addListener(refreshContextSoon);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "session" && "challenges" in changes) refreshContextSoon();
  });

  // Größe merken (zusätzlich zu windows.onBoundsChanged im Service Worker).
  // Nur im echten Pop-out-Fenster, nicht wenn die Seite z. B. in einem Tab läuft.
  chrome.windows.getCurrent().then((w) => {
    if (w.type !== "popup") return;
    let t;
    window.addEventListener("resize", () => {
      clearTimeout(t);
      t = setTimeout(() => saveSize({ width: window.outerWidth, height: window.outerHeight }), 400);
    });
  }, () => {});
}

// ---------- Pop-out ----------

// Position des Toolbar-Popups (es hängt direkt unter dem Icon).
// Chrome platziert das Popup erst kurz nach dem Laden, deshalb kurz warten.
async function popupAnchor() {
  for (let i = 0; i < 25 && window.screenX === 0 && window.screenY === 0; i++) {
    await new Promise((r) => setTimeout(r, 15));
  }
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  if (window.screenX === 0 && window.screenY === 0) return null;
  return {
    right: window.screenX + window.outerWidth,
    top: window.screenY,
    screen: {
      left: screen.availLeft ?? 0,
      top: screen.availTop ?? 0,
      width: screen.availWidth,
      height: screen.availHeight
    }
  };
}

// Der Service Worker öffnet das Fenster (das Popup schließt sich dabei)
async function popOut() {
  const anchor = await popupAnchor();
  await chrome.runtime.sendMessage({ type: "popout", tabId: state.tab?.id, anchor });
  window.close();
}

document.querySelectorAll("[data-popout]").forEach((btn) => {
  btn.addEventListener("click", () =>
    popOut().catch(() => toast("Fenster konnte nicht geöffnet werden", { error: true }))
  );
});

// Läuft die Seite als Toolbar-Popup (nicht als Fenster und nicht in einem Tab)?
async function isToolbarPopup() {
  if (IS_WINDOW) return false;
  try {
    return !(await chrome.tabs.getCurrent());
  } catch {
    return false;
  }
}

$("version").textContent = chrome.runtime.getManifest().version;
await loadTabContext();

// "Immer als eigenes Fenster öffnen": Das Popup zeigt nichts an, öffnet das
// Fenster genau an seiner Stelle unter dem Icon und schließt sich.
let poppedOut = false;
if ((await isToolbarPopup()) && (await getOpenAsWindow())) {
  try {
    await popOut();
    poppedOut = true;
  } catch {
    // Dann eben normal als Popup
  }
}
if (!poppedOut) {
  document.documentElement.classList.remove("is-booting");
  await render();
}
