"use strict";
const API = "https://api.github.com";
const CHUNK = 8 * 1024 * 1024;
const SYSTEMS = { FC: "NES", FDS: "Famicom Disk", GB: "Game Boy", GBC: "Game Boy Color", GBA: "Game Boy Advance", SFC: "SNES", NDS: "Nintendo DS", MD: "Mega Drive", MS: "Master System", GG: "Game Gear", PS: "PlayStation", PICO: "PICO-8" };
const EXT = { nes: "FC", fds: "FDS", gb: "GB", gbc: "GBC", gba: "GBA", sfc: "SFC", smc: "SFC", nds: "NDS", md: "MD", gen: "MD", smd: "MD", "32x": "MD", sms: "MS", gg: "GG", chd: "PS", pbp: "PS", cue: "PS", m3u: "PS", ccd: "PS", sub: "PS", img: "PS", p8: "PICO", png: "PICO", bin: "", iso: "", zip: "", "7z": "" };
const $ = id => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; };
const mb = n => n < 1e6 ? Math.ceil(n / 1e3) + " KB" : (n / 1e6).toFixed(1) + " MB";
let cfg = null, picked = [], busy = false;

const store = {
  get() { for (const s of ["localStorage", "sessionStorage"]) try { const v = JSON.parse(window[s].getItem("miyoo-drop")); if (v) return v; } catch {} return null; },
  set(v, keep) { this.clear(); try { window[keep ? "localStorage" : "sessionStorage"].setItem("miyoo-drop", JSON.stringify(v)); } catch {} },
  clear() { for (const s of ["localStorage", "sessionStorage"]) try { window[s].removeItem("miyoo-drop"); } catch {} }
};

async function gh(method, path, body, c = cfg) {
  for (let i = 0; ; i++) {
    let r;
    try {
      r = await fetch(`${API}/repos/${c.repo}${path}`, { method, cache: "no-store", headers: { Authorization: `Bearer ${c.token}`, Accept: "application/vnd.github+json" }, body: body && JSON.stringify(body) });
    } catch { if (i < 3) { await new Promise(f => setTimeout(f, 1500 * (i + 1))); continue; } throw Error("Connessione assente. Riprova."); }
    if (r.status >= 500 && i < 3) { await new Promise(f => setTimeout(f, 1500 * (i + 1))); continue; }
    if (r.ok) return r.status === 204 ? null : r.json();
    const e = Error({ 401: "Token non valido o scaduto.", 403: "GitHub ha rifiutato la richiesta: controlla i permessi del token o riprova più tardi.", 404: "Repository non trovato, o il token non può accedervi." }[r.status] || `Errore GitHub ${r.status}.`);
    e.status = r.status; throw e;
  }
}

async function connect(c) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(c.repo)) throw Error("Scrivi il repository come utente/nome.");
  const r = await gh("GET", "", null, c);
  if (r.private !== true) throw Error("Il repository è pubblico: chiunque vedrebbe i file. Rendilo privato.");
  try { await gh("GET", "/git/matching-refs/heads/", null, c); }
  catch (e) { // un repository vuoto non accetta i caricamenti
    if (e.status !== 409) throw e;
    await gh("PUT", "/contents/README.md", { message: "Inizializza", content: btoa("Coda di Miyoo Drop\n") }, c);
  }
  cfg = c; $("conn").textContent = c.repo; draw(); poll();
}

const cleanName = n => n.normalize("NFC").replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_").replace(/^[.~ ]+/, "").trim();
const ext = n => n.split(".").pop().toLowerCase();

function draw() {
  $("list").replaceChildren(...picked.map(p => {
    const li = el("li"), row = el("div", "", "row");
    li.append(el("div", p.name)); row.append(el("span", mb(p.file.size), "hint"));
    if (p.state) row.append(el("span", p.state, p.bad ? "bad" : "hint"));
    if (!p.done && !busy) {
      const s = el("select"); s.setAttribute("aria-label", "Console per " + p.name);
      s.append(new Option("Scegli console", ""), ...Object.entries(SYSTEMS).map(([k, v]) => new Option(v, k)));
      s.value = p.dir; s.onchange = () => { p.dir = s.value; draw(); };
      const x = el("button", "Togli", "alt"); x.onclick = () => { picked = picked.filter(q => q !== p); draw(); };
      row.append(s, x);
    }
    li.append(row);
    if (p.progress != null && !p.done) { const b = el("progress"); b.max = 1; b.value = p.progress; p.bar = b; li.append(b); }
    return li;
  }));
  const todo = picked.filter(p => !p.done);
  $("send").disabled = busy || !cfg || !todo.length || todo.some(p => !p.dir);
  $("send").textContent = busy ? "Invio in corso…" : "Invia";
}

$("files").onchange = e => {
  const no = [];
  picked = picked.filter(p => !p.done);
  for (const file of e.target.files) {
    const name = cleanName(file.name), x = ext(name);
    if (!(x in EXT) || (x === "png" && !/\.p8\.png$/i.test(name)) || !file.size) { no.push(file.name); continue; }
    picked.push({ file, name, dir: EXT[x] });
  }
  e.target.value = "";
  $("msg").textContent = no.length ? "Formato non supportato: " + no.join(", ") : cfg ? "" : "Prima completa il collegamento qui sopra.";
  draw();
};

const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
const b64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(",") + 1)); r.onerror = () => no(Error("File non leggibile.")); r.readAsDataURL(blob); });

async function upload(p) {
  const parts = [];
  for (let o = 0; o < p.file.size; o += CHUNK) {
    const piece = p.file.slice(o, o + CHUNK);
    const sha256 = hex(await crypto.subtle.digest("SHA-256", await piece.arrayBuffer()));
    const blob = await gh("POST", "/git/blobs", { content: await b64(piece), encoding: "base64" });
    parts.push({ blob: blob.sha, sha256, size: piece.size });
    p.progress = Math.min(1, (o + piece.size) / p.file.size); if (p.bar) p.bar.value = p.progress;
  }
  const manifest = JSON.stringify({ v: 1, name: p.name, dir: p.dir, size: p.file.size, parts });
  const tree = await gh("POST", "/git/trees", { tree: [{ path: "manifest.json", mode: "100644", type: "blob", content: manifest }, ...parts.map((q, i) => ({ path: "p" + String(i).padStart(4, "0"), mode: "100644", type: "blob", sha: q.blob }))] });
  const commit = await gh("POST", "/git/commits", { message: "Miyoo Drop", tree: tree.sha, parents: [] });
  const id = Date.now().toString(36) + "-" + hex(crypto.getRandomValues(new Uint8Array(4)));
  await gh("POST", "/git/refs", { ref: "refs/heads/job/" + id, sha: commit.sha });
}

$("send").onclick = async () => {
  busy = true; $("msg").textContent = "Tieni aperta questa pagina.";
  let lock; try { lock = await navigator.wakeLock.request("screen"); } catch {}
  for (const p of picked.filter(p => !p.done)) {
    p.progress = 0; p.state = "Invio…"; p.bad = false; draw();
    try { await upload(p); p.done = true; p.state = "Inviato"; }
    catch (e) { p.bad = true; p.state = e.message; p.progress = null; }
    draw();
  }
  busy = false; try { await lock?.release(); } catch {}
  $("msg").textContent = picked.some(p => p.bad) ? "Alcuni file non sono partiti. Premi Invia per riprovare." : "Fatto. Se Miyoo Drop è aperta sulla console, il download parte da solo.";
  draw(); poll();
};

const manifests = new Map();
let queueKey = "", timer = 0, waiting = 0;

async function queue() {
  const refs = await gh("GET", "/git/matching-refs/heads/job/");
  const jobs = await Promise.all(refs.map(async r => {
    const id = r.ref.replace("refs/heads/", "");
    if (!manifests.has(id)) try {
      const f = await gh("GET", `/contents/manifest.json?ref=${encodeURIComponent(id)}`);
      manifests.set(id, JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(f.content.replace(/\s/g, "")), c => c.charCodeAt(0)))));
    } catch {}
    return id;
  }));
  waiting = jobs.length;
  const key = cfg.repo + jobs.join() || "-";
  if (key === queueKey) return; // niente ridisegno se non cambia nulla
  queueKey = key;
  const rows = jobs.map(id => {
    const m = manifests.get(id), li = el("li"), row = el("div", "", "row"), x = el("button", "Annulla", "alt");
    x.onclick = async () => { x.disabled = true; try { await gh("DELETE", "/git/refs/heads/" + id); } catch (e) { $("msg").textContent = e.message; } poll(); };
    row.append(el("span", m ? `${m.name} (${SYSTEMS[m.dir] || m.dir}, ${mb(m.size)})` : id), x); li.append(row); return li;
  });
  $("queue").replaceChildren(...(rows.length ? rows : [el("li", "Nessun gioco in attesa.", "hint")]));
}

const RESULT = { ok: "Aggiunto", had: "Già presente", bad: "Non riuscito", full: "Spazio insufficiente" };
async function live() { // lo stato è il messaggio del commit sul ramo "status"
  let c, s;
  try { c = await gh("GET", "/commits/heads/status"); s = JSON.parse(c.commit.message); }
  catch (e) { if (e instanceof SyntaxError || [404, 409, 422].includes(e.status)) { $("live").hidden = true; return false; } throw e; }
  const when = new Date(c.commit.committer.date), fresh = Date.now() - when < 150000;
  const run = fresh && s.state === "run", at = when.toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" });
  $("live").hidden = false;
  $("state").textContent = run ? `Scarica ${s.name}: ${s.pct}%` : fresh && s.state === "wait" ? "App aperta, in ascolto di nuovi giochi." : s.state === "run" ? `Interrotto durante ${s.name} (${at}).` : `App chiusa. Ultimo collegamento: ${at}.`;
  $("pct").hidden = !run; $("pct").value = s.pct;
  $("results").replaceChildren(...(s.results || []).slice().reverse().map(g => {
    const li = el("li"), row = el("div", "", "row");
    row.append(el("span", g.name + (g.dir ? ` (${SYSTEMS[g.dir] || g.dir})` : "")), el("span", RESULT[g.r] || g.r, g.r === "bad" || g.r === "full" ? "bad" : "hint"));
    li.append(row); return li;
  }));
  return fresh && s.state !== "off";
}

async function poll() { // si aggiorna da solo, ma solo con la pagina visibile
  clearTimeout(timer);
  if (!cfg || document.hidden) return;
  const c = cfg; let next = 20000;
  try { const [, on] = await Promise.all([queue(), live()]); if (on || waiting) next = 5000; }
  catch (e) { if (cfg) { queueKey = ""; $("queue").replaceChildren(el("li", e.message, "bad")); } next = 60000; }
  if (cfg === c) { clearTimeout(timer); timer = setTimeout(poll, next); }
}
$("refresh").onclick = poll;
document.addEventListener("visibilitychange", poll);

const form = () => ({ repo: $("repo").value.trim(), token: $("token").value.trim() });
$("cfg").onsubmit = async e => {
  e.preventDefault(); const c = form(); $("conn").textContent = "verifica…";
  try { await connect(c); store.set(c, $("remember").checked); $("setup").open = false; $("msg").textContent = ""; }
  catch (x) { cfg = null; $("conn").textContent = "non collegato"; $("msg").textContent = x.message; draw(); }
};
$("dl").onclick = () => {
  const c = form(); if (!c.repo || !c.token) { $("msg").textContent = "Compila prima repository e token."; return; }
  const a = el("a"); a.href = URL.createObjectURL(new Blob([`REPO=${c.repo}\nTOKEN=${c.token}\n`], { type: "text/plain" })); a.download = "config.txt"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
$("forget").onclick = () => { store.clear(); cfg = null; queueKey = ""; clearTimeout(timer); $("live").hidden = true; $("cfg").reset(); $("conn").textContent = "non configurato"; $("queue").replaceChildren(); draw(); };

const saved = store.get();
if (saved) { $("repo").value = saved.repo; $("token").value = saved.token; try { $("remember").checked = !!localStorage.getItem("miyoo-drop"); } catch {} connect(saved).catch(e => { $("conn").textContent = "non collegato"; $("msg").textContent = e.message; $("setup").open = true; }); }
else $("setup").open = true;
