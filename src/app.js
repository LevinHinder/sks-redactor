// SKS Redactor — app wiring: load images, drive the multi-oval reticle + renderer,
// stamp the credit, and save into an /edited subfolder (or download as a fallback).

import { state, persist, initForImage, syncTemplate, clamp } from './store.js';
import { loadImage, outputType, canvasToBlob, downloadBlob } from './image-io.js';
import { createZip } from './zip.js';
import { createCanvas2DRenderer } from './blur-canvas2d.js';
import { drawCredit, fontsReady } from './attribution.js';
import { createOverlay } from './overlay.js';
import {
  supportsDirectoryPicker, pickDirectory, fileFromItem, saveToEdited, itemsFromFileList,
} from './fs-folder.js';

const MAX_CANVAS = 16384;
const $ = (id) => document.getElementById(id);

const stage = $('stage');
const viewCanvas = $('view');
const overlayCanvas = $('overlay');
const viewCtx = viewCanvas.getContext('2d');
const dropHint = $('dropHint');

let dpr = Math.min(window.devicePixelRatio || 1, 2);

const renderer = createCanvas2DRenderer();
$('renderMode').textContent = 'CPU';

const overlay = createOverlay(overlayCanvas, onOverlayChange);

const activeParams = () => (state.selected >= 0 ? state.ovals[state.selected] : state.template);
const creditSizeFrac = () => (state.creditSize / 100) * 0.045; // 0-100 -> 0-4.5% of height
const creditOpacityVal = () => state.creditOpacity / 100;

// ---------- paint loop ----------
let rafPending = false;
function schedule() {
  if (rafPending) return;
  rafPending = true;
  requestAnimationFrame(() => { rafPending = false; paint(); });
}

function fitView() {
  const sw = stage.clientWidth, sh = stage.clientHeight;
  const { width: w, height: h } = state.image;
  const scale = Math.min(sw / w, sh / h);
  state.view = { scale, ox: (sw - w * scale) / 2, oy: (sh - h * scale) / 2 };
}

function layout() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  const sw = stage.clientWidth, sh = stage.clientHeight;
  viewCanvas.width = Math.max(1, Math.round(sw * dpr));
  viewCanvas.height = Math.max(1, Math.round(sh * dpr));
  overlay.resize(sw, sh, dpr);
  if (state.image) fitView();
  paint();
}

function paint() {
  const sw = viewCanvas.width / dpr, sh = viewCanvas.height / dpr;
  viewCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  viewCtx.clearRect(0, 0, sw, sh);
  if (!state.image) return;

  const { width: w, height: h } = state.image;
  const { scale, ox, oy } = state.view;
  // Cap preview resolution so the CPU renderer stays smooth on big/high-DPI images.
  let pw = w * scale * dpr, ph = h * scale * dpr;
  const CAP = 1500, mx = Math.max(pw, ph);
  if (mx > CAP) { const f = CAP / mx; pw *= f; ph *= f; }
  const prevW = Math.max(1, Math.round(pw));
  const prevH = Math.max(1, Math.round(ph));

  const _t0 = performance.now();
  renderer.render(prevW, prevH, state.ovals);
  window.__renderMs = performance.now() - _t0;

  viewCtx.imageSmoothingEnabled = true;
  viewCtx.imageSmoothingQuality = 'high';
  viewCtx.drawImage(renderer.canvas, 0, 0, renderer.canvas.width, renderer.canvas.height,
    ox, oy, w * scale, h * scale);
  drawCredit(viewCtx, state.creditName, ox, oy, w * scale, h * scale, creditSizeFrac(), creditOpacityVal());

  overlay.draw();
  updateReadouts();
}

function updateReadouts() {
  const a = activeParams();
  $('roIntensity').textContent = Math.round(a.intensity);
  $('roSoftness').textContent = Math.round(a.softness);
  $('roFeather').textContent = Math.round(a.feather);
  const deg = ((a.angle * 180 / Math.PI) % 360 + 360) % 360;
  $('roBearing').textContent = `${deg.toFixed(0)}°`;
  const o = state.selected >= 0 ? state.ovals[state.selected] : null;
  $('roSize').textContent = o ? `${Math.round(o.rx)}×${Math.round(o.ry)}` : '—';
  $('ovalCount').textContent = state.ovals.length
    ? `${state.ovals.length} oval${state.ovals.length > 1 ? 's' : ''}` + (state.selected >= 0 ? ` · #${state.selected + 1} selected` : ' · none selected')
    : 'click a face to add an oval';
}

// Called by the overlay on create / select / move / resize.
function onOverlayChange(commit) {
  syncControls();
  schedule();
  if (commit) persist();
}

// ---------- controls sync ----------
function syncControls() {
  const a = activeParams();
  $('intensity').value = a.intensity;
  $('softness').value = a.softness;
  $('feather').value = a.feather;
  $('creditName').value = state.creditName;
  $('creditEcho').textContent = state.creditName.trim() || '…';
  $('creditSize').value = state.creditSize;
  $('creditOpacity').value = state.creditOpacity;
  $('roCreditSize').textContent = Math.round(state.creditSize);
  $('roCreditOpacity').textContent = Math.round(state.creditOpacity);
}

// ---------- image loading ----------
async function applyImage(blob, name, handle) {
  try {
    const img = await loadImage(blob, name);
    state.image = img;
    state.fileHandle = handle || null;
    renderer.setImage(img.bitmap);
    initForImage();
    // warm up the blur path so the first edit isn't slow
    try { renderer.render(48, 48, [{ cx: 24, cy: 24, rx: 10, ry: 8, angle: 0, intensity: 60, softness: 20, feather: 50 }]); } catch { /* ignore */ }
    syncControls();
    fitView();
    dropHint.classList.add('hidden');
    $('saveBtn').disabled = false;
    $('fileMeta').textContent = `${name} · ${img.width}×${img.height}`;
    paint();
  } catch (e) {
    console.error(e);
    toast('Could not open that image', 'err');
  }
}

// Remember the current image's ovals before navigating away.
function saveCurrentToEdits() {
  const f = state.folder;
  if (f.mode !== 'none' && f.index >= 0) {
    f.edits[f.index] = state.ovals.map((o) => ({ ...o }));
  }
}

async function loadIndex(i) {
  const f = state.folder;
  if (i < 0 || i >= f.items.length) return;
  saveCurrentToEdits();
  f.index = i;
  const item = f.items[i];
  try {
    const file = await fileFromItem(item);
    await applyImage(file, item.name, item.handle || null);
    // restore this image's remembered edits, if any
    const saved = f.edits[i];
    if (saved && saved.length) {
      state.ovals = saved.map((o) => ({ ...o }));
      state.selected = -1;
      syncControls();
      paint();
    }
    updateFolderUI();
  } catch (e) {
    console.error(e);
    toast('Could not read ' + item.name, 'err');
  }
}

function updateFolderUI() {
  const f = state.folder;
  const nav = $('folderNav');
  if (f.mode === 'none' || f.items.length === 0) { nav.hidden = true; }
  else {
    nav.hidden = false;
    const pad = (n) => String(n).padStart(2, '0');
    $('folderCounter').textContent = `${pad(f.index + 1)} / ${pad(f.items.length)}`;
    $('prevBtn').disabled = f.index <= 0;
    $('nextBtn').disabled = f.index >= f.items.length - 1;
  }
  updateSaveLabel();
}

function updateSaveLabel() {
  const f = state.folder;
  const fs = f.mode === 'fs';
  const inFolder = f.mode !== 'none' && f.items.length > 0;
  $('saveBtn').textContent = fs ? 'Save to /edited' : (inFolder ? 'Download this' : 'Download');
  const all = $('saveAllBtn');
  all.hidden = !inFolder;
  all.textContent = fs ? 'Save all → /edited' : 'Download all (.zip)';
  $('outputHint').innerHTML = fs
    ? 'Save writes copies into an <code>edited</code> subfolder. Originals untouched.'
    : (inFolder ? 'Bulk saves all edited photos as a single <code>.zip</code>.' : 'Downloads the edited photo.');
}

// ---------- folder open ----------
async function openFolder() {
  if (supportsDirectoryPicker()) {
    try {
      const { dirHandle, items } = await pickDirectory();
      if (!items.length) { toast('No images in that folder', 'err'); return; }
      state.folder = { dirHandle, items, index: -1, mode: 'fs', edits: {} };
      await loadIndex(0);
    } catch (e) {
      if (e && e.name === 'AbortError') return;
      console.warn(e);
      toast('Folder access blocked here — use the hosted (https) version', 'err');
    }
  } else {
    $('dirInputFallback').click();
  }
}

// ---------- save / export ----------
async function doSave() {
  if (!state.image) return;
  const btn = $('saveBtn');
  btn.disabled = true;
  btn.textContent = 'Saving…';
  try {
    await fontsReady();
    const { width: w, height: h } = state.image;
    const cap = Math.min(MAX_CANVAS, renderer.maxSize);
    let outW = w, outH = h;
    if (Math.max(w, h) > cap) {
      const s = cap / Math.max(w, h);
      outW = Math.round(w * s); outH = Math.round(h * s);
    }

    renderer.render(outW, outH, state.ovals);

    const out = document.createElement('canvas');
    out.width = outW; out.height = outH;
    const octx = out.getContext('2d');
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    octx.drawImage(renderer.canvas, 0, 0, renderer.canvas.width, renderer.canvas.height, 0, 0, outW, outH);
    drawCredit(octx, state.creditName, 0, 0, outW, outH, creditSizeFrac(), creditOpacityVal());

    const { type, quality } = outputType(state.image.name);
    const blob = await canvasToBlob(out, type, quality);
    const fname = state.image.name;

    if (state.folder.mode === 'fs' && state.folder.dirHandle) {
      await saveToEdited(state.folder.dirHandle, fname, blob);
      toast(`Saved → edited/${fname}`, 'ok');
    } else {
      downloadBlob(blob, fname);
      toast(`Downloaded ${fname}`, 'ok');
    }
  } catch (e) {
    console.error(e);
    toast('Save failed: ' + (e.message || e.name), 'err');
  } finally {
    btn.disabled = false;
    updateSaveLabel();
    paint();
  }
}

// ---------- bulk save (whole folder) ----------
const bulkRenderer = createCanvas2DRenderer();

async function renderEditedBlob(img, ovals, name) {
  const cap = Math.min(MAX_CANVAS, bulkRenderer.maxSize);
  let outW = img.width, outH = img.height;
  if (Math.max(outW, outH) > cap) { const s = cap / Math.max(outW, outH); outW = Math.round(outW * s); outH = Math.round(outH * s); }
  bulkRenderer.setImage(img.bitmap);
  bulkRenderer.render(outW, outH, ovals);
  const out = document.createElement('canvas');
  out.width = outW; out.height = outH;
  const c = out.getContext('2d');
  c.imageSmoothingEnabled = true; c.imageSmoothingQuality = 'high';
  c.drawImage(bulkRenderer.canvas, 0, 0, bulkRenderer.canvas.width, bulkRenderer.canvas.height, 0, 0, outW, outH);
  drawCredit(c, state.creditName, 0, 0, outW, outH, creditSizeFrac(), creditOpacityVal());
  const { type, quality } = outputType(name);
  return canvasToBlob(out, type, quality);
}

async function saveAll() {
  const f = state.folder;
  if (f.mode === 'none' || !f.items.length) return;
  saveCurrentToEdits();
  await fontsReady();
  const fs = f.mode === 'fs';
  const total = f.items.length;
  const btn = $('saveAllBtn');
  btn.disabled = true; $('saveBtn').disabled = true;
  const zipFiles = [];
  try {
    for (let i = 0; i < total; i++) {
      btn.textContent = `Saving ${i + 1}/${total}…`;
      const item = f.items[i];
      const file = await fileFromItem(item);
      const img = await loadImage(file, item.name);
      const ovals = (i === f.index) ? state.ovals : (f.edits[i] || []);
      const blob = await renderEditedBlob(img, ovals, item.name);
      if (fs) await saveToEdited(f.dirHandle, item.name, blob);
      else zipFiles.push({ name: item.name, data: new Uint8Array(await blob.arrayBuffer()) });
      if (img.bitmap.close) img.bitmap.close();
    }
    if (fs) toast(`Saved ${total} photos → /edited`, 'ok');
    else { downloadBlob(createZip(zipFiles), 'edited.zip'); toast(`Downloaded edited.zip (${total} photos)`, 'ok'); }
  } catch (e) {
    console.error(e); toast('Save all failed: ' + (e.message || e.name), 'err');
  } finally {
    btn.disabled = false; $('saveBtn').disabled = false;
    updateSaveLabel();
    paint();
  }
}

// ---------- toast ----------
let toastEl, toastTimer;
function toast(msg, kind) {
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.className = 'toast';
    document.body.appendChild(toastEl);
  }
  toastEl.textContent = msg;
  toastEl.className = 'toast show' + (kind ? ` toast--${kind}` : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 2600);
}

// ---------- controls ----------
function setParam(key, v) {
  if (state.selected >= 0) {
    const o = state.ovals[state.selected];
    o[key] = v;
    syncTemplate(o);
  } else {
    state.template[key] = v;
  }
}
function bindSlider(id, key) {
  const el = $(id);
  el.addEventListener('input', () => { setParam(key, Number(el.value)); updateReadouts(); schedule(); });
  el.addEventListener('change', persist);
}
bindSlider('intensity', 'intensity');
bindSlider('softness', 'softness');
bindSlider('feather', 'feather');

$('creditName').addEventListener('input', (e) => {
  state.creditName = e.target.value;
  state.template.creditName = e.target.value;
  $('creditEcho').textContent = state.creditName.trim() || '…';
  schedule();
});
$('creditName').addEventListener('change', persist);

function bindCreditSlider(id, key, roId) {
  const el = $(id);
  el.addEventListener('input', () => { state[key] = Number(el.value); $(roId).textContent = Math.round(el.value); schedule(); });
  el.addEventListener('change', persist);
}
bindCreditSlider('creditSize', 'creditSize', 'roCreditSize');
bindCreditSlider('creditOpacity', 'creditOpacity', 'roCreditOpacity');

$('loadFileBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (file) { state.folder = { dirHandle: null, items: [], index: -1, mode: 'none', edits: {} }; updateFolderUI(); applyImage(file, file.name, null); }
  e.target.value = '';
});

$('openFolderBtn').addEventListener('click', openFolder);
$('dirInputFallback').addEventListener('change', (e) => {
  const items = itemsFromFileList(e.target.files);
  if (!items.length) { toast('No images in that folder', 'err'); return; }
  state.folder = { dirHandle: null, items, index: -1, mode: 'fallback', edits: {} };
  loadIndex(0);
  e.target.value = '';
});

$('prevBtn').addEventListener('click', () => loadIndex(state.folder.index - 1));
$('nextBtn').addEventListener('click', () => loadIndex(state.folder.index + 1));
$('saveBtn').addEventListener('click', doSave);
$('saveAllBtn').addEventListener('click', saveAll);

function deleteSelected() {
  if (state.selected < 0) return;
  state.ovals.splice(state.selected, 1);
  state.selected = -1;
  syncControls();
  updateReadouts();
  schedule();
  persist();
}

// keyboard: arrows step photos, Delete removes selected oval, S saves
document.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && state.selected >= 0) { e.preventDefault(); deleteSelected(); }
  else if (e.key === 'ArrowLeft' && state.folder.items.length) { e.preventDefault(); loadIndex(state.folder.index - 1); }
  else if (e.key === 'ArrowRight' && state.folder.items.length) { e.preventDefault(); loadIndex(state.folder.index + 1); }
  else if ((e.key === 's' || e.key === 'S') && state.image) { e.preventDefault(); doSave(); }
});

// drag & drop
['dragenter', 'dragover'].forEach((ev) => stage.addEventListener(ev, (e) => {
  e.preventDefault(); stage.classList.add('dragover');
}));
['dragleave', 'drop'].forEach((ev) => stage.addEventListener(ev, (e) => {
  e.preventDefault(); if (ev !== 'dragover') stage.classList.remove('dragover');
}));
stage.addEventListener('drop', (e) => {
  const file = [...(e.dataTransfer?.files || [])].find((f) => f.type.startsWith('image/'));
  if (file) { state.folder = { dirHandle: null, items: [], index: -1, mode: 'none', edits: {} }; updateFolderUI(); applyImage(file, file.name, null); }
});

window.addEventListener('resize', layout);
if (window.ResizeObserver) new ResizeObserver(layout).observe(stage);

// ---------- capability banner ----------
(function initCapability() {
  const el = $('capability');
  if (supportsDirectoryPicker()) { el.textContent = 'Full folder access'; el.classList.add('cap-full'); }
  else { el.textContent = 'Download mode'; el.classList.add('cap-fallback'); }
})();
updateSaveLabel();

// Surface unexpected errors instead of failing silently.
window.addEventListener('error', (e) => toast('Error: ' + (e.message || 'see console (F12)'), 'err'));
window.addEventListener('unhandledrejection', (e) => toast('Error: ' + ((e.reason && e.reason.message) || e.reason || 'see console'), 'err'));

// ---------- service worker ----------
// Disabled: remove any previously-installed worker + caches so stale code can't be served.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
}
if (window.caches && caches.keys) {
  caches.keys().then((ks) => ks.forEach((k) => caches.delete(k))).catch(() => {});
}

// initial layout
layout();
