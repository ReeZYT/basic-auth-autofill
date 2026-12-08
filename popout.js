// Eigenes, frei verschiebbares Fenster (wie das Pop-out bei Bitwarden).
// Position und Größe werden gespeichert, damit es beim nächsten Mal wieder
// auf demselben Monitor aufgeht – z. B. einem, der nicht geteilt wird.

const DEFAULT_SIZE = { width: 392, height: 590 };

export async function getPopoutId() {
  const { popoutId } = await chrome.storage.session.get("popoutId");
  return popoutId ?? null;
}

export async function saveBounds(bounds) {
  const clean = {};
  for (const k of ["left", "top", "width", "height"]) {
    if (Number.isFinite(bounds[k])) clean[k] = Math.round(bounds[k]);
  }
  await chrome.storage.local.set({ popoutBounds: clean });
}

// Öffnet das Fenster oder holt ein schon offenes nach vorne.
export async function openPopout(sourceTabId) {
  const existing = await getPopoutId();
  if (existing != null) {
    try {
      await chrome.windows.update(existing, { focused: true });
      return existing;
    } catch {
      // Fenster gibt es nicht mehr
    }
  }

  const { popoutBounds } = await chrome.storage.local.get("popoutBounds");
  const params = new URLSearchParams({ mode: "window" });
  if (sourceTabId != null) params.set("tab", String(sourceTabId));

  const options = {
    url: chrome.runtime.getURL("popup.html?" + params),
    type: "popup",
    focused: true,
    ...DEFAULT_SIZE,
    ...(popoutBounds || {})
  };

  let win;
  try {
    win = await chrome.windows.create(options);
  } catch {
    // Gespeicherte Position liegt z. B. auf einem Monitor, der nicht mehr da ist
    delete options.left;
    delete options.top;
    win = await chrome.windows.create(options);
  }
  await chrome.storage.session.set({ popoutId: win.id });
  return win.id;
}

// Toolbar-Icon: normales Popup oder direkt das eigene Fenster
export async function getOpenAsWindow() {
  const { openAsWindow = false } = await chrome.storage.local.get("openAsWindow");
  return openAsWindow;
}

export async function setOpenAsWindow(value) {
  await chrome.storage.local.set({ openAsWindow: !!value });
  await applyActionMode();
}

export async function applyActionMode() {
  const asWindow = await getOpenAsWindow();
  await chrome.action.setPopup({ popup: asWindow ? "" : "popup.html" });
}
