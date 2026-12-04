// AES-GCM (256 Bit) mit einem Schlüssel, der per PBKDF2-SHA256 aus dem
// Master-Passwort abgeleitet wird. Alles über die WebCrypto-API.

export const ITERATIONS = 600000;

const enc = new TextEncoder();
const dec = new TextDecoder();

export function toB64(buf) {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function fromB64(str) {
  const s = atob(str);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function randomBytes(n) {
  return crypto.getRandomValues(new Uint8Array(n));
}

export async function deriveKey(password, salt, iterations = ITERATIONS) {
  const base = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"]
  );
}

export async function exportKey(key) {
  return toB64(await crypto.subtle.exportKey("raw", key));
}

export async function importKey(b64) {
  return crypto.subtle.importKey("raw", fromB64(b64), "AES-GCM", false, [
    "encrypt",
    "decrypt"
  ]);
}

export async function encryptJSON(key, data) {
  const iv = randomBytes(12);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    enc.encode(JSON.stringify(data))
  );
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function decryptJSON(key, box) {
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromB64(box.iv) },
    key,
    fromB64(box.ct)
  );
  return JSON.parse(dec.decode(pt));
}
