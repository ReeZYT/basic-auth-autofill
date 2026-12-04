// Tresor: Einträge liegen verschlüsselt in chrome.storage.local.
// Der entschlüsselte Schlüssel liegt nur in chrome.storage.session
// (nur im Arbeitsspeicher, wird beim Schließen von Chrome gelöscht).

import {
  ITERATIONS,
  deriveKey,
  exportKey,
  importKey,
  encryptJSON,
  decryptJSON,
  randomBytes,
  toB64,
  fromB64
} from "./crypto.js";

const ALARM = "autolock";

export async function getVault() {
  const { vault } = await chrome.storage.local.get("vault");
  return vault || null;
}

export async function getAutoLockMinutes() {
  const { autoLockMinutes = 0 } = await chrome.storage.local.get("autoLockMinutes");
  return autoLockMinutes;
}

export async function setAutoLockMinutes(minutes) {
  await chrome.storage.local.set({ autoLockMinutes: minutes });
  const { unlockedAt } = await chrome.storage.session.get("unlockedAt");
  if (unlockedAt) await scheduleLock(unlockedAt, minutes);
}

async function scheduleLock(unlockedAt, minutes) {
  await chrome.alarms.clear(ALARM);
  if (minutes > 0) {
    await chrome.alarms.create(ALARM, { when: unlockedAt + minutes * 60000 });
  }
}

async function storeKey(key) {
  const unlockedAt = Date.now();
  await chrome.storage.session.set({ key: await exportKey(key), unlockedAt });
  await scheduleLock(unlockedAt, await getAutoLockMinutes());
}

export async function getKey() {
  const { key, unlockedAt } = await chrome.storage.session.get(["key", "unlockedAt"]);
  if (!key) return null;
  const minutes = await getAutoLockMinutes();
  if (minutes > 0 && Date.now() >= unlockedAt + minutes * 60000) {
    await lock();
    return null;
  }
  return importKey(key);
}

export async function getClearOnLock() {
  const { clearOnLock = true } = await chrome.storage.local.get("clearOnLock");
  return clearOnLock;
}

export async function setClearOnLock(value) {
  await chrome.storage.local.set({ clearOnLock: !!value });
}

// Merkt sich, wo ausgefüllt wurde, damit Chrome dort beim Sperren
// den gecachten Login wieder vergisst.
export async function rememberOrigin(origin) {
  const { filledOrigins = [] } = await chrome.storage.session.get("filledOrigins");
  if (!filledOrigins.includes(origin)) {
    filledOrigins.push(origin);
    await chrome.storage.session.set({ filledOrigins });
  }
}

export async function lock() {
  const { filledOrigins = [] } = await chrome.storage.session.get("filledOrigins");
  await chrome.storage.session.remove(["key", "unlockedAt", "filledOrigins"]);
  await chrome.alarms.clear(ALARM);
  // Chrome cached erfolgreiche Basic-Auth-Logins selbst und schickt sie
  // weiter mit. Das Löschen der Cookies dieser Seiten leert auch diesen Cache.
  if (filledOrigins.length && chrome.browsingData && (await getClearOnLock())) {
    try {
      await chrome.browsingData.remove({ origins: filledOrigins }, { cookies: true });
    } catch (err) {
      console.warn("Basic Auth Autofill: Cache leeren fehlgeschlagen", err);
    }
  }
}

async function writeVault(key, salt, entries) {
  const vault = {
    v: 1,
    salt: toB64(salt),
    iterations: ITERATIONS,
    data: await encryptJSON(key, entries)
  };
  await chrome.storage.local.set({ vault });
}

// Erstes Einrichten. Vorhandene unverschlüsselte Einträge werden übernommen
// und danach im Klartext gelöscht.
export async function setup(password) {
  const { entries = [] } = await chrome.storage.local.get("entries");
  const salt = randomBytes(16);
  const key = await deriveKey(password, salt);
  await writeVault(key, salt, entries);
  await chrome.storage.local.remove("entries");
  await storeKey(key);
}

export async function unlock(password) {
  const vault = await getVault();
  if (!vault) throw new Error("Es gibt noch keinen Tresor.");
  const key = await deriveKey(password, fromB64(vault.salt), vault.iterations);
  try {
    await decryptJSON(key, vault.data);
  } catch {
    throw new Error("Falsches Master-Passwort.");
  }
  await storeKey(key);
}

// Gibt die Einträge zurück, oder null wenn gesperrt.
// Ohne Tresor (alte Version) werden die Klartext-Einträge geliefert.
export async function loadEntries() {
  const vault = await getVault();
  if (!vault) {
    const { entries = [] } = await chrome.storage.local.get("entries");
    return entries;
  }
  const key = await getKey();
  if (!key) return null;
  return decryptJSON(key, vault.data);
}

export async function saveEntries(entries) {
  const vault = await getVault();
  const key = await getKey();
  if (!vault || !key) throw new Error("Gesperrt – bitte erst entsperren.");
  vault.data = await encryptJSON(key, entries);
  await chrome.storage.local.set({ vault });
}

export async function changePassword(newPassword) {
  const entries = await loadEntries();
  if (entries === null) throw new Error("Gesperrt – bitte erst entsperren.");
  const salt = randomBytes(16);
  const key = await deriveKey(newPassword, salt);
  await writeVault(key, salt, entries);
  await storeKey(key);
}

// Löscht alles (z. B. wenn das Master-Passwort vergessen wurde).
export async function reset() {
  await lock();
  await chrome.storage.local.remove(["vault", "entries"]);
}
