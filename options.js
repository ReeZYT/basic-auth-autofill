const rows = document.getElementById("rows");
const statusEl = document.getElementById("status");

function addRow(entry = { enabled: true, pattern: "", realm: "", username: "", password: "" }) {
  const tr = document.createElement("tr");
  tr.innerHTML = `
    <td><input type="checkbox" class="enabled"></td>
    <td><input type="text" class="pattern" placeholder="*.example.com"></td>
    <td><input type="text" class="realm" placeholder="(optional)"></td>
    <td><input type="text" class="username" autocomplete="off"></td>
    <td class="pw">
      <input type="password" class="password" autocomplete="new-password">
      <button class="toggle" title="Anzeigen">👁</button>
    </td>
    <td><button class="remove" title="Löschen">✕</button></td>
  `;
  tr.querySelector(".enabled").checked = entry.enabled !== false;
  tr.querySelector(".pattern").value = entry.pattern || "";
  tr.querySelector(".realm").value = entry.realm || "";
  tr.querySelector(".username").value = entry.username || "";
  tr.querySelector(".password").value = entry.password || "";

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
      password: tr.querySelector(".password").value
    }))
    .filter((e) => e.pattern);
}

async function load() {
  const { entries = [] } = await chrome.storage.local.get("entries");
  if (entries.length === 0) addRow();
  else entries.forEach(addRow);
}

document.getElementById("add").addEventListener("click", () => addRow());
document.getElementById("save").addEventListener("click", async () => {
  await chrome.storage.local.set({ entries: readRows() });
  statusEl.textContent = "Gespeichert ✓";
  setTimeout(() => (statusEl.textContent = ""), 2000);
});

load();
