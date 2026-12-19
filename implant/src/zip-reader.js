/* A small reader for .zip archives, for CBCT exports sent or saved zipped.

   It reads the archive's central directory from the end of the file, then
   only the entries asked for, each by File.slice, so a large archive is never
   read whole into memory at once. Stored and deflated entries are read, the
   latter with the browser's own DecompressionStream; ZIP64 archives (over
   4 GB, or over 65,535 entries) are read too. Each entry is checked against
   the CRC-32 the archive records, so a damaged archive is refused rather than
   giving a scan with wrong grey values. Encrypted and split archives are
   refused with a reason.

   Nothing here shows a name: entry names are used only to skip what cannot
   be a slice. */

export class ZipError extends Error {}

var EOCD = 0x06054b50, LOC64 = 0x07064b50, EOCD64 = 0x06064b50, CEN = 0x02014b50, LOC = 0x04034b50;
var utf8 = new TextDecoder("utf-8");

async function bytesOf(blob, from, to) { return new Uint8Array(await blob.slice(from, to).arrayBuffer()); }
function u64(dv, at) { return dv.getUint32(at, true) + dv.getUint32(at + 4, true) * 4294967296; }

/* Whether a file looks like a zip: by name, or by its first four bytes. */
export async function isZip(file) {
  if (/\.zip$/i.test(file.name || "")) return true;
  if (!(file.size >= 22)) return false;
  var b = await bytesOf(file, 0, 4);
  return b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

/* The entries in the archive: { name, method, flags, crc, compSize, size, offset }. */
export async function listZip(file) {
  var size = file.size, tailLen = Math.min(size, 22 + 65535);
  if (size < 22) throw new ZipError("This zip file is empty or damaged.");
  var tail = await bytesOf(file, size - tailLen, size), dv = new DataView(tail.buffer), at = -1;
  // From the end, the record whose comment runs exactly to the end of the file;
  // failing that (bytes after the comment), the last record found.
  for (var i = tail.length - 22, last = -1; i >= 0; i--) {
    if (dv.getUint32(i, true) !== EOCD) continue;
    if (last < 0) last = i;
    if (i + 22 + dv.getUint16(i + 20, true) === tail.length) { at = i; break; }
  }
  if (at < 0) at = last;
  if (at < 0) throw new ZipError("This zip file is damaged or incomplete: it may not have finished downloading.");
  var disk = dv.getUint16(at + 4, true), cdDisk = dv.getUint16(at + 6, true);
  var count = dv.getUint16(at + 10, true), cdSize = dv.getUint32(at + 12, true), cdOff = dv.getUint32(at + 16, true);
  if (count === 0xffff || cdSize === 0xffffffff || cdOff === 0xffffffff) {
    var locAt = size - tailLen + at - 20;
    if (locAt < 0) throw new ZipError("This zip file is damaged.");
    var loc = new DataView((await bytesOf(file, locAt, locAt + 20)).buffer);
    if (loc.getUint32(0, true) !== LOC64) throw new ZipError("This zip file is damaged.");
    var recAt = u64(loc, 8), rec = new DataView((await bytesOf(file, recAt, recAt + 56)).buffer);
    if (rec.getUint32(0, true) !== EOCD64) throw new ZipError("This zip file is damaged.");
    disk = rec.getUint32(16, true); cdDisk = rec.getUint32(20, true);
    count = u64(rec, 32); cdSize = u64(rec, 40); cdOff = u64(rec, 48);
  }
  if (disk !== 0 || cdDisk !== 0) throw new ZipError("This is one part of a split zip. Zip the export again as a single file.");
  if (cdOff + cdSize > size) throw new ZipError("This zip file is damaged or incomplete: it may not have finished downloading.");
  var cd = await bytesOf(file, cdOff, cdOff + cdSize), cv = new DataView(cd.buffer), p = 0, out = [];
  for (var n = 0; n < count; n++) {
    if (p + 46 > cd.length || cv.getUint32(p, true) !== CEN) throw new ZipError("This zip file is damaged.");
    var e = {
      flags: cv.getUint16(p + 8, true), method: cv.getUint16(p + 10, true), crc: cv.getUint32(p + 16, true) >>> 0,
      compSize: cv.getUint32(p + 20, true), size: cv.getUint32(p + 24, true), offset: cv.getUint32(p + 42, true)
    };
    var nl = cv.getUint16(p + 28, true), xl = cv.getUint16(p + 30, true), cl = cv.getUint16(p + 32, true);
    e.name = utf8.decode(cd.subarray(p + 46, p + 46 + nl));
    // ZIP64: the sizes and offset that did not fit are in extra field 0x0001, in this order.
    for (var x = p + 46 + nl, xe = x + xl; x + 4 <= xe;) {
      var id = cv.getUint16(x, true), len = cv.getUint16(x + 2, true), f = x + 4;
      if (id === 0x0001) {
        if (e.size === 0xffffffff) { e.size = u64(cv, f); f += 8; }
        if (e.compSize === 0xffffffff) { e.compSize = u64(cv, f); f += 8; }
        if (e.offset === 0xffffffff) { e.offset = u64(cv, f); f += 8; }
      }
      x += 4 + len;
    }
    out.push(e);
    p += 46 + nl + xl + cl;
  }
  return out;
}

var CRC = (function () {
  var t = new Uint32Array(256);
  for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(b) {
  var c = 0xffffffff;
  for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/* One entry's bytes, checked against its recorded size and CRC-32. */
export async function readEntry(file, e) {
  if (e.flags & 1) throw new ZipError("This zip file is password-protected. Unzip it first, then choose the folder.");
  var head = new DataView((await bytesOf(file, e.offset, e.offset + 30)).buffer);
  if (head.getUint32(0, true) !== LOC) throw new ZipError("This zip file is damaged.");
  var start = e.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true), blob = file.slice(start, start + e.compSize), b;
  if (e.method === 0) b = new Uint8Array(await blob.arrayBuffer());
  else if (e.method === 8) {
    if (typeof DecompressionStream !== "function") throw new ZipError("This browser cannot unzip files. Unzip it first, then choose the folder.");
    try { b = new Uint8Array(await new Response(blob.stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()); }
    catch (err) { throw new ZipError("This zip file is damaged."); }
  } else throw new ZipError("This zip file uses a kind of compression this page cannot read. Unzip it first, then choose the folder.");
  if (b.length !== e.size || crc32(b) !== e.crc) throw new ZipError("This zip file is damaged: a file inside it does not match its checksum.");
  return b;
}
