/* ==========================================================================
   Implant tool — CBCT viewer core.  oralsurgeryassess.com/implant/
   Developed by Aiden McCann.

   Turns a folder of DICOM files, or one multi-frame file, into a volume in
   millimetres, and cuts planes through it. Nothing else. It does not read the scan for you: no thresholds,
   no nerve tracing, no bone detection. Every measurement is two points the
   clinician placed.

   Deliberately:
   - runs entirely in the page. The files are read from the clinician's own
     disk with the File API and never leave the browser;
   - reads NO identifying tag. Patient name, ID, birth date and the rest are
     never parsed into anything this module returns, so nothing downstream can
     display them by accident;
   - takes geometry only from ImagePositionPatient, ImageOrientationPatient and
     PixelSpacing (per frame, or shared, in a multi-frame file). SliceThickness is not slice spacing and is ignored; file
     order and InstanceNumber are not spatial order and are ignored.

   Works in the browser and in Node (tests). dicomParser and the lossless JPEG
   decoder are passed in, so the module has no import to resolve.
   ========================================================================== */

// Transfer syntaxes this viewer reads. Anything else is set aside with a
// reason, rather than drawn as noise.
var UNCOMPRESSED_TS = {
  "1.2.840.10008.1.2": "Implicit VR Little Endian",
  "1.2.840.10008.1.2.1": "Explicit VR Little Endian"
};
// Lossless JPEG (ITU T.81 process 14). Carestream CS 8100 3D exports this by
// default. Lossless: the decoded values are exactly the scanner's.
var LOSSLESS_TS = {
  "1.2.840.10008.1.2.4.57": "JPEG Lossless, Non-Hierarchical (Process 14)",
  "1.2.840.10008.1.2.4.70": "JPEG Lossless, Non-Hierarchical, First-Order Prediction"
};
var IMPLICIT_LE = "1.2.840.10008.1.2";
var BIG_ENDIAN = "1.2.840.10008.1.2.2";

function num(ds, tag, i) {
  var s = ds.string(tag);
  if (s === undefined || s === "") return null;
  var parts = s.split("\\");
  var v = parseFloat(parts[i || 0]);
  return isFinite(v) ? v : null;
}
function nums(ds, tag) {
  var s = ds.string(tag);
  if (!s) return null;
  var out = s.split("\\").map(parseFloat);
  return out.every(isFinite) ? out : null;
}
function cross(a, b) { return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]; }
function dot(a, b) { return a[0]*b[0] + a[1]*b[1] + a[2]*b[2]; }
function sub(a, b) { return [a[0]-b[0], a[1]-b[1], a[2]-b[2]]; }
function len(a) { return Math.sqrt(dot(a, a)); }
function unit(a) { var l = len(a); return l > 0 && isFinite(l) ? [a[0]/l, a[1]/l, a[2]/l] : null; }

export class ScanError extends Error {}

// Why a file was set aside, in words for the clinician. The first reason that
// accounts for the files is what they are told if nothing usable is left.
var SKIP = {
  notDicom: "not DICOM files",
  noImage: "DICOM files without an image (a directory or report)",
  compressed: "compressed in a format this viewer does not read (it reads uncompressed and lossless JPEG only)",
  format: "images in a format other than 16-bit greyscale (a thumbnail, a colour preview)",
  noGeometry: "images without position and spacing information",
  badScale: "images whose rescale values are not usable",
  frames: "images whose frame count could not be read",
  bigEndian: "written in big-endian form, which this viewer does not read"
};

function hasDicmPrefix(bytes) {
  return bytes.length >= 132 && bytes[128] === 0x44 && bytes[129] === 0x49 && bytes[130] === 0x43 && bytes[131] === 0x4d;
}

function parse(bytes, dicomParser, label) {
  try { return dicomParser.parseDicom(bytes); }
  catch (e) {
    // A big-endian file parses as far as its header and then fails. Reading
    // that header back means the clinician is told the real reason rather
    // than "not DICOM files".
    try {
      var head = dicomParser.readPart10Header(bytes);
      if (head && (head.string("x00020010") || "").replace(/\0/g, "").trim() === BIG_ENDIAN) return BIG_ENDIAN;
    } catch (e3) { /* not a part-10 file either */ }
    // It says it is DICOM (the "DICM" prefix after the preamble) but cannot be
    // read to the end: a copy cut short, or a damaged file. Setting it aside as
    // "not part of the scan" would load the rest without it, one slice short
    // at the top or bottom of the stack, so the whole load stops here.
    if (hasDicmPrefix(bytes)) {
      throw new ScanError(label + " is incomplete or damaged: it starts as a DICOM file but could not be read to the end. " +
        "Copy or export the scan again.");
    }
    // Some exports write bare datasets with no 128-byte preamble and no DICM
    // prefix. Those are almost always implicit little endian.
    // Anything parses as *something* this way, so only trust it if it holds a
    // tag every image slice has: the SOP class, the modality, or the rows.
    try {
      var ds = dicomParser.parseDicom(bytes, { TransferSyntaxUID: IMPLICIT_LE });
      var e = ds.elements;
      return e.x00080016 || e.x00080060 || e.x00280010 ? ds : null;
    } catch (e2) { return null; }
  }
}

// Enhanced multi-frame files (one file holding the whole scan) keep geometry in
// functional groups: per frame first, then shared by all frames. Older files
// keep it at the top level. Returns the dataset that holds `tag` for frame f.
var PER_FRAME = "x52009230", SHARED = "x52009229";
function places(ds, f, seqTag) {
  var out = [], pf = ds.elements[PER_FRAME], sh = ds.elements[SHARED];
  var from = function (holderDs) {
    if (!holderDs) return;
    var seq = holderDs.elements[seqTag];
    if (seq && seq.items) for (var k = 0; k < seq.items.length; k++) if (seq.items[k].dataSet) out.push(seq.items[k].dataSet);
  };
  if (pf && pf.items && pf.items[f]) from(pf.items[f].dataSet);
  if (sh && sh.items && sh.items[0]) from(sh.items[0].dataSet);
  out.push(ds);
  return out;
}
/* The first place whose value actually reads as a number. A tag that is present
   but blank (space padding, which some exports write instead of a zero-length
   tag) must fall through to the next place, not swallow it: a blank per-frame
   rescale used to hide the shared one and shift the whole volume by 1000 HU. */
function numsAt(ds, f, seqTag, tag) {
  var list = places(ds, f, seqTag);
  for (var i = 0; i < list.length; i++) { var v = nums(list[i], tag); if (v) return v; }
  return null;
}
function numAt(ds, f, seqTag, tag) {
  var list = places(ds, f, seqTag);
  for (var i = 0; i < list.length; i++) { var v = num(list[i], tag); if (v !== null) return v; }
  return null;
}

/* Which fragments hold which frame. A frame may be split across fragments, but
   a fragment never spans two frames, so a fragment that opens with the JPEG
   start marker (FF D8) opens a frame. Reading it that way rather than from the
   offset table matters: dicom-parser only finds a boundary when the end marker
   sits in the last three bytes of a fragment, so a couple of padding bytes
   after it made a perfectly good scan fail as "damaged". */
function frameBytes(ds, pixel, f, nFrames, dicomParser) {
  var frags = pixel.fragments || [];
  if (nFrames === 1) return dicomParser.readEncapsulatedPixelDataFromFragments(ds, pixel, 0, frags.length);
  if (frags.length === nFrames) return dicomParser.readEncapsulatedPixelDataFromFragments(ds, pixel, f, 1);
  // Group the fragments into frames by the start marker each one opens with.
  var raw = ds.byteArray, runs = [];
  for (var i = 0; i < frags.length; i++) {
    var off = frags[i].position;
    if (!runs.length || (raw[off] === 0xff && raw[off + 1] === 0xd8)) runs.push({ start: i, count: 1 });
    else runs[runs.length - 1].count++;
  }
  if (runs.length === nFrames) return dicomParser.readEncapsulatedPixelDataFromFragments(ds, pixel, runs[f].start, runs[f].count);
  var bot = pixel.basicOffsetTable && pixel.basicOffsetTable.length ? pixel.basicOffsetTable
    : dicomParser.createJPEGBasicOffsetTable(ds, pixel);
  if (bot.length !== nFrames) throw new ScanError("The compressed image data does not match the number of slices. The export may be damaged.");
  return dicomParser.readEncapsulatedImageFrame(ds, pixel, f, bot);
}

/* One file -> the slices it holds (one, or every frame of a multi-frame file),
   or { skip: reason } if it holds nothing this viewer can use. A stray
   thumbnail or report in the folder is set aside, never fatal.
   Pixels are not decoded here: each slice carries a pixels() function, called
   once while the volume is filled, so a large compressed scan is never held
   decoded twice. */
function readFile(buffer, dicomParser, Lossless, label) {
  var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  var ds = parse(bytes, dicomParser, label);
  if (ds === BIG_ENDIAN) return { skip: "bigEndian" };
  if (!ds) return { skip: "notDicom" };

  var pixel = ds.elements.x7fe00010;
  if (!pixel) return { skip: "noImage" };

  var ts = (ds.string("x00020010") || "").replace(/\0/g, "").trim();
  if (ts === BIG_ENDIAN) return { skip: "bigEndian" };
  var lossless = !!LOSSLESS_TS[ts];
  if (ts && !UNCOMPRESSED_TS[ts] && !(lossless && Lossless)) return { skip: "compressed" };
  if (lossless && !pixel.encapsulatedPixelData) return { skip: "compressed" };
  var bits = ds.uint16("x00280100"), samples = ds.uint16("x00280002") || 1;
  if (bits !== 16 || samples !== 1) return { skip: "format" };

  var rows = ds.uint16("x00280010"), cols = ds.uint16("x00280011");
  var framesTag = (ds.string("x00280008") || "").replace(/\0/g, "").trim();
  var nFrames = framesTag === "" ? 1 : parseInt(framesTag, 10);
  // Present but unreadable: loading frame 1 of 173 and calling it the scan is
  // worse than saying so.
  if (!(nFrames >= 1)) return { skip: "frames" };
  var signed = ds.uint16("x00280103") === 1;
  // BitsStored: how many of the 16 bits hold the value. A 12-bit scan keeps
  // its sign in bit 11, not bit 15, and may carry anything in the bits above.
  // Missing or out of range is read as all 16.
  var stored = ds.uint16("x00280101");
  if (!(stored >= 1 && stored <= 16)) stored = 16;
  var n = rows * cols;
  if (!(n > 0)) return { skip: "format" };
  if (!lossless && pixel.length < n * 2 * nFrames) throw new ScanError("A slice is shorter than its own header says. The export may be incomplete.");
  // Several frames with no per-frame position cannot be placed in space.
  if (nFrames > 1 && !(ds.elements[PER_FRAME] && ds.elements[PER_FRAME].items && ds.elements[PER_FRAME].items.length === nFrames)) return { skip: "noGeometry" };

  var series = (ds.string("x0020000e") || "").trim(), slices = [];
  for (var f = 0; f < nFrames; f++) {
    var ipp = numsAt(ds, f, "x00209113", "x00200032");
    var iop = numsAt(ds, f, "x00209116", "x00200037");
    var ps = numsAt(ds, f, "x00289110", "x00280030");
    if (!ipp || ipp.length !== 3 || !iop || iop.length !== 6 || !ps || ps.length < 2) return { skip: "noGeometry" };
    var row = unit(iop.slice(0, 3)), col = unit(iop.slice(3, 6));
    if (!row || !col || !(ps[0] > 0) || !(ps[1] > 0)) return { skip: "noGeometry" };
    var slope = numAt(ds, f, "x00289145", "x00281053"); if (slope === null) slope = 1;
    var intercept = numAt(ds, f, "x00289145", "x00281052"); if (intercept === null) intercept = 0;
    // A slope of zero flattens the scan to one grey; a negative one inverts it.
    // Either means the file is wrong, and neither should be drawn as a scan.
    if (!(slope > 0) || !isFinite(intercept)) return { skip: "badScale" };
    slices.push({
      series: series, rows: rows, cols: cols, ipp: ipp, row: row, col: col,
      // DICOM PixelSpacing is [between rows, between columns].
      rowSpacing: ps[0], colSpacing: ps[1],
      slope: slope, intercept: intercept, signed: signed, stored: stored,
      pixels: lossless ? decodeFrame.bind(null, ds, pixel, f, nFrames, rows, cols, signed, dicomParser, Lossless)
        : viewFrame.bind(null, bytes, pixel, f, n, signed)
    });
  }
  return { slices: slices };
}

// Uncompressed: a view into the file's own bytes, not a copy. An odd offset
// cannot be viewed as 16-bit, so that one case copies.
function viewFrame(bytes, pixel, f, n, signed) {
  var off = bytes.byteOffset + pixel.dataOffset + f * n * 2, T = signed ? Int16Array : Uint16Array;
  return off % 2 === 0 ? new T(bytes.buffer, off, n) : new T(bytes.buffer.slice(off, off + n * 2));
}

/* The decoder reads a few bytes ahead, and if the end-of-image marker falls
   inside that lookahead it stops before writing the last pixel or two (found
   by the tests: a slice ending in a run of equal values lost its corner).
   Four bytes of fill bits (0xFF, stuffed as 0xFF 0x00: the 1-bits T.81 uses
   for padding) are put before the marker, so the marker is always further
   away than the lookahead. Nothing after the last pixel is ever decoded, so
   the padding cannot change a value.

   The marker is found by reading forward from the start-of-scan header, not
   backwards from the end of the data: inside entropy-coded data every 0xFF is
   stuffed as FF 00, so the first FF D9 after the scan header is the real end,
   while anything after it (a vendor trailer, a second copy of the marker) is
   not. Searching backwards put the padding after the real marker, which did
   nothing at all. */
function padBeforeEnd(jpeg) {
  var end = -1;
  for (var i = 2; i + 3 < jpeg.length && jpeg[i] === 0xff; ) {
    var m = jpeg[i + 1];
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }  // no length of their own
    var segEnd = i + 2 + ((jpeg[i + 2] << 8) | jpeg[i + 3]);
    if (m === 0xda) {                       // start of scan: entropy data follows
      for (var j = segEnd; j + 1 < jpeg.length; j++) {
        if (jpeg[j] === 0xff && jpeg[j + 1] === 0xd9) { end = j; break; }
      }
      break;
    }
    i = segEnd;
  }
  if (end < 0) {                            // no scan header, or no marker: leave it alone
    for (var k = jpeg.length - 2; k >= 0; k--) if (jpeg[k] === 0xff && jpeg[k + 1] === 0xd9) { end = k; break; }
  }
  if (end < 0) end = jpeg.length;
  var out = new Uint8Array(jpeg.length + 8);
  out.set(jpeg.subarray(0, end), 0);
  for (var q = 0; q < 4; q++) { out[end + 2 * q] = 0xff; out[end + 2 * q + 1] = 0; }
  out.set(jpeg.subarray(end), end + 8);
  return out;
}

function decodeFrame(ds, pixel, f, nFrames, rows, cols, signed, dicomParser, Lossless) {
  var out;
  try {
    var jpeg = padBeforeEnd(frameBytes(ds, pixel, f, nFrames, dicomParser));
    var dec = new Lossless();
    out = dec.decode(jpeg.buffer, jpeg.byteOffset, jpeg.length, 2);
    if (!out || out.length !== rows * cols || dec.xDim !== cols || dec.yDim !== rows) throw new Error("size");
  } catch (e) {
    if (e instanceof ScanError) throw e;
    throw new ScanError("Slice " + (f + 1) + " could not be decompressed. The export may be damaged; export it again.");
  }
  return signed ? new Int16Array(out.buffer, out.byteOffset, out.length) : out;
}

/* Many files, or one multi-frame file -> one volume.
   Lossless is the lossless-JPEG decoder class; without it, compressed files
   are set aside with a reason.
   names (optional): the file names, in the same order, so a damaged file can
   be named; without them it is named by its place in the list.
   Returns { nx, ny, nz, spacing:[sx,sy,sz], origin, xDir, yDir, zDir, hu, warnings, skipped }.
   hu is an Int16Array of Hounsfield-like units, index = x + nx*(y + ny*z).
   16-bit, not 32: a large-field dental CBCT (800 x 800 x 600) is 0.77 GB this
   way and would be twice that as floats, on top of the files themselves. */
/* The largest volume the viewer will build: 800 x 800 x 800 voxels, 1 GB as
   16-bit. The large-field dental CBCT this was sized for (800 x 800 x 600) fits;
   a header claiming more than this is refused with a reason rather than left to
   exhaust the browser's memory. */
var MAX_VOXELS = 800 * 800 * 800, MAX_VOXELS_TEXT = "800 x 800 x 800";

export function loadSeries(buffers, dicomParser, Lossless, names) {
  var slices = [], skipped = {};
  for (var i = 0; i < buffers.length; i++) {
    var label = names && typeof names[i] === "string" && names[i] ? "The file \"" + names[i] + "\""
      : "File " + (i + 1) + " of " + buffers.length;
    var s = readFile(buffers[i], dicomParser, Lossless, label);
    if (s.skip) { skipped[s.skip] = (skipped[s.skip] || 0) + 1; continue; }
    Array.prototype.push.apply(slices, s.slices);
  }
  var skippedTotal = Object.keys(skipped).reduce(function (a, k) { return a + skipped[k]; }, 0);
  if (!slices.length) {
    var why = Object.keys(skipped).sort(function (a, b) { return skipped[b] - skipped[a]; })[0];
    throw new ScanError("No usable CBCT slices were found" + (why ? ": the files are " + SKIP[why] + "." : "."));
  }

  var warnings = [];
  if (skippedTotal) warnings.push(skippedTotal + " file" + (skippedTotal === 1 ? " was" : "s were") + " set aside as not part of the scan.");
  // Several series in one folder: take the one with the most slices, and say so.
  var bySeries = {};
  slices.forEach(function (s) { (bySeries[s.series] = bySeries[s.series] || []).push(s); });
  var keys = Object.keys(bySeries);
  if (keys.length > 1) {
    // Ties broken by name, not by the order the browser handed over the files,
    // so the same folder always loads the same series.
    keys.sort(function (a, b) { return (bySeries[b].length - bySeries[a].length) || (a < b ? -1 : a > b ? 1 : 0); });
    warnings.push("The folder held " + keys.length + " series; the largest (" + bySeries[keys[0]].length + " slices) was loaded.");
  }
  slices = bySeries[keys[0]];
  if (slices.length < 2) throw new ScanError("Only one slice was found. A CBCT needs the whole series.");

  var first = slices[0];   // reference for the per-slice checks; reset to the bottom slice after the sort
  var xDir = first.row, yDir = first.col, zDir = unit(cross(xDir, yDir));
  if (!zDir || Math.abs(dot(xDir, yDir)) > 1e-3) throw new ScanError("The slice orientation in this scan is not valid.");
  slices.forEach(function (s) {
    if (s.rows !== first.rows || s.cols !== first.cols) throw new ScanError("Slices in this series are different sizes.");
    // Normalised first, so slices written to three decimals still compare
    // equal to each other; what is left is real disagreement between slices.
    // 1e-6 is 0.08 degrees, which puts a voxel 80 mm out from the centre at
    // most 0.11 mm from where it belongs. The old 1e-3 allowed 2.6 degrees,
    // which is 3.6 mm out there: a whole implant diameter.
    if (dot(s.row, xDir) < 1 - 1e-6 || dot(s.col, yDir) < 1 - 1e-6)
      throw new ScanError("Slices in this series are tilted differently from each other.");
    if (Math.abs(s.rowSpacing - first.rowSpacing) > 1e-4 || Math.abs(s.colSpacing - first.colSpacing) > 1e-4)
      throw new ScanError("Slices in this series have different pixel spacing.");
  });

  // Spatial order, from position along the slice normal. Never file order.
  slices.forEach(function (s) { s.d = dot(s.ipp, zDir); });
  slices.sort(function (a, b) { return a.d - b.d; });
  // From here on, "first" means the slice at the bottom of the stack. Before
  // the sort it meant whichever file or frame happened to come first, which
  // silently disabled the shear check below on any export written top-down.
  first = slices[0];

  var gaps = [];
  for (var k = 1; k < slices.length; k++) gaps.push(slices[k].d - slices[k - 1].d);
  var sz = gaps.reduce(function (a, b) { return a + b; }, 0) / gaps.length;
  if (!(sz > 0)) throw new ScanError("Two slices share a position; the series is duplicated or corrupt.");
  var worst = Math.max.apply(null, gaps.map(function (g) { return Math.abs(g - sz); }));
  if (worst > sz * 0.05) {
    throw new ScanError("Slice spacing is uneven (from " + Math.min.apply(null, gaps).toFixed(3) + " to " +
      Math.max.apply(null, gaps).toFixed(3) + " mm). Measurements would not be reliable, so this scan was not loaded.");
  }
  // Each slice must sit straight on top of the last. A sheared stack (a tilted
  // gantry, a reformatted series) keeps even spacing along the normal while
  // drifting sideways, and every vertical measurement would come out short.
  var last = slices[slices.length - 1], drift = sub(last.ipp, first.ipp);
  var along = dot(drift, zDir), sideways = len(sub(drift, [zDir[0]*along, zDir[1]*along, zDir[2]*along]));
  if (sideways > Math.min(first.rowSpacing, first.colSpacing) / 2) {
    throw new ScanError("The slices are offset sideways from one another (a tilted or sheared series). " +
      "Measurements would not be reliable, so this scan was not loaded. Export it again as a straight axial series.");
  }

  var nx = first.cols, ny = first.rows, nz = slices.length;
  if (nx * ny * nz > MAX_VOXELS) {
    throw new ScanError("This scan is too large for the viewer (" + nx + " x " + ny + " x " + nz + " voxels; the limit is " +
      MAX_VOXELS_TEXT + "). Export a smaller field of view, or at a coarser voxel size.");
  }
  var hu;
  try { hu = new Int16Array(nx * ny * nz); }
  catch (e) { throw new ScanError("There is not enough memory in this browser to open a scan this large (" + nx + " x " + ny + " x " + nz + " voxels)."); }
  var clipped = 0;
  slices.forEach(function (s, z) {
    var base = z * nx * ny, raw = s.pixels(), sl = s.slope, ic = s.intercept;
    // Only the low BitsStored bits are the value: keep those, and for signed
    // data carry the sign from the top stored bit (a 12-bit -700 arrives as
    // 3396 otherwise). 16-bit data is already right as read.
    var shift = 32 - s.stored, narrow = s.stored < 16, signed = s.signed;
    for (var p = 0; p < nx * ny; p++) {
      var r = raw[p];
      if (narrow) r = signed ? (r << shift) >> shift : (r << shift) >>> shift;
      var v = Math.round(r * sl + ic);
      if (v < -32768) { v = -32768; clipped++; } else if (v > 32767) { v = 32767; clipped++; }
      hu[base + p] = v;
    }
    s.pixels = null;   // the file's bytes are the caller's to drop now
  });
  if (clipped) {
    warnings.push(clipped + " voxel value" + (clipped === 1 ? " was" : "s were") + " outside the range the viewer holds " +
      "(-32768 to 32767) and " + (clipped === 1 ? "was" : "were") + " cut to the nearest end of it. The grey level at " +
      (clipped === 1 ? "that point is" : "those points is") + " not the scanner's value.");
  }

  return {
    nx: nx, ny: ny, nz: nz,
    // x steps along a row (between columns), y steps down a column (between rows)
    spacing: [first.colSpacing, first.rowSpacing, sz],
    origin: slices[0].ipp.slice(), xDir: xDir, yDir: yDir, zDir: zDir,
    hu: hu, warnings: warnings, skipped: skippedTotal
  };
}

/* Value at a point in patient millimetres, trilinear. Outside the scan -> air. */
export function sampleMm(vol, p) {
  var r = sub(p, vol.origin);
  var fx = dot(r, vol.xDir) / vol.spacing[0];
  var fy = dot(r, vol.yDir) / vol.spacing[1];
  var fz = dot(r, vol.zDir) / vol.spacing[2];
  return sampleVoxel(vol, fx, fy, fz);
}
export function sampleVoxel(vol, fx, fy, fz) {
  var nx = vol.nx, ny = vol.ny, nz = vol.nz;
  if (fx < 0 || fy < 0 || fz < 0 || fx > nx - 1 || fy > ny - 1 || fz > nz - 1) return -1000;
  var x0 = Math.floor(fx), y0 = Math.floor(fy), z0 = Math.floor(fz);
  var x1 = Math.min(x0 + 1, nx - 1), y1 = Math.min(y0 + 1, ny - 1), z1 = Math.min(z0 + 1, nz - 1);
  var tx = fx - x0, ty = fy - y0, tz = fz - z0, h = vol.hu, sxy = nx * ny;
  var c00 = h[x0 + nx*y0 + sxy*z0] * (1-tx) + h[x1 + nx*y0 + sxy*z0] * tx;
  var c10 = h[x0 + nx*y1 + sxy*z0] * (1-tx) + h[x1 + nx*y1 + sxy*z0] * tx;
  var c01 = h[x0 + nx*y0 + sxy*z1] * (1-tx) + h[x1 + nx*y0 + sxy*z1] * tx;
  var c11 = h[x0 + nx*y1 + sxy*z1] * (1-tx) + h[x1 + nx*y1 + sxy*z1] * tx;
  return (c00 * (1-ty) + c10 * ty) * (1-tz) + (c01 * (1-ty) + c11 * ty) * tz;
}

/* A plane through the volume, as an image with square pixels of `step` mm.
   centre: patient mm. u: direction of image columns (left to right). v:
   direction of image rows (bottom to top, so "up" on screen is +v). */
export function reslice(vol, centre, u, v, widthMm, heightMm, step) {
  u = unit(u); v = unit(v);
  if (!u || !v || Math.abs(dot(u, v)) > 1e-6) throw new ScanError("reslice: u and v must be non-zero and perpendicular");
  if (!(step > 0) || !(widthMm > 0) || !(heightMm > 0)) throw new ScanError("reslice: size and step must be positive");
  var w = Math.round(widthMm / step), h = Math.round(heightMm / step);
  var data = new Float32Array(w * h);
  for (var j = 0; j < h; j++) {
    var dv = (h / 2 - j - 0.5) * step;               // row 0 is the top of the image
    for (var i = 0; i < w; i++) {
      var du = (i - w / 2 + 0.5) * step;
      data[i + w * j] = sampleMm(vol, [
        centre[0] + u[0]*du + v[0]*dv,
        centre[1] + u[1]*du + v[1]*dv,
        centre[2] + u[2]*du + v[2]*dv]);
    }
  }
  return { w: w, h: h, step: step, centre: centre, u: u, v: v, data: data };
}

/* Pixel (i, j) on a resliced image -> patient mm. The ruler converts both ends
   this way and measures in 3D, so the distance never depends on screen zoom. */
export function imageToMm(img, i, j) {
  var du = (i - img.w / 2 + 0.5) * img.step, dv = (img.h / 2 - j - 0.5) * img.step;
  return [
    img.centre[0] + img.u[0]*du + img.v[0]*dv,
    img.centre[1] + img.u[1]*du + img.v[1]*dv,
    img.centre[2] + img.u[2]*du + img.v[2]*dv];
}
export function distanceMm(a, b) { return len(sub(a, b)); }

/* The cross-section for implant planning: perpendicular to the arch at a
   point. `along` is the arch direction at that point (from two clicks on the
   axial view), in patient mm. The section's columns run buccal-lingual and its
   rows run up the patient's z. */
export function crossSection(vol, point, along, widthMm, heightMm, step) {
  // Up is the patient's up (+z, towards the head), whichever way the slices
  // were stacked. A stack that is not axial has no "up" along its normal, and
  // its sections would come out sideways, so it is refused.
  var zz = vol.zDir[2];
  if (!(Math.abs(zz) >= 0.9)) {
    throw new ScanError("This scan's slices are not axial, so cross-sections cannot be cut from it. Export it again as an axial series.");
  }
  var up = vol.zDir.map(function (c) { return (zz > 0 ? c : -c) || 0; });
  // remove any vertical component from the arch direction, then turn it 90 degrees in the axial plane
  var a = unit(sub(along, [up[0]*dot(along, up), up[1]*dot(along, up), up[2]*dot(along, up)]));
  // Two clicks on the same spot, or a direction straight up and down, give no
  // arch direction at all. Say so, rather than draw a black image and a NaN ruler.
  if (!a) throw new ScanError("Pick two different points along the arch to set its direction.");
  return reslice(vol, point, cross(up, a), up, widthMm, heightMm, step);
}

/* Window/level to 8-bit grey, for a canvas. */
export function toGrey(img, level, width) {
  var out = new Uint8ClampedArray(img.w * img.h * 4), lo = level - width / 2;
  for (var p = 0; p < img.w * img.h; p++) {
    var g = Math.max(0, Math.min(255, ((img.data[p] - lo) / width) * 255));
    out[p*4] = out[p*4+1] = out[p*4+2] = g; out[p*4+3] = 255;
  }
  return out;
}

/* ==========================================================================
   Planning views: the scan's frame, the arch, the panoramic, sections along
   the arch, and the clinician's canal trace.

   The same rule holds here as above: nothing reads the scan. The arch is the
   points the clinician clicked, the canal is the points the clinician clicked,
   and every measurement is still two points the clinician placed. These
   functions only decide where the planes go and convert between screen pixels
   and patient millimetres.

   Pixel convention, shared with reslice() and imageToMm(): pixel (i, j) has
   its centre at integer i, j. A click at canvas position (x, y), in image
   pixels, is the fractional pixel (x - 0.5, y - 0.5).
   ========================================================================== */
function add(a, b) { return [a[0]+b[0], a[1]+b[1], a[2]+b[2]]; }
function scale(a, k) { return [a[0]*k, a[1]*k, a[2]*k]; }

var NOT_AXIAL = "This scan's slices are not axial, so the planning views cannot be cut from it. Export it again as an axial series.";

/* The scan's planning frame. `up` is the patient's up (towards the head). The
   axial view is drawn in the radiological convention, whatever order the
   scanner stored the rows and columns in: the patient's left on the right of
   the screen (`u`, DICOM +x) and anterior at the top (`v`, DICOM -y).
   (u, v, up) are orthonormal, so a point is u*a + v*b + up*h. */
export function scanFrame(vol) {
  var zz = vol.zDir[2];
  if (!(Math.abs(zz) >= 0.9)) throw new ScanError(NOT_AXIAL);
  var up = vol.zDir.map(function (c) { return (zz > 0 ? c : -c) || 0; });
  var u = unit(sub([1, 0, 0], scale(up, up[0])));
  var v = cross(u, up);
  var e = [(vol.nx - 1) * vol.spacing[0], (vol.ny - 1) * vol.spacing[1], (vol.nz - 1) * vol.spacing[2]];
  var r = { u: [Infinity, -Infinity], v: [Infinity, -Infinity], h: [Infinity, -Infinity] };
  for (var c = 0; c < 8; c++) {
    var p = add(add(add(vol.origin, scale(vol.xDir, c & 1 ? e[0] : 0)), scale(vol.yDir, c & 2 ? e[1] : 0)), scale(vol.zDir, c & 4 ? e[2] : 0));
    [["u", u], ["v", v], ["h", up]].forEach(function (ax) {
      var d = dot(p, ax[1]);
      r[ax[0]][0] = Math.min(r[ax[0]][0], d); r[ax[0]][1] = Math.max(r[ax[0]][1], d);
    });
  }
  return {
    up: up, u: u, v: v,
    uMin: r.u[0], uMax: r.u[1], vMin: r.v[0], vMax: r.v[1], hMin: r.h[0], hMax: r.h[1],
    inPlane: Math.min(vol.spacing[0], vol.spacing[1]),
    // the height of one slice, for the slice slider
    hStep: vol.spacing[2] * Math.abs(zz)
  };
}
function toPatient(f, a, b, h) { return add(add(scale(f.u, a), scale(f.v, b)), scale(f.up, h)); }

/* The axial view at height h (patient mm along `up`), the whole field of view,
   at most maxPx pixels across. */
export function axialSlice(vol, f, h, maxPx) {
  var W = f.uMax - f.uMin, H = f.vMax - f.vMin;
  if (!(W > 0) || !(H > 0)) throw new ScanError("This scan has no width to draw.");
  var step = Math.max(f.inPlane, Math.max(W, H) / (maxPx || 700));
  var img = reslice(vol, toPatient(f, (f.uMin + f.uMax) / 2, (f.vMin + f.vMax) / 2, h), f.u, f.v, W, H, step);
  img.kind = "axial"; img.height = h;
  return img;
}

/* Patient mm -> fractional pixel on any resliced image, and how far the point
   lies off the image's plane. The inverse of imageToMm(). */
export function mmToImage(img, p) {
  var d = sub(p, img.centre);
  return {
    i: dot(d, img.u) / img.step + img.w / 2 - 0.5,
    j: img.h / 2 - 0.5 - dot(d, img.v) / img.step,
    off: dot(d, cross(img.u, img.v))
  };
}

/* Centripetal Catmull-Rom through points of any dimension, `per` samples per
   span. It passes through every point and does not loop or overshoot between
   close ones. The ends: a point beyond each end continues the curve through
   the last three points (a straight line if there are only two). A plain
   reflection straightens the last span, and a section there would cut the
   ridge obliquely and read it wider than it is. */
function spline(P, per) {
  var m = P.length, dim = P[0].length;
  var lin = function (a, b, w) { var o = []; for (var d = 0; d < dim; d++) o.push(a[d] + (b[d] - a[d]) * w); return o; };
  var dist = function (a, b) { var t = 0; for (var d = 0; d < dim; d++) t += (b[d] - a[d]) * (b[d] - a[d]); return Math.sqrt(t); };
  var beyond = function (a, b, c) {
    var o = []; for (var d = 0; d < dim; d++) o.push(c ? 3*a[d] - 3*b[d] + c[d] : 2*a[d] - b[d]); return o;
  };
  var ext = [beyond(P[0], P[1], P[2])].concat(P, [beyond(P[m-1], P[m-2], P[m-3])]);
  var out = [P[0].slice()];
  for (var k = 1; k < ext.length - 2; k++) {
    var p0 = ext[k-1], p1 = ext[k], p2 = ext[k+1], p3 = ext[k+2];
    var t0 = 0, t1 = t0 + Math.max(Math.sqrt(dist(p0, p1)), 1e-6), t2 = t1 + Math.max(Math.sqrt(dist(p1, p2)), 1e-6),
        t3 = t2 + Math.max(Math.sqrt(dist(p2, p3)), 1e-6);
    for (var n = 1; n <= per; n++) {
      var t = t1 + (t2 - t1) * n / per;
      var A1 = lin(p0, p1, (t - t0) / (t1 - t0)), A2 = lin(p1, p2, (t - t1) / (t2 - t1)), A3 = lin(p2, p3, (t - t2) / (t3 - t2));
      var B1 = lin(A1, A2, (t - t0) / (t2 - t0)), B2 = lin(A2, A3, (t - t1) / (t3 - t1));
      out.push(lin(B1, B2, (t - t1) / (t2 - t1)));
    }
  }
  return out;
}

/* The arch: a smooth curve through the points the clinician clicked on an
   axial slice, resampled every `step` mm along its length. It lies at the
   height of the first point. It always runs from the patient's right to the
   patient's left, whichever end the clinician started from, so the panoramic
   reads like a panoramic radiograph. Centripetal Catmull-Rom: it passes
   through every point, and does not loop or overshoot between close points. */
export function archCurve(f, points, step) {
  if (!(step > 0)) throw new ScanError("archCurve: step must be positive");
  var P = [];
  (points || []).forEach(function (p) {
    var q = [dot(p, f.u), dot(p, f.v)], last = P[P.length - 1];
    if (!last || Math.hypot(q[0] - last[0], q[1] - last[1]) >= 0.5) P.push(q);
  });
  if (P.length < 2) throw new ScanError("Place at least two points along the arch, apart from each other.");
  if (P[0][0] > P[P.length - 1][0]) P.reverse();
  var h0 = dot(points[0], f.up);

  var dense = spline(P, 200);
  // resample at equal arc length
  var cum = [0];
  for (var d = 1; d < dense.length; d++) cum.push(cum[d-1] + Math.hypot(dense[d][0]-dense[d-1][0], dense[d][1]-dense[d-1][1]));
  var length = cum[cum.length - 1], pts = [], seg = 1;
  for (var s = 0; s <= length + 1e-9; s += step) {
    while (seg < cum.length - 1 && cum[seg] < s) seg++;
    var span = cum[seg] - cum[seg-1], w = span > 0 ? (s - cum[seg-1]) / span : 0;
    pts.push([dense[seg-1][0] + (dense[seg][0]-dense[seg-1][0])*w, dense[seg-1][1] + (dense[seg][1]-dense[seg-1][1])*w]);
  }
  if (pts.length < 2) throw new ScanError("The arch is too short. Place the points further apart.");
  var tan = pts.map(function (p, i) {
    var a = pts[Math.max(0, i-1)], b = pts[Math.min(pts.length-1, i+1)], l = Math.hypot(b[0]-a[0], b[1]-a[1]);
    return [(b[0]-a[0])/l, (b[1]-a[1])/l];
  });
  return { frame: f, h0: h0, step: step, pts: pts, tan: tan, length: (pts.length - 1) * step, clicked: P };
}

/* Adds a clicked point to the arch's points where it belongs: in the place
   that lengthens the line through them least. A point beyond either end goes
   on that end; a point clicked later between two others goes between them,
   rather than on the end, where it would fold the curve back on itself.
   Returns a new array. */
export function archInsert(f, points, p) {
  var out = points.slice();
  if (out.length < 2) { out.push(p); return out; }
  var d = function (a, b) { return Math.hypot(dot(sub(a, b), f.u), dot(sub(a, b), f.v)); };
  var best = 0, cost = Infinity;
  for (var k = 0; k <= out.length; k++) {
    var c = k === 0 ? d(p, out[0]) : k === out.length ? d(out[k-1], p) : d(out[k-1], p) + d(p, out[k]) - d(out[k-1], out[k]);
    if (c < cost - 1e-9) { cost = c; best = k; }
  }
  out.splice(best, 0, p);
  return out;
}

/* Point and direction on the arch at arc length s (clamped to the arch). */
export function archAt(arch, s) {
  var fi = Math.max(0, Math.min(arch.pts.length - 1, s / arch.step));
  var i0 = Math.min(Math.floor(fi), arch.pts.length - 2), w = fi - i0;
  var a = arch.pts[i0], b = arch.pts[i0+1], ta = arch.tan[i0], tb = arch.tan[i0+1];
  var t = [ta[0]*(1-w) + tb[0]*w, ta[1]*(1-w) + tb[1]*w], l = Math.hypot(t[0], t[1]);
  return { p: [a[0]*(1-w) + b[0]*w, a[1]*(1-w) + b[1]*w], t: [t[0]/l, t[1]/l], s: fi * arch.step };
}

/* The arch at arc length s, as a point in patient mm at height h. */
export function archPointMm(arch, s, h) {
  var at = archAt(arch, s);
  return toPatient(arch.frame, at.p[0], at.p[1], h);
}

/* Which side of the arch is buccal. The normal [-t1, t0] falls on the same
   side of the curve all along it; `sign` turns it to face buccal, which is
   the convex side, away from the inside of the arch. On a nearly straight
   arch there is no convex side to go by: `sure` is false, the guess is
   anterior, and the clinician is asked to check it. */
export function buccalSide(arch) {
  var pts = arch.pts, n = pts.length, c = [0, 0];
  pts.forEach(function (p) { c[0] += p[0] / n; c[1] += p[1] / n; });
  var out = 0, ant = 0;
  pts.forEach(function (p, i) {
    var nr = [-arch.tan[i][1], arch.tan[i][0]];
    out += nr[0]*(p[0]-c[0]) + nr[1]*(p[1]-c[1]); ant += nr[1];
  });
  var a = pts[0], b = pts[n-1], ch = Math.hypot(b[0]-a[0], b[1]-a[1]), sag = 0;
  pts.forEach(function (p) {
    var d = ch > 0 ? Math.abs((b[0]-a[0])*(a[1]-p[1]) - (a[0]-p[0])*(b[1]-a[1])) / ch : Math.hypot(p[0]-a[0], p[1]-a[1]);
    sag = Math.max(sag, d);
  });
  if (sag >= 2) return { sign: out >= 0 ? 1 : -1, sure: true };
  return { sign: ant >= 0 ? 1 : -1, sure: false };
}

/* The panoramic: a curved surface standing on the arch, unrolled. Column i is
   the arch at s = i * step; rows run up the patient. `slabMm` averages a band
   that thick across the arch, as a panoramic radiograph does; 0 is the bare
   surface. A point clicked on it is taken on the arch line itself. */
export function panoramic(vol, arch, centreH, heightMm, slabMm) {
  var f = arch.frame, step = arch.step, w = arch.pts.length, h = Math.round(heightMm / step);
  if (!(h > 0)) throw new ScanError("panoramic: height must be positive");
  var ns = slabMm > 0 ? Math.max(2, Math.round(slabMm / 0.5)) + 1 : 1, offs = [];
  for (var k = 0; k < ns; k++) offs.push(ns === 1 ? 0 : -slabMm / 2 + slabMm * k / (ns - 1));
  var data = new Float32Array(w * h);
  for (var i = 0; i < w; i++) {
    var p = arch.pts[i], nr = [-arch.tan[i][1], arch.tan[i][0]];
    for (var j = 0; j < h; j++) {
      var hh = centreH + (h / 2 - j - 0.5) * step, acc = 0;
      for (var o = 0; o < ns; o++) acc += sampleMm(vol, toPatient(f, p[0] + nr[0]*offs[o], p[1] + nr[1]*offs[o], hh));
      data[i + w * j] = acc / ns;
    }
  }
  return { kind: "pano", w: w, h: h, step: step, data: data, arch: arch, centreH: centreH, slab: slabMm || 0 };
}
export function panoToMm(img, i, j) {
  var at = archAt(img.arch, i * img.step);
  return toPatient(img.arch.frame, at.p[0], at.p[1], img.centreH + (img.h / 2 - j - 0.5) * img.step);
}

/* Where a point lies relative to the arch: arc length s, the distance across
   the arch (`depth`, positive towards the normal [-t1, t0]), and its height. */
export function archParam(arch, p) {
  var f = arch.frame, q = [dot(p, f.u), dot(p, f.v)], P = arch.pts, best = 0, bd = Infinity;
  P.forEach(function (a, i) { var d = Math.hypot(q[0]-a[0], q[1]-a[1]); if (d < bd) { bd = d; best = i; } });
  // the nearest point on the two spans either side of the nearest sample
  var s = best * arch.step, sd = bd;
  [best - 1, best].forEach(function (k) {
    if (k < 0 || k >= P.length - 1) return;
    var a = P[k], b = P[k+1], ab = [b[0]-a[0], b[1]-a[1]], l2 = ab[0]*ab[0] + ab[1]*ab[1];
    var t = l2 > 0 ? Math.max(0, Math.min(1, ((q[0]-a[0])*ab[0] + (q[1]-a[1])*ab[1]) / l2)) : 0;
    var d = Math.hypot(q[0] - a[0] - ab[0]*t, q[1] - a[1] - ab[1]*t);
    if (d < sd) { sd = d; s = (k + t) * arch.step; }
  });
  var at = archAt(arch, s), r2 = [q[0]-at.p[0], q[1]-at.p[1]];
  return { s: s, depth: -at.t[1]*r2[0] + at.t[0]*r2[1], h: dot(p, f.up) };
}
/* The point at arc length s and height h, `depth` mm across the arch along
   the normal [-t1, t0]: the inverse of archParam. */
export function archOffsetMm(arch, s, h, depth) {
  var at = archAt(arch, s);
  return toPatient(arch.frame, at.p[0] - at.t[1] * depth, at.p[1] + at.t[0] * depth, h);
}

export function panoFromMm(img, p) {
  var q = archParam(img.arch, p);
  return { i: q.s / img.step, j: img.h / 2 - 0.5 - (q.h - img.centreH) / img.step, depth: q.depth };
}

/* The section across the arch at arc length s, buccal on the left. `side` is
   buccalSide(arch).sign, or its opposite once the clinician has swapped it.
   Columns run buccal to lingual; rows run up the patient. */
export function sectionAt(vol, arch, s, centreH, widthMm, heightMm, step, side, shiftMm) {
  var f = arch.frame, at = archAt(arch, s), sg = side < 0 ? -1 : 1;
  var buccal = unit(add(scale(f.u, -at.t[1] * sg), scale(f.v, at.t[0] * sg)));
  // shiftMm moves the window across the arch, lingually if positive: the same
  // plane, seen off-centre, which is what zooming in on one side needs.
  var centre = add(toPatient(f, at.p[0], at.p[1], centreH), scale(buccal, -(shiftMm || 0)));
  var img = reslice(vol, centre, scale(buccal, -1), f.up, widthMm, heightMm, step);
  img.kind = "section"; img.s = at.s; img.side = sg;
  return img;
}

/* Zooming a view about a point: the new window's centre, in the window's own
   offsets (across, up), so that the point under the cursor stays under it.
   (fx, fy) is where the cursor sits in the window, each -0.5 to 0.5 from the
   middle, x rightwards and y upwards; (pa, pu) the point's own offsets; W and
   H the new window's size in mm. */
export function zoomAbout(pa, pu, fx, fy, W, H) {
  return { across: pa - fx * W, up: pu - fy * H };
}

/* The canal as drawn: a smooth curve through the points the clinician placed,
   in order along the arch, sampled about every 0.25 mm. Between the points it
   is an estimate, and the screen says so. */
export function canalPath(arch, points) {
  var P = points.map(function (p) { return { p: p, s: archParam(arch, p).s }; })
    .sort(function (a, b) { return a.s - b.s; }).map(function (x) { return x.p; });
  var kept = [];
  P.forEach(function (p) { if (!kept.length || len(sub(p, kept[kept.length - 1])) >= 0.2) kept.push(p); });
  if (kept.length < 2) return kept.slice();
  var longest = 0;
  for (var k = 1; k < kept.length; k++) longest = Math.max(longest, len(sub(kept[k], kept[k-1])));
  return spline(kept, Math.max(4, Math.ceil(longest / 0.25)));
}

/* Where the clinician's canal trace crosses an image's plane: the crossing
   nearest the image centre that falls inside the image, or null. `points`
   is the path from canalPath(). */
export function canalCrossing(points, img) {
  var nrm = cross(img.u, img.v), best = null, bestD = Infinity;
  for (var k = 0; k < points.length - 1; k++) {
    var da = dot(sub(points[k], img.centre), nrm), db = dot(sub(points[k+1], img.centre), nrm);
    if (da === db || da * db > 0) continue;
    var t = da / (da - db), q = add(points[k], scale(sub(points[k+1], points[k]), t)), m = mmToImage(img, q);
    if (m.i < -0.5 || m.j < -0.5 || m.i > img.w - 0.5 || m.j > img.h - 0.5) continue;
    var dc = len(sub(q, img.centre));
    if (dc < bestD) { bestD = dc; best = { i: m.i, j: m.j, p: q }; }
  }
  return best;
}

/* A starting window for the grey scale, from the scan's own values: the 1st
   to the 99.5th centile. CBCT grey values are not calibrated Hounsfield
   units, so no fixed window suits every scanner. */
export function autoWindow(vol) {
  var hu = vol.hu, n = hu.length, k = Math.max(1, Math.floor(n / 200000)), s = [];
  for (var i = 0; i < n; i += k) s.push(hu[i]);
  s.sort(function (a, b) { return a - b; });
  var lo = s[Math.floor(s.length * 0.01)], hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.995))];
  if (!(hi > lo)) hi = lo + 1;
  return { level: (lo + hi) / 2, width: hi - lo };
}

/* Two grey presets, set from the scan's own values rather than from fixed
   Hounsfield units, since CBCT grey values are not calibrated and differ from
   one machine to another. Otsu's threshold on a sample of the voxels splits
   air from tissue (t1); a second, on the voxels above it, splits soft tissue
   from bone (t2). "Soft tissue" spreads the greys from air to just past t2,
   so mucosa shows against air and bone; "Bone" starts just below t2, so soft
   tissue goes dark and the cortex and trabeculae spread over the greys.
   Each is { lo, hi } in the scan's values. */
export function greyPresets(vol) {
  var hu = vol.hu, n = hu.length, k = Math.max(1, Math.floor(n / 200000)), s = [];
  for (var i = 0; i < n; i += k) s.push(hu[i]);
  s.sort(function (a, b) { return a - b; });
  var lo = s[Math.floor(s.length * 0.001)], hi = s[Math.min(s.length - 1, Math.floor(s.length * 0.999))], top = s[Math.min(s.length - 1, Math.floor(s.length * 0.995))];
  if (!(hi > lo)) return { soft: { lo: lo, hi: lo + 1 }, bone: { lo: lo, hi: lo + 1 } };
  var B = 512, h = new Float64Array(B), w = (hi - lo) / B;
  s.forEach(function (x) { if (x >= lo && x <= hi) h[Math.min(B - 1, Math.floor((x - lo) / w))]++; });
  function otsu(from) {
    var tot = 0, sum = 0, b;
    for (b = from; b < B; b++) { tot += h[b]; sum += b * h[b]; }
    var w0 = 0, s0 = 0, best = -1, at = from;
    for (b = from; b < B - 1; b++) {
      w0 += h[b]; s0 += b * h[b];
      var w1 = tot - w0;
      if (!w0 || !w1) continue;
      var d = s0 / w0 - (sum - s0) / w1, v = w0 * w1 * d * d;
      if (v > best) { best = v; at = b; }
    }
    return at + 1;
  }
  var b1 = otsu(0), b2 = otsu(b1), t1 = lo + b1 * w, t2 = lo + b2 * w;
  if (!(t2 > t1)) t2 = t1 + w;
  var span = t2 - t1;
  return {
    soft: { lo: t1 - 0.1 * span, hi: t2 + 0.2 * span },
    bone: { lo: t2 - 0.2 * span, hi: Math.max(top, t2 + span) }
  };
}

/* ---------- The planned implant ----------
   A cylinder the clinician places: platform centre `platform` (patient mm),
   unit `axis` pointing towards the apex, `diameter` and `length` in mm. The
   functions below only draw it on the views, with an optional clearance
   envelope around it. Nothing here measures the implant against the anatomy:
   the clinician does that with the ruler, and the form's checks run on the
   clinician's own measurements. */

/* The implant's outline on a section or axial-type plane, as a polygon in
   fractional pixels, or null where the plane misses it. Exact on the plane the
   implant was placed on (its axis lies in it) and on planes parallel to that;
   close enough on the slightly turned sections either side along a curve.
   `grow` = { side, apex } enlarges the cylinder by `side` mm all round and
   lengthens it by `apex` mm beyond the apex, for drawing a clearance envelope. */
export function implantOnImage(imp, img, grow) {
  var g = grow || {}, r = imp.diameter / 2 + (g.side || 0), L = imp.length + (g.apex || 0);
  var n = cross(img.u, img.v), an = dot(imp.axis, n);
  var ap = sub(imp.axis, scale(n, an)), apl = len(ap);
  if (apl < 1e-6) return null;              // axis square to the plane: not this function's case
  ap = scale(ap, 1 / apl);
  var perp = cross(n, ap), left = [], right = [], N = 60;
  for (var k = 0; k <= N; k++) {
    var t = L * k / N, c = add(imp.platform, scale(imp.axis, t));
    var e = dot(sub(c, img.centre), n);
    if (Math.abs(e) >= r) { if (left.length) break; else continue; }
    var w = Math.sqrt(r * r - e * e), q = sub(c, scale(n, e));
    var a = mmToImage(img, add(q, scale(perp, w))), b = mmToImage(img, sub(q, scale(perp, w)));
    left.push([a.i, a.j]); right.push([b.i, b.j]);
  }
  if (left.length < 2) return null;
  return left.concat(right.reverse());
}

/* On the panoramic: the axis traced along the unrolled arch, widened by the
   radius (plus `side` mm) along the arch, which is what the panoramic shows
   of a cylinder: its mesiodistal extent. */
export function implantOnPano(imp, img, grow) {
  var g = grow || {}, r = imp.diameter / 2 + (g.side || 0), L = imp.length + (g.apex || 0);
  var left = [], right = [], N = 40, cols = r / img.step;
  for (var k = 0; k <= N; k++) {
    var m = panoFromMm(img, add(imp.platform, scale(imp.axis, L * k / N)));
    left.push([m.i - cols, m.j]); right.push([m.i + cols, m.j]);
  }
  return left.concat(right.reverse());
}

/* On an axial slice: where the axis crosses the slice, and the ellipse the
   cylinder cuts there (a circle when the implant is upright), or null when the
   slice is above the platform or below the apex. */
export function implantOnAxial(imp, img, height, up) {
  var cosT = dot(imp.axis, up);              // negative: the axis points down
  if (Math.abs(cosT) < 0.2) return null;     // nearly horizontal: not a useful picture
  var t = (height - dot(imp.platform, up)) / cosT;
  if (t < 0 || t > imp.length) return null;
  var c = add(imp.platform, scale(imp.axis, t)), m = mmToImage(img, c), r = imp.diameter / 2 / img.step;
  var flat = sub(imp.axis, scale(up, cosT)), fl = len(flat);
  var rot = 0;
  if (fl > 1e-6) {
    var d = mmToImage(img, add(c, scale(flat, 1 / fl)));
    rot = Math.atan2(d.j - m.j, d.i - m.i);
  }
  return { i: m.i, j: m.j, rx: r / Math.abs(cosT), ry: r, rot: rot };
}

/* The implant's angle from the patient's vertical, in degrees. */
export function implantTilt(imp, up) {
  return Math.acos(Math.min(1, Math.abs(dot(imp.axis, up)))) * 180 / Math.PI;
}

/* The angle at v, in degrees, between the lines to a and to b: the reading of
   a three-point angle measurement. Null if either arm has no length. */
export function angleAt(a, v, b) {
  var p = sub(a, v), q = sub(b, v), lp = len(p), lq = len(q);
  if (!(lp > 0) || !(lq > 0)) return null;
  return Math.acos(Math.max(-1, Math.min(1, dot(p, q) / (lp * lq)))) * 180 / Math.PI;
}

/* The angle between two implants' long axes, in degrees, from 0 (parallel) to
   90: each axis is a line, whichever way along it it was given. */
export function axisAngle(a, b) {
  var c = Math.abs(dot(a, b)) / (len(a) * len(b));
  return Math.acos(Math.min(1, c)) * 180 / Math.PI;
}

/* The buccolingual angle between an implant's axis and a crown axis marked on
   a cross-section, measured in that section's plane: positive when the
   implant's coronal end, and so the screw channel of a straight implant,
   leans buccally of the crown axis. `u` points lingually across the section
   and `up` occlusally; both axes are taken pointing apically, whichever way
   they were given, so the order of the two crown points does not matter. */
export function crownAngle(implantAxis, crownDir, u, up) {
  var down = scale(up, -1);
  var lean = function (x) {
    var d = dot(x, down) < 0 ? scale(x, -1) : x;
    return Math.atan2(dot(d, u), dot(d, down));
  };
  return (lean(implantAxis) - lean(crownDir)) * 180 / Math.PI;
}

/* The gap between two implants: the closest approach of their surfaces, in mm,
   with the two points where it occurs. Each implant is taken as a cylinder
   with rounded ends, which encloses the real one, so the gap given is never
   more than the true gap. Negative when they overlap. */
export function implantGap(a, b) {
  var p1 = a.platform, q1 = add(a.platform, scale(a.axis, a.length));
  var p2 = b.platform, q2 = add(b.platform, scale(b.axis, b.length));
  // closest points of the two axis segments (Ericson, Real-Time Collision Detection, 5.1.9)
  var d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  var A = dot(d1, d1), E = dot(d2, d2), F = dot(d2, r), s, t;
  var clamp = function (x) { return Math.max(0, Math.min(1, x)); };
  if (A <= 1e-12 && E <= 1e-12) { s = 0; t = 0; }
  else if (A <= 1e-12) { s = 0; t = clamp(F / E); }
  else {
    var C = dot(d1, r);
    if (E <= 1e-12) { t = 0; s = clamp(-C / A); }
    else {
      var B = dot(d1, d2), den = A * E - B * B;
      s = den > 1e-12 ? clamp((B * F - C * E) / den) : 0;
      t = (B * s + F) / E;
      if (t < 0) { t = 0; s = clamp(-C / A); }
      else if (t > 1) { t = 1; s = clamp((B - C) / A); }
    }
  }
  var c1 = add(p1, scale(d1, s)), c2 = add(p2, scale(d2, t));
  return { gap: len(sub(c1, c2)) - a.diameter / 2 - b.diameter / 2, at: [c1, c2] };
}
