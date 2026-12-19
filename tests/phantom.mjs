// tests/phantom.mjs — synthetic CBCT for the implant viewer's tests.
//
// Writes DICOM from first principles, so no scan of any person is involved.
// Used by tests/implant.mjs (in Node) and tests/implant-viewer-browser.mjs
// (the viewer screen, in Chrome).

// A minimal DICOM writer: Explicit VR Little Endian, one slice per file.
export function dicomSlice({ rows, cols, ipp, iop, ps, raw, slope, intercept, instance, extra = {}, ts = '1.2.840.10008.1.2.1', bare = false, bits = 16, samples = 1, seriesUid = '1.2.3.999' }) {
  const chunks = [];
  const enc = new TextEncoder();
  const el = (group, elem, vr, value) => {
    let bytes;
    if (value instanceof Uint8Array) bytes = value;
    else if (vr === 'US') { bytes = new Uint8Array(2); new DataView(bytes.buffer).setUint16(0, value, true); }
    else if (vr === 'UL') { bytes = new Uint8Array(4); new DataView(bytes.buffer).setUint32(0, value, true); }
    else { bytes = enc.encode(String(value)); if (bytes.length % 2) bytes = Uint8Array.from([...bytes, vr === 'UI' ? 0 : 32]); }
    if (bare && group !== 2) {
      // implicit VR: tag, then a 4-byte length, no VR
      const head = new Uint8Array(8), dv = new DataView(head.buffer);
      dv.setUint16(0, group, true); dv.setUint16(2, elem, true); dv.setUint32(4, bytes.length, true);
      return [head, bytes];
    }
    const long = ['OB', 'OW', 'UN', 'SQ', 'UT'].includes(vr);
    const head = new Uint8Array(long ? 12 : 8), dv = new DataView(head.buffer);
    dv.setUint16(0, group, true); dv.setUint16(2, elem, true);
    head[4] = vr.charCodeAt(0); head[5] = vr.charCodeAt(1);
    if (long) dv.setUint32(8, bytes.length, true); else dv.setUint16(6, bytes.length, true);
    return [head, bytes];
  };
  const meta = [el(2, 1, 'OB', Uint8Array.from([0, 1])), el(2, 2, 'UI', '1.2.840.10008.5.1.4.1.1.2'),
    el(2, 3, 'UI', '1.2.3.' + instance), el(2, 0x10, 'UI', ts)].flat();
  const metaLen = meta.reduce((n, b) => n + b.length, 0);
  if (!bare) chunks.push(new Uint8Array(128), enc.encode('DICM'), ...el(2, 0, 'UL', metaLen), ...meta);
  const ds = [
    [8, 0x16, 'UI', '1.2.840.10008.5.1.4.1.1.2'], [8, 0x60, 'CS', 'CT'],
    [0x10, 0x10, 'PN', 'SENTINEL^MUST-NOT-DISPLAY'], [0x10, 0x20, 'LO', 'SENTINEL-ID'], [0x10, 0x30, 'DA', '19000101'],
    [0x20, 0x0e, 'UI', seriesUid], [0x20, 0x13, 'IS', String(instance)],
    [0x20, 0x32, 'DS', ipp.join('\\')], [0x20, 0x37, 'DS', iop.join('\\')],
    ...(extra.frames ? [[0x28, 0x08, 'IS', String(extra.frames)]] : []),
    [0x28, 0x02, 'US', samples], [0x28, 0x04, 'CS', samples === 3 ? 'RGB' : 'MONOCHROME2'], [0x28, 0x10, 'US', rows], [0x28, 0x11, 'US', cols],
    [0x28, 0x30, 'DS', ps.join('\\')], [0x28, 0x100, 'US', bits], [0x28, 0x101, 'US', bits], [0x28, 0x102, 'US', bits - 1], [0x28, 0x103, 'US', bits === 16 ? 1 : 0],
    [0x28, 0x1052, 'DS', String(intercept)], [0x28, 0x1053, 'DS', String(slope)],
    [0x7fe0, 0x10, 'OW', new Uint8Array(raw.buffer)]
  ];
  ds.forEach(([g, e, vr, v]) => chunks.push(...el(g, e, vr, v)));
  const total = chunks.reduce((n, b) => n + b.length, 0), out = new Uint8Array(total);
  let o = 0; chunks.forEach((b) => { out.set(b, o); o += b.length; });
  return out;
}


// A curved arch: a ridge 7.0 mm wide (bone 1200) following a circle of radius
// 20 mm centred at (0, 10), from 80 degrees to the patient's right to 80
// degrees to the left, its front at y = -10 (anterior is -y in DICOM). Bone
// from z 5 to the crest at z 30. A canal of radius 1.5 runs along the arch at
// z 15, 1.0 mm lingual of the ridge's centre line (radius 19). Voxels 0.3 mm
// cubed; each is the mean of 2x2x2 sub-samples, so edges are partial-volume.
export const CURVED = { R: 20, C: [0, 10], half: 3.5, crest: 30, base: 5, canalZ: 15, canalR: 1.5, canalLingual: 1.0, arc: 80 };
export function curvedPhantom() {
  const NX = 164, NY = 90, NZ = 112, PX = 0.3, O = [-24.5, -13.5, 0];
  const { R, C, half, crest, base, canalZ, canalR, canalLingual, arc } = CURVED;
  const lim = arc * Math.PI / 180, off = [-0.25, 0.25], files = [];
  for (let k = 0; k < NZ; k++) {
    const raw = new Int16Array(NX * NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      let acc = 0;
      for (const ox of off) for (const oy of off) for (const oz of off) {
        const x = O[0] + (i + ox) * PX, y = O[1] + (j + oy) * PX, z = O[2] + (k + oz) * PX;
        const dx = x - C[0], dy = y - C[1], r = Math.hypot(dx, dy), phi = Math.atan2(dx, -dy);
        const inArc = Math.abs(phi) <= lim;
        const ridge = inArc && Math.abs(r - R) <= half && z >= base && z <= crest;
        const canal = inArc && (r - (R - canalLingual)) ** 2 + (z - canalZ) ** 2 <= canalR * canalR;
        acc += ridge ? (canal ? 0 : 1200) : -1000;
      }
      raw[i + NX * j] = Math.round(acc / 8 + 1024);
    }
    files.push(dicomSlice({ rows: NY, cols: NX, ipp: [O[0], O[1], O[2] + k * PX], iop: [1, 0, 0, 0, 1, 0],
      ps: [PX, PX], raw, slope: 1, intercept: -1024, instance: k + 1, seriesUid: '1.2.3.777' }));
  }
  return files;
}
// A point on the ridge's centre line, `deg` degrees round the arch (negative is
// the patient's right), at height z.
export function onArch(deg, z, r = CURVED.R) {
  const a = deg * Math.PI / 180;
  return [CURVED.C[0] + r * Math.sin(a), CURVED.C[1] - r * Math.cos(a), z];
}
