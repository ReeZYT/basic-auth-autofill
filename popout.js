// Eigenes, frei verschiebbares Fenster (wie das Pop-out bei Bitwarden).
// Es öffnet sich immer direkt unter dem Toolbar-Icon. Wegschieben (z. B. auf
// einen Monitor, der nicht geteilt wird) gilt nur, bis es geschlossen wird.
// Gemerkt wird nur die Größe.

const DEFAULT_SIZE = { width: 392, height: 590 };

export async function getPopoutId() {
  const { popoutId } = await chrome.storage.session.get("popoutId");
  return popoutId ?? null;
}

export async function saveSize({ width, height }) {
  if (!(width > 200 && height > 200)) return;
  await chrome.storage.local.set({ popoutSize: { width: Math.round(width), height: Math.round(height) } });
}

async function getSize() {
  const { popoutSize } = await chrome.storage.local.get("popoutSize");
  return { ...DEFAULT_SIZE, ...(popoutSize || {}) };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(value, max));
}

// anchor kommt vom Toolbar-Popup: rechte obere Ecke des Popups (= unter dem
// Icon) plus der Arbeitsbereich des Monitors, auf dem es gerade ist.
function positionFromAnchor(anchor, size) {
  const s = anchor.screen;
  let left = anchor.right - size.width;
  let top = anchor.top;
  if (s && s.width > 0 && s.height > 0) {
    left = clamp(left, s.left, s.left + s.width - size.width);
    top = clamp(top, s.top, s.top + s.height - size.height);
  }
  return { left: Math.round(left), top: Math.round(top) };
}

// Ohne Popup-Position (Ausnahmefall): rechts oben im Browserfenster,
// ungefähr dort, wo die Extension-Icons sitzen.
async function positionFromBrowserWindow(sourceTabId, size) {
  try {
    let win;
    if (sourceTabId != null) {
      const tab = await chrome.tabs.get(sourceTabId);
      win = await chrome.windows.get(tab.windowId);
    } else {
      win = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    }
    return { left: win.left + win.width - size.width - 72, top: win.top + 78 };
  } catch {
    return {};
  }
}

// Öffnet das Fenster unter dem Icon oder holt ein schon offenes nach vorne
// (dort, wo es gerade ist – z. B. auf dem anderen Monitor).
export async function openPopout(sourceTabId, anchor) {
  const existing = await getPopoutId();
  if (existing != null) {
    try {
      await chrome.windows.update(existing, { focused: true });
      return existing;
    } catch {
      // Fenster gibt es nicht mehr
    }
  }

  const size = await getSize();
  const position = anchor ? positionFromAnchor(anchor, size) : await positionFromBrowserWindow(sourceTabId, size);

  const params = new URLSearchParams({ mode: "window" });
  if (sourceTabId != null) params.set("tab", String(sourceTabId));

  const options = {
    url: chrome.runtime.getURL("popup.html?" + params),
    type: "popup",
    focused: true,
    ...size,
    ...position
  };

  let win;
  try {
    win = await chrome.windows.create(options);
  } catch {
    delete options.left;
    delete options.top;
    win = await chrome.windows.create(options);
  }
  await chrome.storage.session.set({ popoutId: win.id });
  return win.id;
}

// "Immer als eigenes Fenster öffnen"
export async function getOpenAsWindow() {
  const { openAsWindow = false } = await chrome.storage.local.get("openAsWindow");
  return openAsWindow;
}

export async function setOpenAsWindow(value) {
  await chrome.storage.local.set({ openAsWindow: !!value });
}
