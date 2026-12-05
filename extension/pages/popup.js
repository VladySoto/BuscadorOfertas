import { emptyState, withDefaults } from "../src/engine.js";
import { ago, h, inMinutes, send } from "./ui.js";

const $ = (id) => document.getElementById(id);

async function render() {
  const { state = emptyState(), config, status = {} } =
    await chrome.storage.local.get(["state", "config", "status"]);
  const cfg = withDefaults(config);
  const all = Object.values(state.listings);
  $("nNew").textContent = all.filter((r) => r.notified && !r.seenByUser && r.vote == null).length;
  $("nDeals").textContent = all.filter((r) => !r.suspicious && (r.score || 0) >= cfg.minScore).length;
  $("nVotes").textContent = all.filter((r) => r.vote != null).length;
  $("paused").checked = cfg.paused;
  $("run").disabled = !!status.running;
  const s = $("status");
  s.replaceChildren();
  if (status.loggedIn === false) s.append(h("div", { class: "bad" }, "⚠️ Inicia sesión en Facebook"));
  if (status.running) s.append(`🔎 Buscando: ${status.current || "…"}`);
  else s.append(`Última: ${ago(status.lastRun)}${cfg.paused ? " · ⏸️ en pausa" : ` · próxima ${inMinutes(status.nextRun)}`}`);
  if (status.lastError) s.append(h("div", { class: "bad" }, status.lastError));
}

$("open").addEventListener("click", () => {
  chrome.tabs.create({ url: chrome.runtime.getURL("pages/dashboard.html") });
  window.close();
});
$("run").addEventListener("click", async () => {
  await send({ type: "runNow" });
  setTimeout(render, 300);
});
$("paused").addEventListener("change", async (e) => {
  const config = withDefaults((await chrome.storage.local.get("config")).config);
  await chrome.storage.local.set({ config: { ...config, paused: e.target.checked } });
});
chrome.storage.onChanged.addListener(render);
render();
