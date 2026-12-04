import {
  getVault,
  getKey,
  setup,
  unlock,
  lock,
  loadEntries,
  saveEntries,
  changePassword,
  reset,
  getAutoLockMinutes,
  setAutoLockMinutes,
  getClearOnLock,
  setClearOnLock
} from "./vault.js";

const $ = (id) => document.getElementById(id);
const rows = $("rows");
const MIN_PW = 10;

function msg(el, text, ok = true) {
  el.textContent = text;
  el.className = "msg " + (ok ? "ok" : "err");
  if (ok) setTimeout(() => (el.textContent = ""), 2500);
}

function show(section) {
  for (const id of ["setup", "locked", "unlocked"]) {
    $(id).classList.toggle("hidden", id !== section);
  }
}

function checkNewPassword(pw, pw2, out) {
  if (pw.length < MIN_PW) {
    msg(out, `Mindestens ${MIN_PW} Zeichen.`, false);
    return false;
  }
  if (pw !== pw2) {
    msg(out, "Die Passwörter stimmen nicht überein.", false);
    return false;
  }
  return true;
}

// ---------- Tabelle ----------

function addRow(entry = { enabled: true }) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td class="center"><input type="checkbox" class="enabled"></td>
    <td><input type="text" class="pattern" placeholder="*.example.com"></td>
    <td><input type="text" class="realm" placeholder="(optional)"></td>
    <td><input type="text" class="username" autocomplete="off"></td>
    <td class="pw">
      <input type="password" class="password" autocomplete="new-password">
      <button class="toggle" title="Anzeigen">👁</button>
    </td>
    <td class="center"><input type="checkbox" class="allowHttp"></td>
    <td><button class="remove" title="Löschen">✕</button></td>
  `;
  tr.querySelector(".enabled").checked = entry.enabled !== false;
  tr.querySelector(".pattern").value = entry.pattern || "";
  tr.querySelector(".realm").value = entry.realm || "";
  tr.querySelector(".username").value = entry.username || "";
  tr.querySelector(".password").value = entry.password || "";
  tr.querySelector(".allowHttp").checked = !!entry.allowHttp;

  tr.querySelector(".toggle").addEventListener("click", () => {
    const pw = tr.querySelector(".password");
    pw.type = pw.type === "password" ? "text" : "password";
  });
  tr.querySelector(".remove").addEventListener("click", () => tr.remove());
  rows.appendChild(tr);
}

function readRows() {
  return [...rows.querySelectorAll("tr")]
    .map((tr) => ({
      enabled: tr.querySelector(".enabled").checked,
      pattern: tr.querySelector(".pattern").value.trim(),
      realm: tr.querySelector(".realm").value.trim(),
      username: tr.querySelector(".username").value,
      password: tr.querySelector(".password").value,
      allowHttp: tr.querySelector(".allowHttp").checked
    }))
    .filter((e) => e.pattern);
}

function clearTable() {
  rows.innerHTML = "";
}

// ---------- Ansichten ----------

async function render() {
  const vault = await getVault();
  if (!vault) {
    show("setup");
    $("setupPw").focus();
    return;
  }
  const key = await getKey();
  if (!key) {
    clearTable();
    show("locked");
    $("unlockPw").focus();
    return;
  }
  const entries = await loadEntries();
  clearTable();
  if (!entries || entries.length === 0) addRow();
  else entries.forEach(addRow);
  $("autoLock").value = await getAutoLockMinutes();
  $("clearOnLock").checked = await getClearOnLock();
  show("unlocked");
}

// ---------- Events ----------

$("setupForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("setupPw").value;
  if (!checkNewPassword(pw, $("setupPw2").value, $("setupMsg"))) return;
  $("setupMsg").textContent = "Verschlüssele …";
  await setup(pw);
  $("setupPw").value = $("setupPw2").value = "";
  await render();
});

$("unlockForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  $("unlockMsg").textContent = "Entsperre …";
  $("unlockMsg").className = "msg";
  try {
    await unlock($("unlockPw").value);
    $("unlockPw").value = "";
    $("unlockMsg").textContent = "";
    await render();
  } catch (err) {
    msg($("unlockMsg"), err.message, false);
  }
});

$("resetBtn").addEventListener("click", async () => {
  if (!confirm("Wirklich alle gespeicherten Zugangsdaten löschen? Das lässt sich nicht rückgängig machen.")) return;
  await reset();
  await render();
});

$("add").addEventListener("click", () => addRow());

$("save").addEventListener("click", async () => {
  try {
    await saveEntries(readRows());
    msg($("saveMsg"), "Verschlüsselt gespeichert ✓");
  } catch (err) {
    msg($("saveMsg"), err.message, false);
    await render();
  }
});

$("lockBtn").addEventListener("click", async () => {
  await lock();
  await render();
});

$("autoLock").addEventListener("change", async () => {
  const minutes = Math.max(0, parseInt($("autoLock").value, 10) || 0);
  $("autoLock").value = minutes;
  await setAutoLockMinutes(minutes);
});

$("clearOnLock").addEventListener("change", () => setClearOnLock($("clearOnLock").checked));

$("changeForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const pw = $("newPw").value;
  if (!checkNewPassword(pw, $("newPw2").value, $("changeMsg"))) return;
  try {
    // Ungespeicherte Änderungen in der Tabelle vorher sichern
    await saveEntries(readRows());
    await changePassword(pw);
    $("newPw").value = $("newPw2").value = "";
    msg($("changeMsg"), "Master-Passwort geändert ✓");
  } catch (err) {
    msg($("changeMsg"), err.message, false);
    await render();
  }
});

// Wenn sich der Sperrstatus woanders ändert (Auto-Lock, anderer Tab)
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "session" && "key" in changes && !changes.key.newValue) render();
});

render();
