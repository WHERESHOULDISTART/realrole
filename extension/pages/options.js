"use strict";
const $ = (id) => document.getElementById(id);
const all = (s) => [...document.querySelectorAll(s)];
const send = async (msg) => { const r = await chrome.runtime.sendMessage(msg); if (!r || !r.ok) throw new Error((r && r.error) || "No response"); return r.value; };
const save = (patch) => send({ type: "saveSettings", patch });
const origins = (site) => RR.SITES[site];
let cfg;

async function load() {
  cfg = await send({ type: "getSettings" });
  for (const el of all("[data-site]")) el.checked = Boolean(cfg.sites[el.dataset.site]) && await chrome.permissions.contains({ origins: origins(el.dataset.site) });
  for (const el of all("[name=mode]")) el.checked = el.value === cfg.mode;
  for (const el of all("[data-hide]")) el.checked = cfg.hide.includes(el.dataset.hide);
  $("network").checked = cfg.network;
  $("blocked").value = cfg.blocked.join("\n");
  const tracked = Object.values((await chrome.storage.local.get("tracked")).tracked || {}).sort((a, b) => b.at - a.at);
  const names = { applied: "Applied", replied: "They replied", ghosted: "No reply" };
  if (!tracked.length) { $("tracked").textContent = "None yet. Set a status from the popup when you apply, and RealRole will warn you about companies that never answered."; return; }
  const table = document.createElement("table");
  const row = (cells, tag) => { const tr = document.createElement("tr"); for (const c of cells) { const el = document.createElement(tag); el.append(c); tr.append(el); } return tr; };
  table.append(row(["Job", "Company", "Status", "Since"], "th"));
  for (const t of tracked) {
    let title = t.title || "Untitled";
    if (/^https?:\/\//.test(t.url)) { title = document.createElement("a"); title.href = t.url; title.textContent = t.title || "Untitled"; title.target = "_blank"; title.rel = "noopener noreferrer"; }
    table.append(row([title, t.company || "", names[t.status] || t.status, new Date(t.at).toLocaleDateString()], "td"));
  }
  $("tracked").replaceChildren(table);
}

for (const el of all("[data-site]")) el.addEventListener("change", async () => {
  const site = el.dataset.site, name = el.nextElementSibling.textContent;
  const granted = el.checked ? await chrome.permissions.request({ origins: origins(site) }) : (await chrome.permissions.remove({ origins: origins(site) }), false);
  el.checked = granted;
  cfg = await send({ type: "getSettings" });
  await save({ sites: Object.assign({}, cfg.sites, { [site]: granted }) });
  $("siteStatus").textContent = granted ? name + " is on. Reload any open " + name + " tabs." : name + " is off. Reload any open " + name + " tabs.";
});
for (const el of all("[name=mode]")) el.addEventListener("change", () => save({ mode: el.value }));
for (const el of all("[data-hide]")) el.addEventListener("change", () => save({ hide: all("[data-hide]").filter((x) => x.checked).map((x) => x.dataset.hide) }));
$("network").addEventListener("change", () => save({ network: $("network").checked }));
$("saveBlocked").addEventListener("click", async () => { await save({ blocked: [...new Set($("blocked").value.split("\n").map((s) => s.trim()).filter(Boolean))] }); $("blockedStatus").textContent = "Saved"; });
$("export").addEventListener("click", async () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(await chrome.storage.local.get(null), null, 2)], { type: "application/json" }));
  const a = document.createElement("a"); a.href = url; a.download = "realrole-data.json"; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$("clear").addEventListener("click", async () => { if (!confirm("Delete your RealRole history and applications? This can't be undone.")) return; await send({ type: "clearData" }); await load(); $("dataStatus").textContent = "Deleted"; });
load();
