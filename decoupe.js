// Découpeur audio : forme d'onde, curseurs de coupure déplaçables, écoute, export des parties.
// Ouvert depuis app.js avec openSplitter(file, outils).

const PREVIEW_RATE = 8000; // aperçu mono basse définition : sert au dessin (et à l'écoute de secours)
const HIT = 7;             // tolérance en pixels pour attraper une coupure

let dlg = null;
let state = null;

function fmt(t) {
  if (!Number.isFinite(t)) t = 0;
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const ss = s.toFixed(1).padStart(4, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${String(m).padStart(2, "0")}:${ss}`;
}
function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function cleanName(s) {
  return s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "partie";
}
function extOf(name) { return (name.split(".").pop() || "").toLowerCase(); }

function buildDialog() {
  dlg = document.createElement("dialog");
  dlg.className = "split-dialog";
  dlg.innerHTML = `
    <div class="split-head">
      <div><p class="eyebrow">DÉCOUPER L'AUDIO</p><h2 id="spTitle"></h2></div>
      <button class="remove" id="spClose" aria-label="Fermer">×</button>
    </div>
    <div class="split-wave-wrap"><canvas id="spWave"></canvas><div id="spLoading" class="split-loading">Analyse de l'audio…</div></div>
    <input id="spScroll" class="split-scroll" type="range" min="0" max="1000" value="0" aria-label="Défilement" hidden>
    <div class="split-bar">
      <button id="spPlay" class="button button-primary" aria-label="Lecture">▶</button>
      <span id="spTime" class="split-time">00:00.0 / 00:00.0</span>
      <button id="spCut" class="button button-quiet">✂ Couper ici</button>
      <button id="spDel" class="button button-quiet split-del" disabled title="Supprimer la coupure sélectionnée (touche Suppr)">🗑 Supprimer la coupure</button>
      <button id="spUndo" class="button button-quiet" disabled title="Annuler la dernière action (Ctrl+Z)">↶ Annuler</button>
      <label class="split-zoom">Zoom
        <select id="spZoom"><option value="0">Tout</option><option value="600">10 min</option><option value="120">2 min</option><option value="30">30 s</option><option value="8">8 s</option></select>
      </label>
    </div>
    <p class="split-help">Double-clic ou touche C : ajouter une coupure · Clic sur une coupure : la sélectionner (orange vif), puis Suppr ou 🗑 pour l'effacer · Glisser une coupure : l'ajuster · Ctrl+Z : annuler · Clic ailleurs : déplacer la lecture · Espace : lecture/pause</p>
    <div id="spSegments" class="split-segments"></div>
    <div class="split-foot">
      <label>Format des parties
        <select id="spFormat"><option value="mp3">MP3</option><option value="copy">Format d'origine (sans réencodage, plus rapide)</option><option value="wav">WAV</option></select>
      </label>
      <button id="spExport" class="button button-primary">Exporter les parties cochées</button>
    </div>`;
  document.body.appendChild(dlg);

  const $ = s => dlg.querySelector(s);
  $("#spClose").addEventListener("click", () => dlg.close());
  dlg.addEventListener("close", teardown);
  $("#spPlay").addEventListener("click", () => togglePlay());
  $("#spCut").addEventListener("click", () => addCut(state.player.time()));
  $("#spDel").addEventListener("click", () => deleteCut(state?.sel ?? -1));
  $("#spUndo").addEventListener("click", undo);
  $("#spZoom").addEventListener("change", e => setZoom(Number(e.target.value)));
  $("#spScroll").addEventListener("input", e => {
    const s = state; if (!s) return;
    s.viewStart = (Number(e.target.value) / 1000) * Math.max(0, s.duration - s.viewDur);
    draw();
  });
  $("#spExport").addEventListener("click", () => exportParts().catch(err => { state?.tools.notify(err.message || "Erreur d'export"); setBusy(false); }));
  $("#spSegments").addEventListener("input", onSegmentInput);
  $("#spSegments").addEventListener("change", onSegmentInput);
  $("#spSegments").addEventListener("click", onSegmentClick);

  const cv = $("#spWave");
  cv.addEventListener("pointerdown", onPointerDown);
  cv.addEventListener("pointermove", onPointerMove);
  cv.addEventListener("pointerup", onPointerUp);
  cv.addEventListener("pointercancel", onPointerUp);
  cv.addEventListener("dblclick", e => { if (state?.ready) addCut(xToTime(localX(e))); });
  cv.addEventListener("contextmenu", e => {
    e.preventDefault();
    const i = cutAt(localX(e));
    if (i >= 0) deleteCut(i);
  });
  cv.addEventListener("wheel", e => {
    const s = state; if (!s?.ready || s.viewDur >= s.duration) return;
    e.preventDefault();
    s.viewStart = Math.min(Math.max(0, s.viewStart + (e.deltaY + e.deltaX) / 600 * s.viewDur), s.duration - s.viewDur);
    syncScroll(); draw();
  }, { passive: false });
  document.addEventListener("keydown", e => {
    if (!dlg.open || !state?.ready || e.target.closest?.("input,select,textarea")) return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    if (e.key === "c" || e.key === "C") { e.preventDefault(); addCut(state.player.time()); }
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); deleteCut(state.sel); }
    if ((e.ctrlKey || e.metaKey) && (e.key === "z" || e.key === "Z")) { e.preventDefault(); undo(); }
  });
  window.addEventListener("resize", () => { if (dlg.open) draw(); });
}

export async function openSplitter(file, tools) {
  if (!dlg) buildDialog();
  if (state) teardown();
  const $ = s => dlg.querySelector(s);
  $("#spTitle").textContent = file.name;
  $("#spSegments").innerHTML = "";
  $("#spLoading").hidden = false;
  $("#spLoading").textContent = "Analyse de l'audio…";
  $("#spZoom").value = "0";
  $("#spScroll").hidden = true;
  const base = file.name.replace(/\.[^.]+$/, "");
  state = { file, tools, base, ready: false, duration: 0, preview: null, cuts: [], segMeta: [], sel: -1, history: [], viewStart: 0, viewDur: 1, drag: -1, raf: 0, stopAt: null, player: null };
  dlg.showModal();
  try {
    const preview = await loadPreview(file, tools);
    if (!state || state.file !== file) return;
    state.preview = preview;
    state.duration = preview.length / PREVIEW_RATE;
    state.viewDur = state.duration;
    state.player = await makePlayer(file, preview, state.duration);
    state.ready = true;
    $("#spLoading").hidden = true;
    syncSegments();
    draw();
    loop();
  } catch (err) {
    $("#spLoading").textContent = "Impossible de lire cet audio : " + (err.message || err);
  }
}

function teardown() {
  const s = state; if (!s) return;
  cancelAnimationFrame(s.raf);
  s.player?.destroy();
  state = null;
}

// --- Aperçu (forme d'onde) -----------------------------------------------------------------

async function loadPreview(file, tools) {
  // 1) décodage natif du navigateur, rééchantillonné en 8 kHz pour rester léger en mémoire
  if (file.size <= 150e6 && typeof OfflineAudioContext !== "undefined") {
    try {
      const ctx = new OfflineAudioContext(1, 1, PREVIEW_RATE);
      const buf = await ctx.decodeAudioData(await file.arrayBuffer());
      const n = buf.length, out = new Float32Array(n);
      for (let c = 0; c < buf.numberOfChannels; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < n; i++) out[i] += d[i] / buf.numberOfChannels;
      }
      if (n > 0) return out;
    } catch (_) { /* format non décodable par le navigateur : on passe par FFmpeg */ }
  }
  // 2) FFmpeg (vidéos, MKV, gros fichiers)
  dlg.querySelector("#spLoading").textContent = "Analyse avec le moteur audio/vidéo…";
  const engine = await tools.loadFFmpeg();
  const input = "prev_in." + (extOf(file.name) || "bin");
  await engine.writeFile(input, new Uint8Array(await file.arrayBuffer()));
  try {
    await engine.exec(["-i", input, "-vn", "-ac", "1", "-ar", String(PREVIEW_RATE), "-f", "f32le", "prev.raw"]);
    const data = await engine.readFile("prev.raw");
    await engine.deleteFile("prev.raw");
    if (!data.byteLength) throw Error("aucune piste audio trouvée");
    return new Float32Array(data.buffer, data.byteOffset, Math.floor(data.byteLength / 4));
  } finally {
    await engine.deleteFile(input).catch(() => {});
  }
}

// --- Lecture --------------------------------------------------------------------------------

async function makePlayer(file, preview, duration) {
  // Lecture du fichier d'origine (pleine qualité, sans tout charger en mémoire).
  const url = URL.createObjectURL(file);
  const audio = new Audio();
  audio.preload = "auto";
  audio.src = url;
  const ok = await new Promise(res => {
    const t = setTimeout(() => res(false), 8000);
    audio.addEventListener("loadedmetadata", () => { clearTimeout(t); res(true); }, { once: true });
    audio.addEventListener("error", () => { clearTimeout(t); res(false); }, { once: true });
  });
  if (ok) {
    return {
      time: () => audio.currentTime,
      playing: () => !audio.paused,
      play: from => { audio.currentTime = from; return audio.play(); },
      pause: () => audio.pause(),
      seek: t => { audio.currentTime = t; },
      destroy: () => { audio.pause(); audio.removeAttribute("src"); audio.load(); URL.revokeObjectURL(url); }
    };
  }
  URL.revokeObjectURL(url);
  // Secours : écoute de l'aperçu 8 kHz (qualité téléphone, suffisante pour placer les coupures).
  const ctx = new AudioContext();
  const buf = ctx.createBuffer(1, preview.length, PREVIEW_RATE);
  buf.copyToChannel(preview, 0);
  let src = null, startedAt = 0, offset = 0;
  const stop = () => { if (src) { src.onended = null; src.stop(); src = null; } };
  const p = {
    time: () => src ? Math.min(duration, offset + ctx.currentTime - startedAt) : offset,
    playing: () => !!src,
    play: async from => {
      stop(); await ctx.resume();
      offset = from; src = ctx.createBufferSource(); src.buffer = buf; src.connect(ctx.destination);
      src.onended = () => { offset = p.time(); src = null; };
      startedAt = ctx.currentTime; src.start(0, from);
    },
    pause: () => { offset = p.time(); stop(); },
    seek: t => { const was = !!src; offset = t; if (was) p.play(t); },
    destroy: () => { stop(); ctx.close(); }
  };
  state && state.tools.notify("Lecture en qualité réduite (format non lisible directement par le navigateur).");
  return p;
}

function togglePlay(from) {
  const s = state; if (!s?.ready) return;
  if (s.player.playing() && from === undefined) { s.player.pause(); s.stopAt = null; }
  else s.player.play(from ?? (s.player.time() >= s.duration - 0.05 ? 0 : s.player.time())).catch(() => {});
}

function loop() {
  const s = state; if (!s) return;
  if (s.stopAt !== null && s.player.time() >= s.stopAt) { s.player.pause(); s.player.seek(s.stopAt); s.stopAt = null; }
  const t = s.player.time();
  // en zoom, la vue suit la lecture
  if (s.player.playing() && s.viewDur < s.duration && (t < s.viewStart || t > s.viewStart + s.viewDur)) {
    s.viewStart = Math.min(Math.max(0, t - s.viewDur * 0.1), s.duration - s.viewDur); syncScroll();
  }
  dlg.querySelector("#spPlay").textContent = s.player.playing() ? "⏸" : "▶";
  dlg.querySelector("#spTime").textContent = fmt(t) + " / " + fmt(s.duration);
  draw();
  s.raf = requestAnimationFrame(loop);
}

// --- Vue, zoom, dessin ----------------------------------------------------------------------

function setZoom(sec) {
  const s = state; if (!s?.ready) return;
  const centre = s.player.time();
  s.viewDur = sec > 0 && sec < s.duration ? sec : s.duration;
  s.viewStart = Math.min(Math.max(0, centre - s.viewDur / 2), s.duration - s.viewDur);
  dlg.querySelector("#spScroll").hidden = s.viewDur >= s.duration;
  syncScroll(); draw();
}
function syncScroll() {
  const s = state, r = dlg.querySelector("#spScroll"), span = s.duration - s.viewDur;
  r.value = span > 0 ? Math.round(s.viewStart / span * 1000) : 0;
}
function localX(e) { return e.clientX - e.currentTarget.getBoundingClientRect().left; }
function cssWidth() { return dlg.querySelector("#spWave").clientWidth || 1; }
function xToTime(x) { const s = state; return Math.min(s.duration, Math.max(0, s.viewStart + x / cssWidth() * s.viewDur)); }
function timeToX(t) { const s = state; return (t - s.viewStart) / s.viewDur * cssWidth(); }
function cutAt(x) {
  const s = state; let best = -1, bd = HIT;
  s.cuts.forEach((c, i) => { const d = Math.abs(timeToX(c) - x); if (d <= bd) { bd = d; best = i; } });
  return best;
}

function draw() {
  const s = state; if (!s?.ready) return;
  const cv = dlg.querySelector("#spWave"), dpr = window.devicePixelRatio || 1;
  const w = cv.clientWidth, h = cv.clientHeight;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
  const g = cv.getContext("2d");
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);

  // parties décochées en grisé
  const bounds = [0, ...s.cuts, s.duration];
  for (let i = 0; i < bounds.length - 1; i++) {
    if (s.segMeta[i]?.keep === false) {
      const x0 = timeToX(bounds[i]), x1 = timeToX(bounds[i + 1]);
      g.fillStyle = "#ff6b6b22"; g.fillRect(x0, 0, x1 - x0, h);
    }
  }

  // forme d'onde (min/max par colonne de pixels)
  const p = s.preview, mid = h / 2;
  const first = s.viewStart * PREVIEW_RATE, per = s.viewDur * PREVIEW_RATE / w;
  g.fillStyle = "#8ba8ff";
  for (let x = 0; x < w; x++) {
    const a = Math.floor(first + x * per), b = Math.min(p.length, Math.max(a + 1, Math.floor(first + (x + 1) * per)));
    let mn = 0, mx = 0;
    const step = Math.max(1, Math.floor((b - a) / 400)); // échantillonnage des longues colonnes
    for (let i = a; i < b; i += step) { const v = p[i]; if (v < mn) mn = v; else if (v > mx) mx = v; }
    const y0 = mid - mx * mid * 0.95, y1 = mid - mn * mid * 0.95;
    g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
  }
  g.fillStyle = "#ffffff22"; g.fillRect(0, mid, w, 1);

  // graduations
  g.fillStyle = "#9aa8bd"; g.font = "10px system-ui, sans-serif";
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
  const tick = steps.find(t => t / s.viewDur * w >= 80) || 3600;
  for (let t = Math.ceil(s.viewStart / tick) * tick; t <= s.viewStart + s.viewDur; t += tick) {
    const x = timeToX(t); g.fillRect(x, h - 6, 1, 6); g.fillText(fmt(t).replace(/\.0$/, ""), x + 3, h - 8);
  }

  // coupures
  s.cuts.forEach((c, i) => {
    const x = timeToX(c); if (x < -10 || x > w + 10) return;
    const selected = i === s.sel;
    g.fillStyle = selected ? "#ff7a1a" : "#ffb347";
    g.fillRect(x - (selected ? 2 : 1), 0, selected ? 4 : 2, h);
    g.beginPath(); g.moveTo(x - 6, 0); g.lineTo(x + 6, 0); g.lineTo(x, 9); g.closePath(); g.fill();
    g.font = "bold 10px system-ui, sans-serif"; g.fillText(String(i + 1), x + 4, 20);
  });

  // tête de lecture
  const px = timeToX(s.player.time());
  g.fillStyle = "#58d6a0"; g.fillRect(px - 1, 0, 2, h);
}

// --- Souris : lecture, ajout et déplacement des coupures -------------------------------------

function onPointerDown(e) {
  const s = state; if (!s?.ready || e.button !== 0) return;
  const x = localX(e), i = cutAt(x);
  if (i >= 0) { remember(); s.dragMoved = false; s.drag = i; s.sel = i; e.currentTarget.setPointerCapture(e.pointerId); syncButtons(); }
  else { s.player.seek(xToTime(x)); s.stopAt = null; if (s.sel >= 0) { s.sel = -1; syncButtons(); } }
}
function onPointerMove(e) {
  const s = state; if (!s?.ready) return;
  const x = localX(e);
  e.currentTarget.style.cursor = s.drag >= 0 || cutAt(x) >= 0 ? "ew-resize" : "pointer";
  if (s.drag < 0) return;
  const lo = s.drag > 0 ? s.cuts[s.drag - 1] + 0.05 : 0.05;
  const hi = s.drag < s.cuts.length - 1 ? s.cuts[s.drag + 1] - 0.05 : s.duration - 0.05;
  s.cuts[s.drag] = Math.min(hi, Math.max(lo, xToTime(x)));
  s.dragMoved = true;
  updateSegmentTimes();
}
function onPointerUp() {
  const s = state; if (!s || s.drag < 0) return;
  if (!s.dragMoved) s.history.pop(); // simple sélection : rien à annuler
  s.drag = -1; syncSegments();
}

function remember() {
  const s = state;
  s.history.push({ cuts: s.cuts.slice(), segMeta: s.segMeta.map(m => ({ ...m })) });
  if (s.history.length > 100) s.history.shift();
}
function undo() {
  const s = state; if (!s?.ready || !s.history.length) return;
  const h = s.history.pop();
  s.cuts = h.cuts; s.segMeta = h.segMeta; s.sel = -1;
  syncSegments(); draw();
}
function deleteCut(i) {
  const s = state; if (!s?.ready || i < 0 || i >= s.cuts.length) return;
  remember();
  s.cuts.splice(i, 1); s.segMeta.splice(i + 1, 1); s.sel = -1;
  syncSegments(); draw();
}
function syncButtons() {
  const s = state; if (!s) return;
  dlg.querySelector("#spDel").disabled = s.sel < 0;
  dlg.querySelector("#spUndo").disabled = !s.history.length;
}

function addCut(t) {
  const s = state; if (!s?.ready) return;
  if (t <= 0.05 || t >= s.duration - 0.05) return s.tools.notify("Placez la coupure à l'intérieur de l'audio.");
  if (s.cuts.some(c => Math.abs(c - t) < 0.1)) return;
  // la partie coupée en deux garde son nom pour la 1re moitié, la 2e reçoit un nom par défaut
  remember();
  const idx = s.cuts.filter(c => c < t).length;
  s.cuts.splice(idx, 0, t);
  s.sel = idx; // une coupure posée par erreur s'efface aussitôt avec Suppr
  s.segMeta.splice(idx + 1, 0, { name: null, keep: s.segMeta[idx]?.keep ?? true });
  syncSegments(); draw();
}

// --- Liste des parties ------------------------------------------------------------------------

function segments() {
  const s = state, b = [0, ...s.cuts, s.duration];
  return b.slice(0, -1).map((start, i) => ({ start, end: b[i + 1] }));
}
function syncSegments() {
  const s = state, segs = segments();
  while (s.segMeta.length < segs.length) s.segMeta.push({ name: null, keep: true });
  s.segMeta.length = segs.length;
  dlg.querySelector("#spSegments").innerHTML =
    `<div class="split-row split-row-head"><span></span><span>Partie</span><span>Début → fin</span><span>Durée</span><span></span><span>Coupure</span></div>` +
    segs.map((g, i) => {
      const m = s.segMeta[i], name = m.name ?? `${s.base} - ${String(i + 1).padStart(2, "0")}`;
      return `<div class="split-row" data-i="${i}">
        <input type="checkbox" data-keep="${i}" ${m.keep ? "checked" : ""} title="Garder cette partie">
        <input class="split-name" data-name="${i}" value="${esc(name)}" aria-label="Nom de la partie ${i + 1}">
        <span class="split-range" data-range="${i}">${fmt(g.start)} → ${fmt(g.end)}</span>
        <span class="split-dur" data-dur="${i}">${fmt(g.end - g.start)}</span>
        <button class="button button-quiet split-mini" data-playseg="${i}" title="Écouter cette partie">▶</button>
        ${i < s.cuts.length ? `<button class="remove split-mini" data-delcut="${i}" title="Supprimer la coupure n°${i + 1} : cette partie fusionne avec la suivante">✕ coupure</button>` : "<span></span>"}
      </div>`;
    }).join("");
  updateExportLabel();
  if (s.sel >= s.cuts.length) s.sel = -1;
  syncButtons();
}
function updateSegmentTimes() {
  segments().forEach((g, i) => {
    const r = dlg.querySelector(`[data-range="${i}"]`), d = dlg.querySelector(`[data-dur="${i}"]`);
    if (r) r.textContent = `${fmt(g.start)} → ${fmt(g.end)}`;
    if (d) d.textContent = fmt(g.end - g.start);
  });
}
function updateExportLabel() {
  const n = state.segMeta.filter(m => m.keep).length;
  dlg.querySelector("#spExport").textContent = n ? `Exporter ${n} partie${n > 1 ? "s" : ""}` : "Aucune partie cochée";
  dlg.querySelector("#spExport").disabled = !n;
}
function onSegmentInput(e) {
  const s = state; if (!s) return;
  if (e.target.dataset.name !== undefined) s.segMeta[Number(e.target.dataset.name)].name = e.target.value;
  if (e.target.dataset.keep !== undefined) { s.segMeta[Number(e.target.dataset.keep)].keep = e.target.checked; updateExportLabel(); draw(); }
}
function onSegmentClick(e) {
  const s = state; if (!s?.ready) return;
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.playseg !== undefined) {
    const g = segments()[Number(b.dataset.playseg)];
    s.stopAt = g.end; togglePlay(g.start);
  }
  if (b.dataset.delcut !== undefined) deleteCut(Number(b.dataset.delcut));
}

// --- Export -------------------------------------------------------------------------------------

function setBusy(on) {
  dlg.querySelector("#spExport").disabled = on;
  dlg.querySelector("#spFormat").disabled = on;
  if (!on) updateExportLabel();
}

async function exportParts() {
  const s = state; if (!s?.ready) return;
  const fmtSel = dlg.querySelector("#spFormat").value, origExt = extOf(s.file.name) || "bin";
  const parts = segments().map((g, i) => ({ ...g, ...s.segMeta[i], i })).filter(p => p.keep);
  if (!parts.length) return;
  setBusy(true);
  s.player.pause();
  const engine = await s.tools.loadFFmpeg();
  const input = "cut_in." + origExt;
  await engine.writeFile(input, new Uint8Array(await s.file.arrayBuffer()));
  const outExt = fmtSel === "mp3" ? "mp3" : fmtSel === "wav" ? "wav" : origExt;
  const files = [], used = new Set();
  try {
    for (let k = 0; k < parts.length; k++) {
      const p = parts[k];
      dlg.querySelector("#spExport").textContent = `Partie ${k + 1}/${parts.length}…`;
      const out = `cut_out_${k}.${outExt}`;
      const args = ["-ss", p.start.toFixed(3), "-i", input, "-t", (p.end - p.start).toFixed(3), "-vn"];
      if (fmtSel === "mp3") args.push("-codec:a", "libmp3lame", "-q:a", "2");
      else if (fmtSel === "wav") args.push("-acodec", "pcm_s16le");
      else args.push("-c:a", "copy");
      args.push(out);
      const code = await engine.exec(args);
      const data = await engine.readFile(out).catch(() => null);
      await engine.deleteFile(out).catch(() => {});
      if (code !== 0 || !data || !data.byteLength) throw Error(`La partie ${p.i + 1} n'a pas pu être créée` + (fmtSel === "copy" ? " (essayez le format MP3)." : "."));
      let name = cleanName(p.name ?? `${s.base} - ${String(p.i + 1).padStart(2, "0")}`), n = 2;
      while (used.has(name.toLowerCase())) name = cleanName(p.name ?? s.base) + " (" + n++ + ")";
      used.add(name.toLowerCase());
      files.push({ name: `${name}.${outExt}`, data });
    }
  } finally {
    await engine.deleteFile(input).catch(() => {});
  }
  const mime = outExt === "mp3" ? "audio/mpeg" : outExt === "wav" ? "audio/wav" : "application/octet-stream";
  if (files.length === 1) s.tools.download(new Blob([files[0].data], { type: mime }), files[0].name);
  else {
    const z = await s.tools.getZip(), zip = new z.default();
    files.forEach(f => zip.file(f.name, f.data));
    s.tools.download(await zip.generateAsync({ type: "blob" }), `${cleanName(s.base)} - découpage.zip`);
  }
  s.tools.notify(`${files.length} partie${files.length > 1 ? "s" : ""} exportée${files.length > 1 ? "s" : ""}.`);
  setBusy(false);
}

// Pour les tests automatisés.
export function _debugState() { return state; }
