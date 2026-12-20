/* ==========================================================================
   Implant tool — the scan viewer screen.  oralsurgeryassess.com/implant/
   Developed by Aiden McCann.

   Opens over the assessment when the clinician asks to measure on a scan.
   Axial view, an arch the clinician draws, the panoramic and cross-sections
   cut along it, a canal trace, and a ruler whose reading can be put into the
   assessment's measurement boxes.

   Deliberately:
   - the scan is read from the clinician's own disk and never leaves the page:
     no request is made with it, and nothing of it is stored. Closing the scan
     drops it;
   - nothing identifying is shown. The core reads no identifying tag, and this
     screen shows no file or folder name either, since exports are often named
     after the patient;
   - every measurement is two points the clinician placed. The canal line is
     the clinician's points joined up, and is labelled an estimate between
     them.
   ========================================================================== */
import { dicomParser, Lossless } from "./viewer-deps.js";
import {
  ScanError, loadSeries, imageToMm, distanceMm, toGrey, scanFrame, axialSlice, mmToImage,
  archCurve, archInsert, archPointMm, buccalSide, panoramic, panoToMm, panoFromMm, sectionAt, canalPath,
  canalCrossing, autoWindow, zoomAbout, implantOnImage, implantOnPano, implantOnAxial, implantTilt, implantGap, archParam, archOffsetMm, greyPresets,
  angleAt, axisAngle, crownAngle
} from "./viewer-core.js";
import { LIBRARY, libraryItem, coAxisCorrections } from "./implant-library.js";
import { isZip, listZip, readEntry, ZipError } from "./zip-reader.js";

var ARCH_STEP = 0.2, SECTION_W = 30, VIEW_H = 40, SECTION_STEP = 0.1;
// Cross-section magnifications. The image keeps its pixel count, so each step
// in makes the pixels finer in the patient as well as bigger on screen.
var ZOOMS = [1, 1.5, 2, 3, 4];
// Files no CBCT export uses for its slices; skipped unread, so a folder that
// carries the vendor's own viewer program does not have to be held in memory.
var NOT_SLICES = /\.(exe|dll|ini|txt|html?|js|css|jpe?g|png|gif|bmp|pdf|xml|json|zip|msi|inf|ico|cab|db|lnk|bat|cmd|sys|dat|log)$/i;

var host = null, root = null, S = null, views = {};

function fresh() {
  return {
    vol: null, frame: null, win: null, auto: null, h: 0, archPts: [], archOrder: [], arch: null, side: 1, sideSure: true,
    s: 0, offset: 0, slab: 10, mode: "arch", canal: [], path: [], ruler: null, filled: {}, busy: false,
    zoom: 1, across: 0, up: 0, archVersion: 0,
    // the ruler measures a distance (two points) or an angle (three)
    rulerKind: "distance",
    // marking the crown axis of the active implant: the first point, until the second
    crownMark: false, crownDraft: null,
    // implants[0] is the one the form assesses; its size lives in the form
    implants: [{ platform: null }], active: 0
  };
}

/* ---------- public ---------- */
export function openViewer(h) {
  host = h;
  if (!root) build();
  if (!S) S = fresh();
  root.hidden = false;
  document.documentElement.classList.add("sc-lock");
  refreshFields();
  updateSite();
  if (S.vol) { layoutAll(); drawAll(); }
  var first = root.querySelector(S.vol ? '[data-sc-mode="' + S.mode + '"]' : '[data-sc="pick-folder"]');
  if (first) first.focus();
}

/* Drop the scan: the volume, every image cut from it, and the canvases. */
export function closeScan() {
  S = fresh();
  if (!root) return;
  Object.keys(views).forEach(function (k) {
    var v = views[k]; v.img = null; v.off = null;
    v.canvas.width = 0; v.canvas.height = 0;
  });
  root.querySelectorAll('input[type="file"]').forEach(function (i) { i.value = ""; });
  q(".sc-open").hidden = false; q(".sc-main").hidden = true;
  status(""); q(".sc-warn").innerHTML = ""; q(".sc-dims").textContent = "";
  resetKinds();
  hide();
}
// The ruler back to distances, as a fresh state has it.
function resetKinds() {
  root.querySelectorAll("[data-sc-rk]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.scRk === "distance" ? "true" : "false"); });
}

/* Hide the viewer without dropping the scan (the browser's Back does this). */
export function hideViewer() { if (root && !root.hidden) { root.hidden = true; document.documentElement.classList.remove("sc-lock"); } }
export function hasScan() { return !!(S && S.vol); }

// For the browser test only: the state, which holds nothing identifying.
if (typeof window !== "undefined") window.__implantScan = { state: function () { return S; }, views: function () { return views; } };

/* ---------- building the screen ---------- */
function q(sel) { return root.querySelector(sel); }
function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
var VIEW_NAMES = { axial: "axial view", section: "cross-section", pano: "panoramic" };
function shotButton(k, text) {
  return '<button type="button" class="sc-btn" data-sc="shot" data-shot="' + k + '" aria-label="Add the ' + VIEW_NAMES[k] + ' to the plan">' + text + '</button>';
}
function vsub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
function vdot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
function vcross(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }

function build() {
  var style = document.createElement("style");
  style.textContent = CSS;
  document.head.appendChild(style);
  root = document.createElement("div");
  root.id = "scan"; root.className = "noprint"; root.hidden = true;
  root.setAttribute("role", "dialog"); root.setAttribute("aria-modal", "true"); root.setAttribute("aria-labelledby", "sc-title");
  root.innerHTML =
    '<div class="sc-bar">' +
      '<h2 id="sc-title">Measure on the scan <span class="sc-site"></span></h2>' +
      '<span class="sc-private">Read on this computer. Nothing is uploaded or kept.</span>' +
      '<span class="sc-dims"></span><span class="sc-gap"></span>' +
      '<button type="button" class="sc-btn" data-sc="keys" aria-expanded="false" aria-controls="sc-keys" title="Keys and mouse (?)">Keys</button>' +
      '<button type="button" class="sc-btn" data-sc="back">Back to the form</button>' +
      '<button type="button" class="sc-btn" data-sc="close">Close the scan</button>' +
    '</div>' +
    '<div class="sc-keys" id="sc-keys" role="dialog" aria-labelledby="sc-keys-h" hidden>' +
      '<div class="sc-keyshead"><h3 id="sc-keys-h">Keys and mouse</h3><button type="button" class="sc-mini" data-sc="keys-close">Close</button></div>' +
      '<dl>' +
        '<dt>Click</dt><dd>Place a point for the step you are on</dd>' +
        '<dt>Drag a point</dt><dd>Move it; a hand shows over anything that can be dragged</dd>' +
        '<dt>Wheel, over the axial view</dt><dd>Move the slice up or down</dd>' +
        '<dt>Wheel, over the panoramic</dt><dd>Move the cross-section along the arch</dd>' +
        '<dt>Wheel, over the cross-section</dt><dd>Zoom, about the pointer</dd>' +
        '<dt><kbd>&larr;</kbd> <kbd>&rarr;</kbd></dt><dd>Move the cross-section 0.5 mm along the arch</dd>' +
        '<dt><kbd>&uarr;</kbd> <kbd>&darr;</kbd></dt><dd>Move the axial slice</dd>' +
        '<dt><kbd>+</kbd> <kbd>&minus;</kbd></dt><dd>Zoom the cross-section in or out</dd>' +
        '<dt><kbd>Esc</kbd></dt><dd>Back to the form (the scan stays open)</dd>' +
        '<dt><kbd>?</kbd></dt><dd>Show or hide this list</dd>' +
      '</dl></div>' +
    '<div class="sc-open">' +
      '<p>Choose the CBCT export: the folder of DICOM files, a zip of it, or a single DICOM file. Or drop the folder or zip here. ' +
      'It is read here, in this page, and is not uploaded anywhere. Uncompressed and lossless JPEG exports are read, ' +
      'including the single file the Carestream CS 8100 3D writes.</p>' +
      '<div class="sc-row">' +
        '<button type="button" class="sc-btn primary" data-sc="pick-folder">Choose a folder</button>' +
        '<button type="button" class="sc-btn" data-sc="pick-files">Choose a file or zip</button>' +
        '<input type="file" class="sc-folder" webkitdirectory multiple hidden>' +
        '<input type="file" class="sc-files" multiple hidden>' +
      '</div>' +
      '<p class="sc-status" role="status" aria-live="polite"></p>' +
    '</div>' +
    '<div class="sc-main" hidden>' +
      '<div class="sc-tools">' +
        '<div class="sc-seg" role="group" aria-label="What a click does">' +
          step("arch", 1, "Draw the arch", true) + step("canal", 2, "Trace the canal") +
          step("ruler", 3, "Ruler") + step("implant", 4, "Place implants") +
        '</div>' +
        '<button type="button" class="sc-btn" data-sc="undo">Undo last point</button>' +
        '<button type="button" class="sc-btn" data-sc="clear">Clear</button>' +
        '<span class="sc-gap"></span>' +
        '<span class="sc-greys" role="group" aria-label="Grey">' +
        '<label class="sc-slide">Brightness <input type="range" class="sc-bright" min="0" max="1000" value="500"></label>' +
        '<label class="sc-slide">Contrast <input type="range" class="sc-contrast" min="0" max="1000" value="500"></label>' +
        '<span class="sc-seg" role="group" aria-label="Grey presets">' +
          '<button type="button" class="sc-btn" data-sc="grey-bone" title="Soft tissue dark; bone spread over the greys">Bone</button>' +
          '<button type="button" class="sc-btn" data-sc="grey-soft" title="Mucosa against air and bone">Soft tissue</button>' +
          '<button type="button" class="sc-btn" data-sc="grey-reset">Reset grey</button>' +
        '</span></span>' +
        '<span class="sc-seg sc-shots" role="group" aria-label="Add a view to the plan, as it is drawn now"><span class="sc-mini-l">Add to plan</span>' +
          shotButton("axial", "Axial") + shotButton("section", "Cross-section") + shotButton("pano", "Panoramic") + '</span>' +
      '</div>' +
      '<p class="sc-hint" role="status" aria-live="polite"></p>' +
      '<div class="sc-grid">' +
        '<figure class="sc-view" data-view="axial"><figcaption>Axial <span class="sc-cap-axial"></span></figcaption>' +
          '<div class="sc-box"><canvas aria-label="Axial view"></canvas></div>' +
          '<label class="sc-under">Slice <input type="range" class="sc-slice" min="0" max="1" step="any"></label></figure>' +
        '<figure class="sc-view" data-view="section"><figcaption>Cross-section <span class="sc-cap-section"></span> ' +
          '<button type="button" class="sc-mini" data-sc="swap">Swap buccal and lingual</button></figcaption>' +
          '<p class="sc-side" hidden></p>' +
          '<div class="sc-box"><canvas aria-label="Cross-section"></canvas></div>' +
          '<div class="sc-under"><button type="button" class="sc-mini" data-sc="prev" aria-label="Move the section 1 mm towards the patient\'s right">&#9664;</button>' +
          '<input type="range" class="sc-pos" min="0" max="1" step="0.1" aria-label="Position of the cross-section along the arch">' +
          '<button type="button" class="sc-mini" data-sc="next" aria-label="Move the section 1 mm towards the patient\'s left">&#9654;</button>' +
          '<span class="sc-zoom" role="group" aria-label="Zoom the cross-section">' +
          '<button type="button" class="sc-mini" data-sc="zoom-out" aria-label="Zoom out">&minus;</button>' +
          '<span class="sc-zoomval" aria-live="polite">1×</span>' +
          '<button type="button" class="sc-mini" data-sc="zoom-in" aria-label="Zoom in">+</button>' +
          '<button type="button" class="sc-mini" data-sc="zoom-reset">Fit</button></span></div></figure>' +
        '<aside class="sc-measure" aria-label="Ruler">' +
          '<h3>Ruler</h3><div class="sc-seg sc-rk" role="group" aria-label="What the ruler measures">' +
            '<button type="button" class="sc-mini" data-sc-rk="distance" aria-pressed="true">Distance</button>' +
            '<button type="button" class="sc-mini" data-sc-rk="angle" aria-pressed="false">Angle</button></div>' +
          '<p class="sc-reading" aria-live="polite">No measurement yet.</p>' +
          '<p class="sc-note sc-rknote">The straight line between the two points, in the patient. Zoom does not change it.</p>' +
          '<h3>Use the reading as</h3><div class="sc-use"></div><p class="sc-done" role="status" aria-live="polite"></p>' +
          '<h3>In the assessment</h3><dl class="sc-form"></dl>' +
          '<h3>Planned implants</h3>' +
          '<div class="sc-implist" role="group" aria-label="Choose the implant to edit"></div>' +
          '<div class="sc-lib"><label>Library <select class="sc-libline" aria-label="Implant line"><option value="">Southern Implants…</option>' +
            LIBRARY.lines.map(function (l) { return '<option value="' + l.id + '">' + esc(l.name) + '</option>'; }).join("") + '</select></label>' +
            '<select class="sc-libmodel" aria-label="Model" disabled><option value="">Model</option></select>' +
            '<select class="sc-liblen" aria-label="Length" disabled><option value="">Length</option></select></div>' +
          '<div class="sc-imp"><label>Diameter <input class="sc-dia" inputmode="decimal" autocomplete="off" aria-describedby="sc-imp-note"> mm</label>' +
          '<label>Length <input class="sc-len" inputmode="decimal" autocomplete="off" aria-describedby="sc-imp-note"> mm</label></div>' +
          '<p class="sc-impname"></p><p class="sc-impread" aria-live="polite"></p><ul class="sc-gaps" aria-live="polite"></ul>' +
          '<div class="sc-row2"><button type="button" class="sc-mini" data-sc="crown" aria-pressed="false">Mark the crown axis</button>' +
          '<button type="button" class="sc-mini" data-sc="crown-clear">Clear it</button></div>' +
          '<p class="sc-crown" aria-live="polite"></p>' +
          '<div class="sc-row2"><button type="button" class="sc-mini" data-sc="imp-add">Add another implant</button>' +
          '<button type="button" class="sc-mini" data-sc="imp-remove">Remove this one</button></div>' +
          '<p class="sc-note" id="sc-imp-note">Implant 1 is the one the form assesses: its size is the form\'s implant boxes. A library implant is drawn at its widest diameter and overall length, so it can only look bigger than it is. Dashed lines show the clearances the tool checks; the drawing measures nothing, so check them with the ruler.</p>' +
          '<p class="sc-note">You can still type or correct any box on the form.</p>' +
        '</aside>' +
        '<figure class="sc-view sc-wide" data-view="pano"><figcaption>Panoramic, along the arch you drew <span class="sc-cap-pano"></span> ' +
          '<label class="sc-mini-l">Thickness <select class="sc-slab"><option value="0">Thin</option><option value="5">5 mm</option>' +
          '<option value="10" selected>10 mm</option><option value="20">20 mm</option></select></label> ' +
          '<button type="button" class="sc-mini" data-sc="up">Move views up 5 mm</button> ' +
          '<button type="button" class="sc-mini" data-sc="down">Move views down 5 mm</button></figcaption>' +
          '<div class="sc-box"><canvas aria-label="Panoramic view"></canvas></div></figure>' +
      '</div>' +
      '<ul class="sc-warn"></ul>' +
    '</div>';
  document.body.appendChild(root);

  ["axial", "section", "pano"].forEach(function (k) {
    var fig = q('[data-view="' + k + '"]'), canvas = fig.querySelector("canvas");
    views[k] = { name: k, fig: fig, box: fig.querySelector(".sc-box"), canvas: canvas, img: null, off: null, scale: 1, cssW: 0, cssH: 0 };
    canvas.addEventListener("click", function (e) { if (dragJustEnded) { dragJustEnded = false; return; } onCanvasClick(k, e); });
    canvas.addEventListener("pointerdown", function (e) { onPointerDown(k, e); });
    canvas.addEventListener("pointermove", function (e) { onPointerMove(k, e); });
    canvas.addEventListener("pointerup", function (e) { onPointerUp(k, e); });
    canvas.addEventListener("pointercancel", function (e) { onPointerUp(k, e, true); });
    if (k === "section") canvas.addEventListener("wheel", onSectionWheel, { passive: false });
    else canvas.addEventListener("wheel", function (e) { onScrollWheel(k, e); }, { passive: false });
  });
  root.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("keydown", onKey);
  root.addEventListener("dragover", onDragOver);
  root.addEventListener("dragleave", function (e) { if (e.target === root || !root.contains(e.relatedTarget)) root.classList.remove("sc-dropping"); });
  root.addEventListener("drop", onDrop);
  window.addEventListener("resize", function () { if (S && S.vol && !root.hidden) { layoutAll(); drawAll(); } });
}

function hide() {
  if (!root) return;
  var was = !root.hidden;
  root.hidden = true;
  document.documentElement.classList.remove("sc-lock");
  if (was && host && host.onClose) host.onClose();
}

function status(t, bad) { var el = q(".sc-status"); el.textContent = t; el.classList.toggle("bad", !!bad); }

function updateSite() {
  var site = host && host.site ? host.site() : "";
  q(".sc-site").textContent = site ? "· site " + site : "";
}

// A numbered step in the order the work usually goes; it shows a tick once done.
function step(mode, n, label, on) {
  return '<button type="button" class="sc-btn sc-step" data-sc-mode="' + mode + '" aria-pressed="' + (on ? "true" : "false") + '">' +
    '<span class="sc-num" aria-hidden="true">' + n + '</span>' + label + '<span class="sc-sr sc-donetext"></span></button>';
}
function stepsDone() {
  return {
    arch: !!S.arch,
    canal: S.canal.length >= 2,
    ruler: Object.keys(S.filled || {}).length > 0,
    implant: S.implants.some(function (x) { return !!x.platform; })
  };
}
function showSteps() {
  if (!root || !S) return;
  var d = stepsDone();
  root.querySelectorAll(".sc-step").forEach(function (b) {
    var done = !!d[b.dataset.scMode];
    b.classList.toggle("done", done);
    b.querySelector(".sc-num").textContent = done ? "\u2713" : String(["arch", "canal", "ruler", "implant"].indexOf(b.dataset.scMode) + 1);
    b.querySelector(".sc-donetext").textContent = done ? " (done)" : "";
  });
}

/* ---------- loading ---------- */
// Hidden files, and the copies of resource forks macOS adds to a zip.
var JUNK = /(^|\/)(__MACOSX\/|\.[^\/]*$)/;

// What was chosen or dropped, as slices to read: files, and the entries of any zip.
async function sources(list) {
  var out = [];
  for (var k = 0; k < list.length; k++) {
    var f = list[k], path = f.webkitRelativePath || f.name || "";
    if (await isZip(f)) {
      status("Opening the zip…"); await pause();
      (await listZip(f)).forEach(function (e) {
        if (/\/$/.test(e.name) || JUNK.test(e.name) || NOT_SLICES.test(e.name) || !e.size) return;
        out.push({ size: e.size, read: function () { return readEntry(f, e); }, zipped: true });
      });
    } else if (!NOT_SLICES.test(path) && !JUNK.test(path)) {
      out.push({ size: f.size, read: (function (f) { return async function () { return new Uint8Array(await f.arrayBuffer()); }; })(f) });
    }
  }
  return out;
}

async function readFiles(list) {
  if (S.busy) return;
  S.busy = true;
  try {
    var files = await sources(list);
    if (!files.length) { status("No files that could be DICOM slices were chosen.", true); return; }
    var bufs = [], verb = files.some(function (f) { return f.zipped; }) ? "Unzipping " : "Reading ";
    for (var i = 0; i < files.length; i++) {
      if (i % 20 === 0) { status(verb + (i + 1) + " of " + files.length + " files…"); await pause(); }
      bufs.push(await files[i].read());
    }
    status("Building the volume…"); await pause();
    var vol = loadSeries(bufs, dicomParser, Lossless);
    bufs = null;
    var frame = scanFrame(vol);
    var keep = S.filled;
    S = fresh(); S.filled = keep;
    S.vol = vol; S.frame = frame; S.auto = autoWindow(vol); S.win = { level: S.auto.level, width: S.auto.width };
    S.h = (frame.hMin + frame.hMax) / 2;
    status("");
    q(".sc-open").hidden = true; q(".sc-main").hidden = false;
    q(".sc-dims").textContent = vol.nx + " × " + vol.ny + " × " + vol.nz + " voxels, " +
      vol.spacing.map(function (x) { return +x.toFixed(3); }).join(" × ") + " mm";
    q(".sc-warn").innerHTML = vol.warnings.map(function (w) { return "<li>" + esc(w) + "</li>"; }).join("");
    var sl = q(".sc-slice");
    sl.min = frame.hMin; sl.max = frame.hMax; sl.step = frame.hStep; sl.value = S.h;
    q(".sc-bright").value = 500; q(".sc-contrast").value = 500;
    resetKinds();
    setMode("arch");
    cutAxial(); cutPlanning();
    layoutAll(); drawAll(); showReading(); showImplant();
    var b = q('[data-sc-mode="arch"]'); if (b) b.focus();
  } catch (e) {
    status(e instanceof ScanError || e instanceof ZipError ? e.message : "The scan could not be read. If it is a CBCT export, try exporting it again as uncompressed DICOM.", true);
  } finally {
    S.busy = false;
  }
}

/* Dropping a folder, a zip or files onto the viewer. A drop anywhere on it is
   kept from the browser, which would otherwise open the file in place of the
   page and lose the assessment. It loads only on the opening screen. */
function hasFiles(e) { return !!e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], "Files") >= 0; }
function onDragOver(e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  var can = !S.vol && !S.busy;
  e.dataTransfer.dropEffect = can ? "copy" : "none";
  root.classList.toggle("sc-dropping", can);
}
function onDrop(e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  root.classList.remove("sc-dropping");
  if (S.vol || S.busy) return;
  filesFromDrop(e.dataTransfer).then(readFiles, function () { status("The dropped folder could not be read. Try Choose a folder instead.", true); });
}

/* The files in a drop, walking into any folders. The entries must be taken
   while the drop event is still running, so this is called straight from it. */
export function filesFromDrop(dt) {
  var items = dt.items ? Array.prototype.slice.call(dt.items) : [];
  var entries = items.map(function (it) { return it.kind === "file" && it.webkitGetAsEntry ? it.webkitGetAsEntry() : null; });
  if (!entries.length || entries.some(function (x) { return !x; })) return Promise.resolve(Array.prototype.slice.call(dt.files || []));
  var out = [];
  function walk(entry) {
    if (entry.isFile) return new Promise(function (res, rej) { entry.file(function (f) { out.push(f); res(); }, rej); });
    if (!entry.isDirectory) return Promise.resolve();
    var reader = entry.createReader(), all = [];
    // readEntries gives a folder's contents in batches, until an empty one.
    return new Promise(function (res, rej) {
      (function more() {
        reader.readEntries(function (batch) {
          if (!batch.length) Promise.all(all.map(walk)).then(res, rej);
          else { all.push.apply(all, batch); more(); }
        }, rej);
      })();
    });
  }
  return Promise.all(entries.map(walk)).then(function () { return out; });
}
function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }

/* ---------- cutting images ---------- */
function centreH() { return (S.arch ? S.arch.h0 : S.h) + S.offset; }

function cutAxial() {
  setImage("axial", axialSlice(S.vol, S.frame, S.h, 600));
  q(".sc-cap-axial").textContent = "· height " + S.h.toFixed(1) + " mm";
}

function cutPlanning() {
  if (S.archPts.length < 2) {
    S.arch = null; setImage("pano", null); setImage("section", null);
    q(".sc-cap-pano").textContent = ""; q(".sc-cap-section").textContent = ""; q(".sc-side").hidden = true;
    q(".sc-pos").disabled = true;
    return;
  }
  S.archVersion++;
  try { S.arch = archCurve(S.frame, S.archPts, ARCH_STEP); }
  catch (e) { S.arch = null; hint(e instanceof ScanError ? e.message : "The arch could not be drawn."); return; }
  var bs = buccalSide(S.arch);
  S.side = S.swapped ? -bs.sign : bs.sign; S.sideSure = bs.sure;
  S.s = Math.max(0, Math.min(S.arch.length, S.s || S.arch.length / 2));
  var pos = q(".sc-pos");
  pos.disabled = false; pos.max = S.arch.length; pos.value = S.s;
  S.path = S.canal.length >= 2 ? canalPath(S.arch, S.canal) : S.canal.slice();
  setImage("pano", panoramic(S.vol, S.arch, centreH(), VIEW_H, S.slab));
  q(".sc-cap-pano").textContent = "· patient's right on the left";
  cutSection();
}

function cutSection() {
  if (!S.arch) return;
  var img = sectionAt(S.vol, S.arch, S.s, centreH() + S.up, SECTION_W / S.zoom, VIEW_H / S.zoom, SECTION_STEP / S.zoom, S.side, S.across);
  img.plane = S.archVersion + "|" + img.s + "|" + img.side;
  setImage("section", img);
  q(".sc-cap-section").textContent = "· " + S.s.toFixed(1) + " mm along the arch";
  q(".sc-zoomval").textContent = (+S.zoom.toFixed(2)) + "×";
  var side = q(".sc-side");
  side.hidden = S.sideSure;
  side.textContent = "Check the sides: the arch you drew is nearly straight, so buccal (B) is a guess. Swap them if it is wrong.";
}

function setImage(k, img) {
  var v = views[k];
  v.img = img;
  if (S.ruler && S.ruler.view === k) {
    // Zooming or panning a section leaves its plane where it was, so a
    // measurement on it stands, redrawn for the new window. Anything else, a
    // new slice or a section somewhere else, ends it.
    if (k === "section" && img && S.ruler.plane && S.ruler.plane === img.plane) {
      S.ruler.px = S.ruler.pts.map(function (p) { var m = mmToImage(img, p); return [m.i, m.j]; });
    } else { S.ruler = null; showReading(); }
  }
  if (!img) { v.off = null; v.canvas.width = 0; v.canvas.height = 0; return; }
  greyInto(v);
}

function greyInto(v) {
  if (!v.img) return;
  var off = v.off && v.off.width === v.img.w && v.off.height === v.img.h ? v.off : document.createElement("canvas");
  off.width = v.img.w; off.height = v.img.h;
  var c = off.getContext("2d"), id = c.createImageData(v.img.w, v.img.h);
  id.data.set(toGrey(v.img, S.win.level, S.win.width));
  c.putImageData(id, 0, 0);
  v.off = off;
}

/* ---------- layout and drawing ---------- */
function layoutAll() {
  // Sized to the room left below the toolbar, so that all three views are in
  // sight at once on a laptop screen. 150 px is the captions, the sliders,
  // the padding and the gap between the rows.
  var vh = window.innerHeight || 800, grid = q(".sc-grid");
  var room = Math.max(360, vh - (grid.getBoundingClientRect().top - root.getBoundingClientRect().top) - 150);
  fit(views.axial, views.axial.box.clientWidth, Math.max(200, room * 0.64));
  fit(views.section, views.section.box.clientWidth, Math.max(200, room * 0.64));
  fit(views.pano, views.pano.box.clientWidth, Math.max(120, room * 0.36));
  // The panel spans both rows; held to their height (and scrolling inside
  // itself if it must), so a long panel never pushes the panoramic down.
  var panel = q(".sc-measure"), wide = window.matchMedia && window.matchMedia("(min-width: 1101px)").matches;
  panel.style.maxHeight = wide ? Math.max(300, Math.max(views.axial.fig.offsetHeight, views.section.fig.offsetHeight) + 14 + views.pano.fig.offsetHeight) + "px" : "";
}
function fit(v, bw, bh) {
  if (!v.img) return;
  var dpr = window.devicePixelRatio || 1;
  v.scale = Math.max(0.05, Math.min(bw / v.img.w, bh / v.img.h));
  v.cssW = v.img.w * v.scale; v.cssH = v.img.h * v.scale;
  v.canvas.style.width = v.cssW + "px"; v.canvas.style.height = v.cssH + "px";
  v.canvas.width = Math.max(1, Math.round(v.cssW * dpr)); v.canvas.height = Math.max(1, Math.round(v.cssH * dpr));
}
// image pixel (fractional, centre at integer) <-> css px on the canvas
function toCss(v, i, j) { return [(i + 0.5) * v.scale, (j + 0.5) * v.scale]; }

function drawAll() { ["axial", "section", "pano"].forEach(draw); showSteps(); }

function draw(k) {
  var v = views[k];
  if (!v.img || !v.off) return;
  var ctx = v.canvas.getContext("2d"), dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  ctx.clearRect(0, 0, v.cssW, v.cssH);
  ctx.drawImage(v.off, 0, 0, v.cssW, v.cssH);
  ctx.lineWidth = 1.5; ctx.font = "600 13px 'IBM Plex Sans', system-ui, sans-serif"; ctx.textBaseline = "top";

  if (k === "axial") drawAxialOverlay(v, ctx);
  if (k === "pano") drawPanoOverlay(v, ctx);
  if (k === "section") drawSectionOverlay(v, ctx);
  drawImplant(k, v, ctx);
  if (k === "section") drawCrown(v, ctx);
  drawScaleBar(v, ctx);
  if (S.ruler && S.ruler.view === k) drawRuler(v, ctx);
}

var C_ARCH = "#4FC3F7", C_CUT = "#FFB300", C_CANAL = "#FFEB3B", C_RULER = "#76FF03";

function polyline(ctx, pts) {
  ctx.beginPath();
  pts.forEach(function (p, n) { if (n) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); });
  ctx.stroke();
}
function dot(ctx, p, r, fill) { ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 2 * Math.PI); ctx.fillStyle = fill; ctx.fill(); }
function label(ctx, text, x, y, colour) {
  ctx.fillStyle = "rgba(0,0,0,0.6)"; var w = ctx.measureText(text).width;
  ctx.fillRect(x - 3, y - 2, w + 6, 18); ctx.fillStyle = colour; ctx.fillText(text, x, y);
}

function drawAxialOverlay(v, ctx) {
  var img = v.img, at = function (p) { var m = mmToImage(img, p); return toCss(v, m.i, m.j); };
  if (S.arch) {
    var line = [];
    for (var s = 0; s <= S.arch.length; s += 0.5) line.push(at(archPointMm(S.arch, s, S.h)));
    line.push(at(archPointMm(S.arch, S.arch.length, S.h)));
    ctx.strokeStyle = C_ARCH; polyline(ctx, line);
    var sec = views.section.img;
    if (sec) {
      var c = archPointMm(S.arch, S.s, S.h), half = SECTION_W / 2;
      var bEnd = [c[0] - sec.u[0] * half, c[1] - sec.u[1] * half, c[2] - sec.u[2] * half];
      var lEnd = [c[0] + sec.u[0] * half, c[1] + sec.u[1] * half, c[2] + sec.u[2] * half];
      ctx.strokeStyle = C_CUT; ctx.lineWidth = 2; polyline(ctx, [at(bEnd), at(lEnd)]); ctx.lineWidth = 1.5;
      var be = at(bEnd);
      label(ctx, "B", Math.max(4, Math.min(v.cssW - 16, be[0] - 6)), Math.max(24, Math.min(v.cssH - 20, be[1] - 8)), C_CUT);
    }
  }
  S.archPts.forEach(function (p) { dot(ctx, at(p), 4, C_ARCH); });
  if (S.path.length) {
    ctx.strokeStyle = C_CANAL; ctx.setLineDash([5, 4]); polyline(ctx, S.path.map(at)); ctx.setLineDash([]);
    S.canal.forEach(function (p) { dot(ctx, at(p), 3, C_CANAL); });
  }
  label(ctx, "R", 6, v.cssH / 2 - 8, "#fff"); label(ctx, "L", v.cssW - 16, v.cssH / 2 - 8, "#fff");
  label(ctx, "Anterior at top", 6, 4, "#fff");
}

function drawPanoOverlay(v, ctx) {
  var img = v.img, at = function (p) { var m = panoFromMm(img, p); return toCss(v, m.i, m.j); };
  if (views.section.img) {
    var x = (S.s / img.step + 0.5) * v.scale;
    ctx.strokeStyle = C_CUT; ctx.lineWidth = 2; polyline(ctx, [[x, 0], [x, v.cssH]]); ctx.lineWidth = 1.5;
  }
  if (S.path.length) {
    ctx.strokeStyle = C_CANAL; ctx.setLineDash([5, 4]); polyline(ctx, S.path.map(at)); ctx.setLineDash([]);
    S.canal.forEach(function (p) { dot(ctx, at(p), 3, C_CANAL); });
  }
  label(ctx, "R", 6, 4, "#fff"); label(ctx, "L", v.cssW - 16, 4, "#fff");
}

function drawSectionOverlay(v, ctx) {
  var img = v.img;
  label(ctx, "B", 6, 4, C_CUT); label(ctx, "L", v.cssW - 16, 4, C_CUT);
  if (S.path.length >= 2) {
    var x = canalCrossing(S.path, img);
    if (x) {
      var p = toCss(v, x.i, x.j), r = 1.2 / img.step * v.scale;
      ctx.strokeStyle = C_CANAL; ctx.setLineDash([4, 3]);
      ctx.beginPath(); ctx.arc(p[0], p[1], r, 0, 2 * Math.PI); ctx.stroke(); ctx.setLineDash([]);
      label(ctx, "traced canal (estimate)", Math.min(p[0] + r + 4, v.cssW - 150), p[1] - 8, C_CANAL);
    }
  }
  // canal points placed on this very section
  S.canal.forEach(function (p) {
    var m = mmToImage(img, p);
    if (Math.abs(m.off) < SECTION_STEP) dot(ctx, toCss(v, m.i, m.j), 3, C_CANAL);
  });
}

// The active implant's crown axis on the section it was marked on, and the
// line a straight implant's screw channel would follow, up from its platform.
function drawCrown(v, ctx) {
  var it = S.implants[S.active], img = v.img;
  var on = function (p) { var m = mmToImage(img, p); return Math.abs(m.off) < 0.5 ? toCss(v, m.i, m.j) : null; };
  if (S.crownDraft && S.crownDraft.plane === img.plane) { var d0 = on(S.crownDraft.pts[0]); if (d0) dot(ctx, d0, 4, C_CROWN); }
  var c = it && it.crown;
  if (!c) return;
  var a = on(c.pts[0]), b = on(c.pts[1]);
  if (!a || !b) return;
  var dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, ext = Math.max(v.cssW, v.cssH);
  ctx.strokeStyle = C_CROWN; ctx.lineWidth = 2; ctx.setLineDash([8, 5]);
  polyline(ctx, [[a[0] - dx / l * ext, a[1] - dy / l * ext], [b[0] + dx / l * ext, b[1] + dy / l * ext]]);
  ctx.setLineDash([]); ctx.lineWidth = 1.5;
  dot(ctx, a, 4, C_CROWN); dot(ctx, b, 4, C_CROWN);
  var top = a[1] < b[1] ? a : b;
  label(ctx, "crown axis", Math.min(v.cssW - 84, Math.max(4, top[0] + 8)), Math.max(24, top[1] - 22), C_CROWN);
  var imp = implantAt(S.active);
  if (!imp) return;
  var pm = mmToImage(img, imp.platform);
  if (Math.abs(pm.off) >= CROWN_NEAR) return;
  var up = [imp.platform[0] - imp.axis[0] * 15, imp.platform[1] - imp.axis[1] * 15, imp.platform[2] - imp.axis[2] * 15], tm = mmToImage(img, up);
  ctx.strokeStyle = C_IMP; ctx.lineWidth = 2; ctx.setLineDash([3, 4]);
  polyline(ctx, [toCss(v, pm.i, pm.j), toCss(v, tm.i, tm.j)]);
  ctx.setLineDash([]); ctx.lineWidth = 1.5;
}

function drawScaleBar(v, ctx) {
  // the longest of 10, 5, 2 or 1 mm that fits in 40% of the view's width
  var mm = [10, 5, 2, 1].filter(function (m) { return m / v.img.step * v.scale <= v.cssW * 0.4; })[0];
  if (!mm) return;
  var len = mm / v.img.step * v.scale, x = 10, y = v.cssH - 14;
  ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
  polyline(ctx, [[x, y - 4], [x, y], [x + len, y], [x + len, y - 4]]);
  ctx.lineWidth = 1.5; label(ctx, mm + " mm", x + len + 6, y - 9, "#fff");
}

function drawRuler(v, ctx) {
  var r = S.ruler, pts = r.px.map(function (m) { return toCss(v, m[0], m[1]); });
  ctx.strokeStyle = C_RULER; ctx.lineWidth = 2;
  if (pts.length >= 2) polyline(ctx, pts);
  pts.forEach(function (p) {
    ctx.beginPath(); ctx.moveTo(p[0] - 6, p[1]); ctx.lineTo(p[0] + 6, p[1]); ctx.moveTo(p[0], p[1] - 6); ctx.lineTo(p[0], p[1] + 6); ctx.stroke();
  });
  ctx.lineWidth = 1.5;
  if (r.kind === "angle") { if (pts.length === 3 && r.deg !== null) label(ctx, Math.round(r.deg) + "\u00b0", pts[1][0] + 10, pts[1][1] - 22, C_RULER); }
  else if (pts.length === 2) label(ctx, fmt(r.dist) + " mm", (pts[0][0] + pts[1][0]) / 2 + 8, (pts[0][1] + pts[1][1]) / 2 - 8, C_RULER);
}

/* ---------- interaction ---------- */
function setMode(m) {
  S.mode = m;
  root.querySelectorAll("[data-sc-mode]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.scMode === m ? "true" : "false"); });
  root.querySelectorAll(".sc-view canvas").forEach(function (c) { c.style.cursor = "crosshair"; });
  hint();
}

function hint(text) {
  var t = text;
  if (!t) {
    if (S.mode === "arch") t = S.archPts.length < 2
      ? "Move the slice to the middle of the ridge (scroll over the axial view, or the slider), then click along the middle of the ridge on the axial view, a point every tooth or so, end to end. The panoramic and cross-sections follow the curve you draw."
      : "Click the panoramic to choose where the cross-section is cut, or scroll over it, or use the slider under the section. Clicks on the axial view add to the arch; drag a point to move it.";
    else if (S.mode === "ruler" && S.rulerKind === "angle") t = "Click three points on the cross-section or the axial view: the end of one arm, the corner, then the end of the other arm. A fourth click starts a new angle; drag any point to adjust it.";
    else if (S.mode === "ruler") t = "Click two points on any view. A third click starts a new measurement; drag either end to adjust it. To place points more finely, zoom the cross-section with the mouse wheel, or + and −; a measurement on it survives the zoom.";
    else if (S.mode === "implant" && S.crownMark) t = "Crown axis for implant " + (S.active + 1) + ": click two points along the long axis of the crown on the cross-section, from the incisal edge or cusp tip towards the root. " +
      "Mark it on the section through the implant. The viewer then gives the angle between the implant and the crown, and the Co-Axis angles that would correct it.";
    else if (S.mode === "implant") t = !dimsOf(S.active)
      ? "Give implant " + (S.active + 1) + " a size in the panel first: from the library, or a diameter and length."
      : "Implant " + (S.active + 1) + ": click the cross-section where the middle of the platform goes; it is drawn upright. Click again below it to angle it along that line. A click on the panoramic places it there, upright, and brings up that section. Drag the white grips to move it or change its angle; on the panoramic, drag it along the arch.";
    else t = "Click the middle of the canal on the cross-section. Do it on sections along its course, closest at the implant site; drag a point to adjust it. The line between your points is an estimate: measure to the canal you can see, not to the line.";
  }
  q(".sc-hint").textContent = t;
}

/* ---------- dragging ----------
   In each mode, what that mode placed can be dragged: arch points on the axial
   view, the ends of a measurement, canal points on the section, and the active
   implant's platform and apex. A press that does not move is still a click; a
   drag never also counts as one. */
var drag = null, dragJustEnded = false, HIT = 9, DRAG_START = 3;

function eventPixel(k, e) {
  var v = views[k], rect = v.canvas.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top,
    i: (e.clientX - rect.left) / v.scale - 0.5, j: (e.clientY - rect.top) / v.scale - 0.5 };
}
function mmAt(k, i, j) { var img = views[k].img; return k === "pano" ? panoToMm(img, i, j) : imageToMm(img, i, j); }
function cssOf(k, p) {
  var v = views[k], m = k === "pano" ? panoFromMm(v.img, p) : mmToImage(v.img, p);
  return { c: toCss(v, m.i, m.j), off: m.off || 0 };
}
// The things that can be dragged on view k now, each with how to move it.
function handles(k) {
  var out = [], v = views[k];
  if (!v.img) return out;
  if (S.mode === "arch" && k === "axial") {
    S.archPts.forEach(function (p, n) {
      out.push({ at: cssOf(k, p).c, move: function (q) {
        // keep the point's own height, so the arch does not tilt
        var up = S.frame.up, dh = (p[0] - q[0]) * up[0] + (p[1] - q[1]) * up[1] + (p[2] - q[2]) * up[2];
        var np = [q[0] + up[0] * dh, q[1] + up[1] * dh, q[2] + up[2] * dh], old = S.archPts[n];
        S.archPts[n] = np;
        S.archOrder = S.archOrder.map(function (x) { return x === old ? np : x; });
        p = np;
        try { S.arch = archCurve(S.frame, S.archPts, ARCH_STEP); } catch (err) { /* keep the last good curve */ }
      }, done: function () { cutPlanning(); layoutAll(); drawAll(); } });
    });
  }
  if (S.mode === "ruler" && S.ruler && S.ruler.view === k && rulerDone()) {
    S.ruler.pts.forEach(function (p, n) {
      out.push({ at: toCss(v, S.ruler.px[n][0], S.ruler.px[n][1]), move: function (q, i, j) {
        S.ruler.pts[n] = q; S.ruler.px[n] = [i, j];
        measureRuler(); showReading();
      } });
    });
  }
  if (S.mode === "canal" && k === "section") {
    S.canal.forEach(function (p, n) {
      var c = cssOf(k, p);
      if (Math.abs(c.off) >= SECTION_STEP) return;
      out.push({ at: c.c, move: function (q) {
        S.canal[n] = q; S.path = S.canal.length >= 2 ? canalPath(S.arch, S.canal) : S.canal.slice();
      } });
    });
  }
  var cw = crownOf(S.active);
  if (S.mode === "implant" && k === "section" && cw) {
    cw.pts.forEach(function (p, n) {
      var cc = cssOf(k, p);
      if (Math.abs(cc.off) >= 0.5) return;
      out.push({ at: cc.c, move: function (q) { cw.pts[n] = q; showImplant(); } });
    });
  }
  var it = S.implants[S.active], imp = implantAt(S.active);
  if (S.mode === "implant" && imp && (k === "section" || k === "pano")) {
    var apex = [imp.platform[0] + imp.axis[0] * imp.length, imp.platform[1] + imp.axis[1] * imp.length, imp.platform[2] + imp.axis[2] * imp.length];
    if (k === "section") {
      var pc = cssOf(k, imp.platform), ac = cssOf(k, apex), plane = v.img.plane;
      if (Math.abs(pc.off) < 0.5) {
        out.push({ at: pc.c, move: function (q) {
          // the whole implant moves, keeping its angle
          it.platform = q; it.plane = plane; showImplant();
        } });
      }
      if (Math.abs(pc.off) < 0.5 && Math.abs(ac.off) < 0.5) {
        out.push({ at: ac.c, move: function (q) {
          var d = [q[0] - it.platform[0], q[1] - it.platform[1], q[2] - it.platform[2]], l = Math.hypot(d[0], d[1], d[2]);
          var down = S.frame.up.map(function (c) { return -c; });
          if (!(l >= 1) || (d[0] * down[0] + d[1] * down[1] + d[2] * down[2]) / l < Math.cos(45 * Math.PI / 180)) return;
          it.axis = [d[0] / l, d[1] / l, d[2] / l]; it.angled = true; it.plane = plane; showImplant();
        } });
      }
    } else {
      // along the arch and up or down, keeping its distance across the arch
      var depth = archParam(S.arch, imp.platform).depth;
      out.push({ at: cssOf(k, imp.platform).c, move: function (q, i, j) {
        var qp = archParam(S.arch, q);
        it.platform = archOffsetMm(S.arch, qp.s, qp.h, depth); it.plane = null; showImplant();
      }, done: function () { moveSection(archParam(S.arch, it.platform).s); } });
    }
  }
  return out;
}
function hitHandle(k, x, y) {
  var best = null, bd = HIT;
  handles(k).forEach(function (h) { var d = Math.hypot(h.at[0] - x, h.at[1] - y); if (d <= bd) { bd = d; best = h; } });
  return best;
}
function onPointerDown(k, e) {
  if (!S || !S.vol || !views[k].img || e.button !== 0) return;
  var px = eventPixel(k, e), h = hitHandle(k, px.x, px.y);
  if (h) drag = { k: k, h: h, x0: px.x, y0: px.y, moving: false, id: e.pointerId };
}
function onPointerMove(k, e) {
  var px = eventPixel(k, e), v = views[k];
  if (!drag) { if (S && S.vol && v.img) v.canvas.style.cursor = hitHandle(k, px.x, px.y) ? "grab" : "crosshair"; return; }
  if (drag.k !== k || e.pointerId !== drag.id) return;
  if (!drag.moving) {
    if (Math.hypot(px.x - drag.x0, px.y - drag.y0) < DRAG_START) return;
    drag.moving = true;
    try { v.canvas.setPointerCapture(e.pointerId); } catch (err) { /* not every browser */ }
    v.canvas.style.cursor = "grabbing";
  }
  var i = Math.max(-0.5, Math.min(v.img.w - 0.5, px.i)), j = Math.max(-0.5, Math.min(v.img.h - 0.5, px.j));
  drag.h.move(mmAt(k, i, j), i, j);
  drawAll();
}
function onPointerUp(k, e, cancelled) {
  if (!drag || drag.k !== k) return;
  var d = drag; drag = null;
  views[k].canvas.style.cursor = "crosshair";
  if (!d.moving) return;            // a press without a move: the click handler deals with it
  dragJustEnded = !cancelled;
  if (d.h.done) d.h.done(); else drawAll();
  if (dragJustEnded) setTimeout(function () { dragJustEnded = false; }, 0);
}

function onCanvasClick(k, e) {
  var v = views[k];
  if (!v.img || !S.vol) return;
  var rect = v.canvas.getBoundingClientRect();
  var i = (e.clientX - rect.left) / v.scale - 0.5, j = (e.clientY - rect.top) / v.scale - 0.5;
  if (i < -0.5 || j < -0.5 || i > v.img.w - 0.5 || j > v.img.h - 0.5) return;
  var p = k === "pano" ? panoToMm(v.img, i, j) : imageToMm(v.img, i, j);

  if (S.mode === "arch") {
    if (k === "axial") { S.archPts = archInsert(S.frame, S.archPts, p); S.archOrder.push(p); cutPlanning(); layoutAll(); drawAll(); hint(); }
    else if (k === "pano") { moveSection(i * v.img.step); }
    else hint("In this mode, click the axial view to add to the arch, or the panoramic to choose the section.");
    return;
  }
  if (S.mode === "implant" && S.crownMark) { markCrown(k, p, v); return; }
  if (S.mode === "implant") { placeImplant(k, p, i, v); return; }
  if (S.mode === "canal") {
    if (k !== "section") { hint("Place canal points on the cross-section, where you can see the canal."); return; }
    S.canal.push(p);
    S.path = S.canal.length >= 2 ? canalPath(S.arch, S.canal) : S.canal.slice();
    drawAll(); hint();
    return;
  }
  // ruler: a distance is two points, an angle three, the corner in the middle
  var kind = S.rulerKind, need = kind === "angle" ? 3 : 2;
  if (kind === "angle" && k === "pano") { hint("Measure angles on the cross-section or the axial view: the panoramic is unrolled from a curve, so its angles are not true."); return; }
  if (!S.ruler || S.ruler.view !== k || S.ruler.kind !== kind || S.ruler.pts.length === need) S.ruler = { kind: kind, view: k, plane: v.img.plane || null, pts: [p], px: [[i, j]], dist: null, deg: null };
  else { S.ruler.pts.push(p); S.ruler.px.push([i, j]); measureRuler(); }
  showReading();
  drawAll();
}
// The ruler's reading, once it has all its points.
function measureRuler() {
  var r = S.ruler;
  if (r.kind === "angle") r.deg = r.pts.length === 3 ? angleAt(r.pts[0], r.pts[1], r.pts[2]) : null;
  else r.dist = r.pts.length === 2 ? distanceMm(r.pts[0], r.pts[1]) : null;
}
function rulerDone() { return !!S.ruler && S.ruler.pts.length === (S.ruler.kind === "angle" ? 3 : 2); }

/* ---------- the planned implants ----------
   implants[0] is the implant the form assesses: its size is the form's own
   diameter and length, read live, so the two can never disagree. Any others
   keep their own size here. Placement clicks act on the active one. */
function dimsOf(k) {
  var it = S.implants[k];
  if (!it) return null;
  var d = k === 0 ? (host && host.implant ? host.implant() : null) : { dia: it.dia, len: it.len };
  return d && d.dia > 0 && d.len > 0 ? d : null;
}
// Implant k as drawn now, or null if it has no position or no size yet.
function implantAt(k) {
  var it = S.implants[k], d = dimsOf(k);
  if (!it || !it.platform || !d) return null;
  return { platform: it.platform, axis: it.axis, diameter: d.dia, length: d.len };
}
function clearances() {
  return host && host.clearances ? host.clearances() : { wall: 1.5, tooth: 1.5, apex: 0, apexLabel: "", between: 3 };
}
function placeImplant(k, p, i, v) {
  if (!dimsOf(S.active)) { hint(); return; }
  var it = S.implants[S.active], down = S.frame.up.map(function (c) { return -c; });
  if (k === "pano") {
    it.platform = p; it.axis = down; it.angled = false; it.plane = null;
    moveSection(i * v.img.step);
  } else if (k === "section") {
    if (!it.platform || it.angled || it.plane !== v.img.plane) {
      it.platform = p; it.axis = down; it.angled = false; it.plane = v.img.plane;
    } else {
      var d = [p[0] - it.platform[0], p[1] - it.platform[1], p[2] - it.platform[2]];
      var l = Math.hypot(d[0], d[1], d[2]);
      var cosUp = l > 0 ? (d[0] * down[0] + d[1] * down[1] + d[2] * down[2]) / l : 0;
      if (!(l >= 1) || cosUp < Math.cos(45 * Math.PI / 180)) {
        hint("Click at least 1 mm below the platform, within 45° of upright, to set the angle. Or click elsewhere on another section to start again.");
        return;
      }
      it.axis = [d[0] / l, d[1] / l, d[2] / l]; it.angled = true;
    }
  } else { hint("Place the implant on the cross-section or the panoramic."); return; }
  hint(); showImplant(); drawAll();
}
// Every pair of placed implants, with the gap between them.
function implantGaps() {
  var out = [], need = clearances().between;
  for (var a = 0; a < S.implants.length; a++) for (var b = a + 1; b < S.implants.length; b++) {
    var A = implantAt(a), B = implantAt(b);
    if (!A || !B) continue;
    var g = implantGap(A, B);
    out.push({ a: a, b: b, gap: g.gap, at: g.at, ok: !(need > 0) || Math.round(g.gap * 10) / 10 >= need, angle: axisAngle(A.axis, B.axis) });
  }
  return out;
}
function showImplant() {
  var el = q(".sc-impread");
  if (!el) return;
  var c = clearances(), it = S.implants[S.active], imp = implantAt(S.active);
  q(".sc-implist").innerHTML = S.implants.map(function (x, k) {
    return '<button type="button" class="sc-mini sc-impbtn" data-imp="' + k + '" aria-pressed="' + (k === S.active) + '">' +
      (k + 1) + (k === 0 ? " (the form's)" : "") + (x.platform ? "" : " · not placed") + '</button>';
  }).join("");
  var d = dimsOf(S.active), di = q(".sc-dia"), li = q(".sc-len");
  // The library's length list shows the active implant's own choice, or none:
  // never a size chosen for another implant, or since typed over.
  var listed = libraryItem(q(".sc-libline").value, q(".sc-libmodel").value, parseFloat(q(".sc-liblen").value));
  if (listed && !(d && listed.dia === d.dia && listed.len === d.len)) q(".sc-liblen").value = "";
  if (document.activeElement !== di) di.value = d ? String(d.dia) : (S.active === 0 && host.values ? host.values().dia || "" : "");
  if (document.activeElement !== li) li.value = d ? String(d.len) : (S.active === 0 && host.values ? host.values().len || "" : "");
  // Implant 1 is the form's: its name is the form's, chosen there or here.
  q(".sc-impname").textContent = S.active === 0 ? (d && d.name) || "" : (it && it.name && d && it.nameDia === d.dia && it.nameLen === d.len ? it.name : "");
  q('[data-sc="imp-remove"]').disabled = !it || (S.active === 0 && !it.platform);
  if (!imp) el.textContent = "Implant " + (S.active + 1) + ": " + (!d ? "give it a size." : "not placed yet.");
  else el.textContent = "Implant " + (S.active + 1) + ": " + fmt(imp.diameter) + " × " + fmt(imp.length) + " mm, " +
    Math.round(implantTilt(imp, S.frame.up)) + "° from upright. Dashed: " + fmt(c.wall) + " mm to the bone walls" +
    (c.apex ? ", " + fmt(c.apex) + " mm beyond the apex to " + c.apexLabel : "") + "; on the panoramic, " + fmt(c.tooth) + " mm to the teeth either side.";
  q(".sc-gaps").innerHTML = implantGaps().map(function (g) {
    return '<li class="' + (g.ok ? "ok" : "bad") + '">Implants ' + (g.a + 1) + " and " + (g.b + 1) + ": " +
      (g.gap < 0 ? "overlapping" : fmt(g.gap) + " mm apart") + (c.between > 0 ? " (needs " + fmt(c.between) + " mm)" : "") +
      "; " + Math.round(g.angle) + "\u00b0 between their long axes</li>";
  }).join("");
  // the crown axis of the active implant
  var cb = q('[data-sc="crown"]'), cr = crownResult(S.active);
  cb.setAttribute("aria-pressed", S.crownMark ? "true" : "false");
  cb.textContent = S.crownMark ? (S.crownDraft ? "Click the second point" : "Click the first point") : (crownOf(S.active) ? "Mark the crown axis again" : "Mark the crown axis");
  q('[data-sc="crown-clear"]').disabled = !crownOf(S.active) && !S.crownDraft;
  q(".sc-crown").textContent = cr ? cr.text : (S.crownMark ? "" : "Optional: mark the crown's long axis on the cross-section to see where the screw access comes out, and the Co-Axis angles that would correct it.");
}
// Implant 1 belongs to the form, so removing it only takes away its position.
function removeActiveImplant() {
  var was = S.implants[0];
  if (S.active === 0) S.implants[0] = { platform: null, name: was.name, nameDia: was.nameDia, nameLen: was.nameLen, crown: was.crown };
  else { S.implants.splice(S.active, 1); S.active = Math.min(S.active, S.implants.length - 1); }
  showImplant(); drawAll();
}
function setActiveSize(dia, len, name, from) {
  var it = S.implants[S.active];
  if (S.active === 0) {
    if (!host.setImplant || !host.setImplant("dia", String(dia)) || !host.setImplant("len", String(len))) return false;
    // the plan names it, for as long as the form keeps this size
    if (host.nameImplant) host.nameImplant(name || "", dia, len, from);
  } else { it.dia = dia; it.len = len; }
  it.name = name || ""; it.nameDia = dia; it.nameLen = len; it.coAxis = from && from.coAxis || 0;
  return true;
}

/* ---------- the crown axis ----------
   Two points along the long axis of the crown, on the cross-section through
   the implant. The angle between it and the implant, in that section, says
   where a straight implant's screw access comes out, and which Co-Axis
   platform angles would bring it back. The angle is buccolingual only. */
var C_CROWN = "#F48FB1", CROWN_NEAR = 2;
function markCrown(k, p, v) {
  if (k !== "section") { hint("Mark the crown axis on the cross-section, through the implant."); return; }
  var it = S.implants[S.active];
  if (!S.crownDraft || S.crownDraft.plane !== v.img.plane) { S.crownDraft = { pts: [p], plane: v.img.plane }; showImplant(); drawAll(); return; }
  var a = S.crownDraft.pts[0], d = vsub(p, a), l = Math.hypot(d[0], d[1], d[2]);
  var down = S.frame.up.map(function (c) { return -c; });
  if (!(l >= 2) || Math.abs(vdot(d, down)) / l < Math.cos(45 * Math.PI / 180)) {
    hint("Place the second point at least 2 mm from the first, along the crown: within 45° of upright.");
    return;
  }
  it.crown = { pts: [a, p], plane: v.img.plane, u: v.img.u.slice(), n: vcross(v.img.u, v.img.v) };
  S.crownDraft = null; S.crownMark = false;
  hint(); showImplant(); drawAll();
}
function crownOf(k) { var it = S.implants[k]; return it && it.crown ? it.crown : null; }
// "palatal" in the upper jaw, "lingual" in the lower; by the form's tooth.
function inner() { var t = host && host.site ? +host.site() : 0, quad = Math.floor(t / 10); return quad === 3 || quad === 4 ? "lingual" : "palatal"; }
function ownCoAxis(k) {
  if (k === 0) { var d = host && host.implant ? host.implant() : null; return d && d.coAxis || 0; }
  var it = S.implants[k], d2 = dimsOf(k);
  return it && it.coAxis && d2 && it.nameDia === d2.dia && it.nameLen === d2.len ? it.coAxis : 0;
}
// What the crown axis says about implant k, in words, or null if none is marked.
function crownResult(k) {
  var c = crownOf(k);
  if (!c) return null;
  var imp = implantAt(k);
  if (!imp) return { text: "Crown axis marked: place the implant to compare them.", angle: null };
  var far = Math.abs(vdot(vsub(imp.platform, c.pts[0]), c.n));
  if (far > CROWN_NEAR) return { text: "The crown axis was marked " + fmt(far) + " mm along the arch from the implant: mark it again on the section through the implant.", angle: null };
  var th = crownAngle(imp.axis, vsub(c.pts[1], c.pts[0]), c.u, S.frame.up), pal = inner();
  var side = function (x) { return Math.abs(Math.round(x)) + "\u00b0 " + (x >= 0 ? "buccal" : pal); };
  var out = { angle: th, nearest: null, own: ownCoAxis(k) };
  var t = Math.abs(th) < 0.5 ? "Crown axis: the implant is in line with it."
    : "Crown axis: the implant's axis is " + side(th) + " of it, so a straight implant's screw access comes out " + (th >= 0 ? "buccal" : pal) + " to the crown axis.";
  if (out.own) t += " As a " + out.own + "\u00b0 Co-Axis implant, with its angle turned " + pal + "ly, it leaves " + side(th - out.own) + ".";
  if (th >= 0.5) {
    var co = coAxisCorrections(th);
    out.nearest = co.nearest;
    t += " Co-Axis platforms: " + co.options.map(function (o) { return o.deg + "\u00b0 leaves " + side(o.leaves) + " (" + o.lines.join(", ") + ")"; }).join("; ") + ".";
    if (co.nearest) t += " Nearest: " + co.nearest.deg + "\u00b0.";
  }
  out.text = t;
  return out;
}

/* ---------- images for the plan ----------
   A view as it is drawn now, overlays and all, handed to the form for the
   printed plan and letter. It goes no further than the page. */
function shotCaption(k) {
  var v = views[k], parts = [], site = host && host.site ? host.site() : "";
  if (k === "section") parts.push("Cross-section, " + S.s.toFixed(1) + " mm along the arch" + (S.zoom !== 1 ? ", zoomed " + (+S.zoom.toFixed(2)) + "\u00d7" : ""));
  else if (k === "axial") parts.push("Axial, height " + S.h.toFixed(1) + " mm");
  else parts.push("Panoramic along the arch, patient's right on the left");
  S.implants.forEach(function (x, n) {
    var imp = implantAt(n);
    if (!imp) return;
    var seen = k === "pano" || (k === "section" ? !!implantOnImage(imp, v.img) : !!implantOnAxial(imp, v.img, S.h, S.frame.up));
    if (!seen) return;
    var cr = k === "section" && n === S.active ? crownResult(n) : null;
    parts.push("implant " + (n + 1) + ", " + fmt(imp.diameter) + " \u00d7 " + fmt(imp.length) + " mm, " + Math.round(implantTilt(imp, S.frame.up)) + "\u00b0 from upright" +
      (cr && cr.angle !== null ? ", " + (Math.abs(cr.angle) < 0.5 ? "in line with the crown axis" : Math.abs(Math.round(cr.angle)) + "\u00b0 " + (cr.angle >= 0 ? "buccal" : inner()) + " of the crown axis") : ""));
  });
  if (S.ruler && S.ruler.view === k && rulerDone()) parts.push(S.ruler.kind === "angle" ? "angle " + Math.round(S.ruler.deg) + "\u00b0" : "ruler " + fmt(S.ruler.dist) + " mm");
  return (site ? "Site " + site + ". " : "") + parts.join("; ") + ".";
}
function addShot(k) {
  var v = views[k];
  if (!host || !host.addImage) return;
  if (!v || !v.img) { hint("Draw the arch first: the panoramic and the cross-section are cut along it."); return; }
  var src = "";
  try { src = v.canvas.toDataURL("image/jpeg", 0.88); } catch (e) { src = ""; }
  var n = src ? host.addImage({ src: src, caption: shotCaption(k) }) : 0;
  hint(n ? cap1(VIEW_NAMES[k]) + " added to the plan, as it is drawn now: " + n + (n === 1 ? " image" : " images") + " in the plan. They print with it, and are kept in this page only."
    : (src ? "The plan holds as many images as it can: remove one from the plan first." : "This view could not be copied."));
}
function cap1(t) { return t.charAt(0).toUpperCase() + t.slice(1); }

/* ---------- the plan's summary of the implants, for the form ----------
   Read by the form each time it shows or copies the plan, so it is never out
   of date; with no scan open there is none. */
export function planSummary() {
  if (!S || !S.vol) return null;
  var items = [], c = clearances();
  S.implants.forEach(function (x, k) {
    var imp = implantAt(k);
    if (!imp) return;
    var d = dimsOf(k), name = k === 0 ? (d && d.name) || "" : (x.name && d && x.nameDia === d.dia && x.nameLen === d.len ? x.name : "");
    var cr = crownResult(k);
    items.push({ text: "Implant " + (k + 1) + (k === 0 ? " (the one assessed here)" : "") + ": " + (name ? name + ", drawn " : "") +
      fmt(imp.diameter) + " \u00d7 " + fmt(imp.length) + " mm, " + Math.round(implantTilt(imp, S.frame.up)) + "\u00b0 from upright." + (cr ? " " + cr.text : ""), flag: false });
  });
  implantGaps().forEach(function (g) {
    items.push({ text: "Implants " + (g.a + 1) + " and " + (g.b + 1) + ": " + (g.gap < 0 ? "overlapping" : fmt(g.gap) + " mm apart") +
      (c.between > 0 ? " (needs " + fmt(c.between) + " mm)" : "") + ", " + Math.round(g.angle) + "\u00b0 between their long axes.", flag: !g.ok });
  });
  return { items: items };
}
function fillPoly(ctx, v, poly, stroke, fill, dash) {
  if (!poly || poly.length < 3) return;
  ctx.beginPath();
  poly.forEach(function (pt, n) { var c = toCss(v, pt[0], pt[1]); if (n) ctx.lineTo(c[0], c[1]); else ctx.moveTo(c[0], c[1]); });
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  ctx.setLineDash(dash || []); ctx.strokeStyle = stroke; ctx.stroke(); ctx.setLineDash([]);
}
var C_IMP = "#FF8A65", C_IMP_OTHER = "#B0BEC5", C_GAP = "#FF5252";
function drawImplant(k, v, ctx) {
  var c = clearances();
  S.implants.forEach(function (x, n) {
    var imp = implantAt(n);
    if (!imp) return;
    var active = n === S.active, col = active ? C_IMP : C_IMP_OTHER, fill = active ? "rgba(255,138,101,0.28)" : "rgba(176,190,197,0.22)";
    var tag = null;
    if (k === "section") {
      if (active) fillPoly(ctx, v, implantOnImage(imp, v.img, { side: c.wall, apex: c.apex }), col, null, [6, 4]);
      var poly = implantOnImage(imp, v.img);
      fillPoly(ctx, v, poly, col, fill);
      if (poly) tag = poly[0];
    } else if (k === "pano") {
      if (active) fillPoly(ctx, v, implantOnPano(imp, v.img, { side: c.tooth, apex: c.apex }), col, null, [6, 4]);
      var pp = implantOnPano(imp, v.img);
      fillPoly(ctx, v, pp, col, fill);
      tag = pp[0];
    } else if (k === "axial") {
      var e = implantOnAxial(imp, v.img, S.h, S.frame.up);
      if (!e) return;
      var ctr = toCss(v, e.i, e.j);
      ctx.beginPath(); ctx.ellipse(ctr[0], ctr[1], e.rx * v.scale, e.ry * v.scale, e.rot, 0, 2 * Math.PI);
      ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = col; ctx.stroke();
      tag = [e.i - e.rx, e.j - e.ry];
    }
    if (tag && S.implants.length > 1) { var tc = toCss(v, tag[0], tag[1]); label(ctx, String(n + 1), tc[0] - 14, tc[1] - 20, col); }
    // the grips for dragging: the platform, and on the section the apex
    if (active && S.mode === "implant" && (k === "section" || k === "pano")) {
      var grips = [imp.platform];
      if (k === "section") grips.push([imp.platform[0] + imp.axis[0] * imp.length, imp.platform[1] + imp.axis[1] * imp.length, imp.platform[2] + imp.axis[2] * imp.length]);
      grips.forEach(function (g) {
        var m = k === "pano" ? panoFromMm(v.img, g) : mmToImage(v.img, g);
        if (k === "section" && (Math.abs(m.off) >= 0.5 || Math.abs(mmToImage(v.img, imp.platform).off) >= 0.5)) return;
        var c = toCss(v, m.i, m.j);
        ctx.beginPath(); ctx.arc(c[0], c[1], 5, 0, 2 * Math.PI); ctx.fillStyle = "#fff"; ctx.fill(); ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke(); ctx.lineWidth = 1.5;
      });
    }
  });
  // where two implants come closer than the gap needs, a line between the nearest points
  if (k === "pano" || k === "axial") implantGaps().forEach(function (g) {
    if (g.ok) return;
    var a = k === "pano" ? panoFromMm(v.img, g.at[0]) : mmToImage(v.img, g.at[0]);
    var b = k === "pano" ? panoFromMm(v.img, g.at[1]) : mmToImage(v.img, g.at[1]);
    ctx.strokeStyle = C_GAP; ctx.lineWidth = 2; polyline(ctx, [toCss(v, a.i, a.j), toCss(v, b.i, b.j)]); ctx.lineWidth = 1.5;
  });
}
function fillLibModels() {
  var line = LIBRARY.lines.filter(function (l) { return l.id === q(".sc-libline").value; })[0];
  var ms = q(".sc-libmodel"), ls = q(".sc-liblen");
  ms.innerHTML = '<option value="">Model</option>' + (line ? line.models.map(function (m) {
    return '<option value="' + m.code + '">' + esc(m.label) + "</option>"; }).join("") : "");
  ms.disabled = !line; ls.innerHTML = '<option value="">Length</option>'; ls.disabled = true;
}
function fillLibLengths() {
  var line = LIBRARY.lines.filter(function (l) { return l.id === q(".sc-libline").value; })[0];
  var model = line && line.models.filter(function (m) { return m.code === q(".sc-libmodel").value; })[0];
  var ls = q(".sc-liblen");
  ls.innerHTML = '<option value="">Length</option>' + (model ? model.lengths.map(function (x, k) {
    return '<option value="' + x + '">' + x + " mm" + (model.overall ? " (" + model.overall[k] + " overall)" : "") + "</option>"; }).join("") : "");
  ls.disabled = !model;
}

function moveSection(s) {
  if (!S.arch) return;
  S.s = Math.max(0, Math.min(S.arch.length, s));
  q(".sc-pos").value = S.s;
  cutSection(); layoutAll(); drawAll();
}

/* Zoom the cross-section to z, keeping the patient point at fractional pixel
   (i, j) of the current image under the same place on screen. */
function zoomSection(z, i, j) {
  var img = views.section.img;
  if (!img || !S.arch) return;
  z = Math.max(ZOOMS[0], Math.min(ZOOMS[ZOOMS.length - 1], z));
  if (i === undefined) { i = img.w / 2 - 0.5; j = img.h / 2 - 0.5; }
  var fx = (i + 0.5) / img.w - 0.5, fy = 0.5 - (j + 0.5) / img.h;
  // the point's own offsets from the unzoomed window's centre
  var pa = S.across + fx * img.w * img.step, pu = S.up + fy * img.h * img.step;
  var W = SECTION_W / z, H = VIEW_H / z, c = zoomAbout(pa, pu, fx, fy, W, H);
  S.zoom = z;
  S.across = z === 1 ? 0 : Math.max(-SECTION_W / 2, Math.min(SECTION_W / 2, c.across));
  S.up = z === 1 ? 0 : Math.max(-VIEW_H / 2, Math.min(VIEW_H / 2, c.up));
  cutSection(); layoutAll(); drawAll();
}
function stepZoom(dir) {
  // the next level up or down from wherever the wheel has left the zoom
  var next = dir > 0 ? ZOOMS.filter(function (z) { return z > S.zoom + 1e-9; })[0]
                     : ZOOMS.filter(function (z) { return z < S.zoom - 1e-9; }).pop();
  if (next !== undefined) zoomSection(next);
}
function onSectionWheel(e) {
  var v = views.section;
  if (!v.img || !S.arch) return;
  e.preventDefault();
  var r = v.canvas.getBoundingClientRect();
  zoomSection(S.zoom * (e.deltaY < 0 ? 1.25 : 0.8), (e.clientX - r.left) / v.scale - 0.5, (e.clientY - r.top) / v.scale - 0.5);
}

/* The wheel on the axial view moves the slice up or down, one slice a notch;
   on the panoramic it moves the cross-section along the arch, 1 mm a notch.
   Small trackpad movements add up to a notch. */
var wheelAcc = 0, NOTCH = 100;
function onScrollWheel(k, e) {
  if (!S || !S.vol || !views[k].img) return;
  e.preventDefault();
  wheelAcc += e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
  var n = wheelAcc > 0 ? Math.floor(wheelAcc / NOTCH) : Math.ceil(wheelAcc / NOTCH);
  if (!n) return;
  wheelAcc -= n * NOTCH;
  if (k === "axial") setSlice(S.h - n * S.frame.hStep);
  else if (S.arch) moveSection(S.s + n);
}
function setSlice(h) {
  h = Math.max(S.frame.hMin, Math.min(S.frame.hMax, h));
  q(".sc-slice").value = h; S.h = h; cutAxial(); layoutAll(); draw("axial");
}

function fmt(x) { return (Math.round(x * 10) / 10).toFixed(1); }

function showReading() {
  var r = S.ruler, el = q(".sc-reading"), angle = S.rulerKind === "angle";
  if (!r) el.textContent = angle ? "No angle yet." : "No measurement yet.";
  else if (r.kind === "angle" && r.pts.length === 1) el.textContent = "First point placed. Click the corner of the angle next.";
  else if (r.kind === "angle" && r.pts.length === 2) el.textContent = "Corner placed. Click the end of the second arm.";
  else if (r.kind === "angle") el.innerHTML = '<strong>' + Math.round(r.deg) + '\u00b0</strong> at the corner, on the ' + VIEW_NAMES[r.view];
  else if (r.pts.length < 2) el.textContent = "First point placed. Click the second.";
  else el.innerHTML = '<strong>' + fmt(r.dist) + ' mm</strong> on the ' + VIEW_NAMES[r.view];
  q(".sc-rknote").textContent = angle ? "The angle between the two arms, at the corner, in the patient. Measure it on the cross-section or the axial view."
    : "The straight line between the two points, in the patient. Zoom does not change it.";
  // a reading goes into a box only if it is a distance
  root.querySelectorAll("[data-sc-use]").forEach(function (b) { b.disabled = !(r && r.kind !== "angle" && rulerDone()); });
}

function refreshFields() {
  var fields = host && host.fields ? host.fields() : [], vals = host && host.values ? host.values() : {};
  q(".sc-use").innerHTML = fields.map(function (f) {
    return '<button type="button" class="sc-btn sc-usebtn" data-sc-use="' + esc(f.k) + '" disabled>' + esc(f.label) + '</button>';
  }).join("");
  q(".sc-form").innerHTML = fields.map(function (f) {
    var v = vals[f.k];
    return '<dt>' + esc(f.label) + '</dt><dd>' + (v !== undefined && v !== "" ? esc(v) + " mm" +
      (S && S.filled[f.k] === v ? '<span class="sc-tag">from the ruler</span>' : "") : "—") + '</dd>';
  }).join("");
  if (S) { showReading(); showImplant(); }
}

function onClick(e) {
  // A click anywhere outside the keys list puts it away; the click still counts.
  var kp = q(".sc-keys"), kb = q('[data-sc="keys"]');
  if (kp && !kp.hidden && !kp.contains(e.target) && !(kb && kb.contains(e.target))) { kp.hidden = true; kb.setAttribute("aria-expanded", "false"); }
  var t = e.target.closest("button");
  if (!t || !root.contains(t)) return;
  if (t.dataset.scMode) { S.crownMark = false; S.crownDraft = null; setMode(t.dataset.scMode); showImplant(); drawAll(); return; }
  if (t.dataset.scRk) {
    S.rulerKind = t.dataset.scRk; S.ruler = null;
    root.querySelectorAll("[data-sc-rk]").forEach(function (b) { b.setAttribute("aria-pressed", b.dataset.scRk === S.rulerKind ? "true" : "false"); });
    setMode("ruler"); showReading(); drawAll();
    return;
  }
  if (t.dataset.imp !== undefined) {
    S.active = +t.dataset.imp; S.crownMark = false; S.crownDraft = null; setMode("implant"); showImplant();
    // bring up the section through it
    var it = S.implants[S.active];
    if (it && it.platform && S.arch) moveSection(archParam(S.arch, it.platform).s); else drawAll();
    return;
  }
  if (t.dataset.scUse) {
    if (!S.ruler || S.ruler.kind === "angle" || !rulerDone()) return;
    var val = fmt(S.ruler.dist);
    host.fill(t.dataset.scUse, val);
    S.filled[t.dataset.scUse] = val;
    refreshFields();
    q(".sc-done").textContent = t.textContent + " set to " + val + " mm.";
    return;
  }
  var a = t.dataset.sc;
  if (a === "shot") { addShot(t.dataset.shot); return; }
  if (a === "crown") {
    S.crownMark = !S.crownMark; S.crownDraft = null;
    setMode("implant"); showImplant(); drawAll();
    return;
  }
  if (a === "crown-clear") {
    var ci = S.implants[S.active];
    if (ci) ci.crown = null;
    S.crownMark = false; S.crownDraft = null; hint(); showImplant(); drawAll();
    return;
  }
  if (a === "keys") { showKeys(q(".sc-keys").hidden); return; }
  if (a === "keys-close") { showKeys(false); return; }
  if (a === "back") hide();
  else if (a === "close") closeScan();
  else if (a === "pick-folder") q(".sc-folder").click();
  else if (a === "pick-files") q(".sc-files").click();
  else if (a === "swap") { if (!S.arch) return; S.swapped = !S.swapped; S.side = -S.side; S.sideSure = true; cutSection(); layoutAll(); drawAll(); }
  else if (a === "imp-add") {
    // a new implant starts at the size of the one being edited, the usual case in a full arch
    var d = dimsOf(S.active), src = S.implants[S.active];
    S.implants.push({ platform: null, dia: d ? d.dia : null, len: d ? d.len : null,
      name: src && src.name, nameDia: src && src.nameDia, nameLen: src && src.nameLen });
    S.active = S.implants.length - 1; setMode("implant"); showImplant(); drawAll();
  }
  else if (a === "imp-remove") removeActiveImplant();
  else if (a === "zoom-in") stepZoom(1);
  else if (a === "zoom-out") stepZoom(-1);
  else if (a === "zoom-reset") zoomSection(1);
  else if (a === "prev") moveSection(S.s - 1);
  else if (a === "next") moveSection(S.s + 1);
  else if (a === "up" || a === "down") { S.offset += a === "up" ? 5 : -5; cutPlanning(); layoutAll(); drawAll(); }
  else if (a === "undo") {
    if (S.mode === "implant" && S.crownMark && S.crownDraft) { S.crownDraft = null; showImplant(); drawAll(); }
    else if (S.mode === "implant") removeActiveImplant();
    else if (S.mode === "canal") { S.canal.pop(); S.path = S.canal.length >= 2 ? canalPath(S.arch, S.canal) : S.canal.slice(); drawAll(); }
    else if (S.mode === "ruler") { S.ruler = null; showReading(); drawAll(); }
    else {
      // the point clicked last, wherever it went in the arch
      var last = S.archOrder.pop();
      S.archPts = S.archPts.filter(function (x) { return x !== last; });
      cutPlanning(); layoutAll(); drawAll(); hint();
    }
  }
  else if (a === "clear") {
    if (S.mode === "implant") { S.implants = [{ platform: null }]; S.active = 0; showImplant(); drawAll(); }
    else if (S.mode === "canal") { S.canal = []; S.path = []; drawAll(); }
    else if (S.mode === "ruler") { S.ruler = null; showReading(); drawAll(); }
    else { S.archPts = []; S.archOrder = []; S.s = 0; S.offset = 0; S.swapped = false; S.zoom = 1; S.across = 0; S.up = 0; cutPlanning(); layoutAll(); drawAll(); hint(); }
  }
  else if (a === "grey-reset") { q(".sc-bright").value = 500; q(".sc-contrast").value = 500; regrey(); }
  else if (a === "grey-bone" || a === "grey-soft") greyPreset(a === "grey-bone" ? "bone" : "soft");
}

function onInput(e) {
  var t = e.target;
  if (t.classList.contains("sc-slice")) { S.h = +t.value; cutAxial(); layoutAll(); draw("axial"); }
  else if (t.classList.contains("sc-pos")) moveSection(+t.value);
  else if (t.classList.contains("sc-bright") || t.classList.contains("sc-contrast")) regrey();
}

function onChange(e) {
  var t = e.target;
  if (t.classList.contains("sc-folder") || t.classList.contains("sc-files")) { if (t.files && t.files.length) readFiles(t.files); }
  else if (t.classList.contains("sc-dia") || t.classList.contains("sc-len")) {
    var k = t.classList.contains("sc-dia") ? "dia" : "len", v = t.value.trim(), it = S.implants[S.active], ok;
    if (S.active === 0) ok = host.setImplant ? host.setImplant(k, v) : false;
    else {
      var x = v === "" ? null : parseFloat(v.replace(",", "."));
      ok = v === "" || (/^\d+([.,]\d+)?$/.test(v) && x > 0 && x <= 40);
      if (ok) it[k] = x;
    }
    if (!ok) { q(".sc-impread").textContent = "That is not a measurement in millimetres."; return; }
    refreshFields(); hint(); drawAll();
  }
  else if (t.classList.contains("sc-libline")) { fillLibModels(); }
  else if (t.classList.contains("sc-libmodel")) { fillLibLengths(); }
  else if (t.classList.contains("sc-liblen")) {
    var item = libraryItem(q(".sc-libline").value, q(".sc-libmodel").value, parseFloat(t.value));
    if (item && setActiveSize(item.dia, item.len, item.name, { line: q(".sc-libline").value, model: q(".sc-libmodel").value, coAxis: item.coAxis })) { refreshFields(); hint(); drawAll(); }
  }
  else if (t.classList.contains("sc-slab")) { S.slab = +t.value; if (S.arch) { setImage("pano", panoramic(S.vol, S.arch, centreH(), VIEW_H, S.slab)); layoutAll(); draw("pano"); } }
}

// Puts the brightness and contrast sliders where they give a preset's window.
function greyPreset(which) {
  if (!S.auto) return;
  var p = (S.presets = S.presets || greyPresets(S.vol))[which], level = (p.lo + p.hi) / 2, width = p.hi - p.lo;
  var b = 0.5 - (level - S.auto.level) / S.auto.width, c = 0.5 - Math.log(width / S.auto.width) / Math.log(CONTRAST);
  q(".sc-bright").value = Math.round(Math.max(0, Math.min(1, b)) * 1000);
  q(".sc-contrast").value = Math.round(Math.max(0, Math.min(1, c)) * 1000);
  regrey();
}
// The contrast slider narrows or widens the window up to this many times.
var CONTRAST = 8;

function regrey() {
  if (!S.auto) return;
  var b = +q(".sc-bright").value / 1000, c = +q(".sc-contrast").value / 1000;
  // brighter = lower level; more contrast = narrower window
  S.win = { level: S.auto.level + (0.5 - b) * S.auto.width, width: S.auto.width * Math.pow(CONTRAST, 0.5 - c) };
  Object.keys(views).forEach(function (k) { greyInto(views[k]); });
  drawAll();
}

function showKeys(on) {
  var k = q(".sc-keys"), btn = q('[data-sc="keys"]');
  k.hidden = !on; btn.setAttribute("aria-expanded", on ? "true" : "false");
  (on ? q('[data-sc="keys-close"]') : btn).focus();
}
function onKey(e) {
  if (e.key === "Escape") { e.preventDefault(); if (!q(".sc-keys").hidden) showKeys(false); else hide(); return; }
  var tag = e.target.tagName;
  if (e.key === "?" && tag !== "INPUT" && tag !== "SELECT") { e.preventDefault(); showKeys(q(".sc-keys").hidden); return; }
  if (!S || !S.vol || tag === "INPUT" || tag === "SELECT") return;
  if (e.key === "+" || e.key === "=") { e.preventDefault(); stepZoom(1); return; }
  if (e.key === "-" || e.key === "_") { e.preventDefault(); stepZoom(-1); return; }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); moveSection(S.s + (e.key === "ArrowLeft" ? -0.5 : 0.5)); }
  else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
    e.preventDefault();
    setSlice(S.h + (e.key === "ArrowUp" ? 1 : -1) * S.frame.hStep);
  }
}

var CSS =
  "html.sc-lock,html.sc-lock body{overflow:hidden;}" +
  "#scan{position:fixed;inset:0;z-index:200;background:#0B1424;color:#E6ECF5;overflow:auto;font-family:var(--sans,system-ui,sans-serif);font-size:14px;line-height:1.45;}" +
  "#scan[hidden]{display:none;}" +
  "#scan .sc-bar{display:flex;flex-wrap:wrap;align-items:center;gap:10px 14px;padding:10px 18px;background:#0F1D33;border-bottom:1px solid #22324D;position:sticky;top:0;z-index:2;}" +
  "#scan h2{font-size:16px;margin:0;font-weight:600;color:#fff;}#scan .sc-site{color:#9FB4D6;font-weight:500;}" +
  "#scan .sc-private{font-size:12.5px;color:#9FE0B0;}#scan .sc-dims{font-family:var(--mono,monospace);font-size:12px;color:#9FB4D6;}" +
  "#scan .sc-gap{flex:1;}" +
  "#scan .sc-btn{font:inherit;font-weight:600;padding:7px 12px;border-radius:6px;border:1px solid #33496D;background:#16263F;color:#E6ECF5;cursor:pointer;}" +
  "#scan .sc-btn:hover{background:#1D3253;}#scan .sc-btn:focus-visible,#scan .sc-mini:focus-visible{outline:2px solid #8FB8FF;outline-offset:2px;}" +
  "#scan .sc-btn.primary{background:#2F6BD6;border-color:#2F6BD6;color:#fff;}" +
  "#scan .sc-btn[aria-pressed=true]{background:#2F6BD6;border-color:#2F6BD6;color:#fff;}" +
  "#scan .sc-btn:disabled{opacity:.45;cursor:default;}" +
  "#scan .sc-mini{font:inherit;font-size:12.5px;padding:3px 8px;border-radius:5px;border:1px solid #33496D;background:#16263F;color:#C9D6EA;cursor:pointer;}" +
  "#scan .sc-mini-l{font-size:12.5px;color:#C9D6EA;}#scan select{font:inherit;font-size:12.5px;background:#16263F;color:#E6ECF5;border:1px solid #33496D;border-radius:5px;padding:2px 4px;}" +
  "#scan .sc-num{display:inline-block;min-width:1.4em;height:1.4em;line-height:1.4em;margin-right:6px;border-radius:50%;background:#22324D;color:#C9D6EA;font-size:12px;text-align:center;}" +
  "#scan .sc-step.done .sc-num{background:#2E7D4F;color:#fff;}#scan .sc-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;}" +
  "#scan .sc-keys{position:fixed;top:64px;right:18px;z-index:5;width:min(440px,calc(100vw - 36px));background:#0F1D33;border:1px solid #33496D;border-radius:10px;padding:12px 16px;box-shadow:0 10px 30px rgba(0,0,0,.45);}" +
  "#scan .sc-keys[hidden]{display:none;}#scan .sc-keyshead{display:flex;align-items:center;justify-content:space-between;}#scan .sc-keys h3{margin:0;font-size:15px;color:#fff;}" +
  "#scan .sc-keys dl{display:grid;grid-template-columns:auto 1fr;gap:6px 14px;margin:10px 0 0;font-size:13px;}#scan .sc-keys dt{color:#C9D6EA;font-weight:600;white-space:nowrap;}#scan .sc-keys dd{margin:0;color:#E6ECF5;}" +
  "#scan kbd{font-family:var(--mono,monospace);font-size:12px;border:1px solid #33496D;border-bottom-width:2px;border-radius:4px;padding:0 5px;background:#16263F;}" +
  "#scan .sc-open{max-width:640px;margin:48px auto;padding:18px;border:2px dashed transparent;border-radius:10px;}#scan.sc-dropping .sc-open{border-color:#4FC3F7;background:rgba(79,195,247,0.06);}#scan .sc-open p{color:#C9D6EA;}" +
  "#scan .sc-row{display:flex;gap:10px;margin:16px 0;}#scan .sc-status{min-height:1.5em;color:#C9D6EA;}#scan .sc-status.bad{color:#FFB4A8;}" +
  "#scan .sc-main{padding:12px 18px 24px;}" +
  "#scan .sc-tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;}#scan .sc-seg{display:flex;gap:4px;}" +
  "#scan .sc-slide{display:flex;align-items:center;gap:6px;font-size:12.5px;color:#C9D6EA;}#scan .sc-slide input{width:90px;}#scan .sc-greys{display:flex;flex-wrap:wrap;align-items:center;gap:8px 10px;}" +
  "#scan .sc-hint{margin:8px 0 10px;color:#DCE6F5;min-height:2.9em;max-width:1100px;}" +
  "#scan .sc-grid{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,0.85fr) 290px;grid-template-areas:'ax se me' 'pa pa me';gap:14px;align-items:start;}" +
  "#scan [data-view=axial]{grid-area:ax;}#scan [data-view=section]{grid-area:se;}#scan [data-view=pano]{grid-area:pa;}#scan .sc-measure{grid-area:me;}" +
  "#scan .sc-view{margin:0;background:#050A14;border:1px solid #22324D;border-radius:8px;padding:8px;}" +
  "#scan figcaption{font-size:12.5px;color:#9FB4D6;margin:0 0 6px;display:flex;flex-wrap:wrap;gap:6px;align-items:center;}" +
  "#scan .sc-box{display:flex;justify-content:center;align-items:center;min-height:120px;}#scan canvas{display:block;}" +
  "#scan .sc-under{display:flex;align-items:center;gap:8px;margin-top:6px;font-size:12.5px;color:#9FB4D6;}#scan .sc-under input{flex:1;}" +
  "#scan .sc-side{margin:0 0 6px;font-size:12.5px;color:#FFD27A;}" +
  "#scan .sc-zoom{display:inline-flex;align-items:center;gap:4px;margin-left:6px;}#scan .sc-zoomval{font-family:var(--mono,monospace);min-width:2.6em;text-align:center;color:#E6ECF5;}" +
  "#scan .sc-measure{background:#0F1D33;border:1px solid #22324D;border-radius:8px;padding:12px 14px;overflow-y:auto;}" +
  "#scan .sc-measure h3{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:#9FB4D6;margin:12px 0 6px;font-weight:600;}#scan .sc-measure h3:first-child{margin-top:0;}" +
  "#scan .sc-reading{font-size:15px;margin:0;}#scan .sc-reading strong{font-family:var(--mono,monospace);font-size:22px;color:#B9FF8A;}" +
  "#scan .sc-note{font-size:12px;color:#8EA3C4;margin:6px 0 0;}" +
  "#scan .sc-use{display:flex;flex-direction:column;gap:6px;}#scan .sc-usebtn{text-align:left;font-weight:500;font-size:13px;}" +
  "#scan .sc-done{font-size:12.5px;color:#9FE0B0;min-height:1.2em;margin:6px 0 0;}" +
  "#scan .sc-imp{display:flex;gap:10px;flex-wrap:wrap;font-size:12.5px;color:#C9D6EA;}#scan .sc-imp input{width:4.2em;font:inherit;font-family:var(--mono,monospace);background:#16263F;color:#E6ECF5;border:1px solid #33496D;border-radius:5px;padding:3px 6px;}" +
  "#scan .sc-impread{font-size:12.5px;margin:6px 0 0;color:#FFCCBC;}" +
  "#scan .sc-implist{display:flex;flex-wrap:wrap;gap:4px;margin:0 0 8px;}#scan .sc-impbtn[aria-pressed=true]{background:#2F6BD6;border-color:#2F6BD6;color:#fff;}" +
  "#scan .sc-lib{display:flex;flex-wrap:wrap;gap:6px;align-items:center;font-size:12.5px;color:#C9D6EA;margin:0 0 8px;}#scan .sc-lib select{max-width:100%;}" +
  "#scan .sc-impname{font-size:12px;color:#E6ECF5;margin:6px 0 0;}#scan .sc-impname:empty{display:none;}" +
  "#scan .sc-gaps{list-style:none;margin:6px 0 0;padding:0;font-size:12.5px;}#scan .sc-gaps li.bad{color:#FF8A80;font-weight:600;}#scan .sc-gaps li.ok{color:#9FE0B0;}" +
  "#scan .sc-row2{display:flex;gap:6px;flex-wrap:wrap;margin:8px 0 0;}" +
  "#scan .sc-shots{align-items:center;gap:6px;}#scan .sc-shots .sc-mini-l{margin-right:2px;}" +
  "#scan .sc-rk{margin:0 0 8px;}#scan .sc-rk .sc-mini[aria-pressed=true],#scan [data-sc=crown][aria-pressed=true]{background:#2F6BD6;border-color:#2F6BD6;color:#fff;}" +
  "#scan .sc-crown{font-size:12.5px;line-height:1.5;margin:6px 0 0;color:#F8BBD0;}#scan .sc-crown:empty{display:none;}" +
  "#scan .sc-mini:disabled{opacity:.45;cursor:default;}" +
  "#scan dl{margin:0;display:grid;grid-template-columns:1fr auto;gap:4px 10px;font-size:12.5px;}#scan dt{color:#C9D6EA;}#scan dd{margin:0;font-family:var(--mono,monospace);text-align:right;white-space:nowrap;}#scan .sc-tag{display:block;font-family:var(--sans,sans-serif);font-size:11px;color:#9FE0B0;}" +
  "#scan .sc-warn{margin:12px 0 0;padding-left:18px;color:#FFD27A;font-size:12.5px;}" +
  "@media (max-width:1100px){#scan .sc-grid{grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-template-areas:'ax se' 'pa pa' 'me me';}}" +
  "@media print{#scan{display:none !important;}}";
