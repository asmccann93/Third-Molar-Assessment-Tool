/* ==========================================================================
   Implant library: Southern Implants, the lines the clinical lead uses.

   Read from Southern Implants' own product catalogues, 19 December 2026:
     - CAT-2042-13  Deep Conical Implants Product Catalogue (DCT, DCC, DCR, Co-Axis)
     - CAT-2069-05  Deep Conical INVERTA Implants Product Catalogue
     - CAT-2020-12  External Hex Implants Product Catalogue (incl. Co-Axis, MAX)
   Lengths are the item codes as printed (MSC- variants, which share the
   geometry, are not listed separately).

   How each implant is drawn, deliberately on the cautious side:
   - at its WIDEST diameter along its whole length: the larger of the
     catalogue's "major diameter" and "platform width", read off each
     catalogue's "Implant dimensions and information" table (as page images:
     their text does not extract). Both can exceed the nominal size: a DCC40
     is 4.17 mm, an IBS (nominal 3.75) has a 4.07 mm platform. For a Deep
     Conical INVERTA the widest diameter is the second figure in its name
     (the apical body, wider than the coronal collar).
   - at its OVERALL length: for a Co-Axis implant, the longer side of its
     angled platform (CAT-2042's L2, CAT-2020's L1), which runs past the
     nominal length. Where no such figure is printed, the nominal length.
   A cylinder at the widest diameter and overall length can only overstate
   an implant, never understate it. The size that goes into the form is the
   size drawn, so the plan's checks run on the same cautious figures.

   Catalogue oddities, noted rather than guessed at:
   - CAT-2020-12 labels BA "Ø3.75 mm Parallel Walled" on one page but lists
     it under "Ø5.0 mm Implants"; its dimension table gives 5.0, used here.
   - IBR36D is printed only as MSC- codes, with no L1: left out.
   - Deep Conical INVERTA Co-Axis prints an L2 shorter than the nominal
     length and no L1: drawn at the nominal length.
   ========================================================================== */
var STD = [8.5, 10, 11.5, 13, 15, 18];

function m(code, label, widest, lengths, extra) {
  var o = { code: code, label: label, widest: widest, lengths: lengths };
  for (var k in extra || {}) o[k] = extra[k];
  return o;
}

export var LIBRARY = {
  maker: "Southern Implants",
  lines: [
    { id: "dc", name: "Deep Conical", catalogue: "CAT-2042-13", models: [
      m("DCT30", "Ø3.0 tapered", 3.14, [9, 11, 13, 15], { shape: "tapered" }),
      m("DCC30", "Ø3.0 parallel (DCC)", 3.19, [11, 13, 15], { shape: "parallel" }),
      m("DCT35", "Ø3.5 tapered", 3.64, [8, 9, 11, 13, 15], { shape: "tapered" }),
      m("DCC35", "Ø3.5 parallel (DCC)", 3.69, [8, 9, 11, 13, 15], { shape: "parallel" }),
      m("DCT40", "Ø4.0 tapered", 4.12, [6, 8, 9, 11, 13, 15], { shape: "tapered" }),
      m("DCC40", "Ø4.0 parallel (DCC)", 4.17, [6, 8, 9, 11, 13, 15], { shape: "parallel" }),
      m("DCT50", "Ø5.0 tapered", 5.12, [9, 11, 13, 15], { shape: "tapered" }),
      m("DCC50", "Ø5.0 parallel (DCC)", 5.17, [9, 11, 13, 15], { shape: "parallel" }),
      m("DCR50", "Ø5.0 reduced platform", 5.12, [6, 8], { shape: "tapered" }),
      m("DCT35-12D", "Ø3.5 tapered, Co-Axis 12°", 3.64, [8, 9, 11, 13, 15], { shape: "tapered", coAxis: 12, overall: [8.5, 9.5, 11.5, 13.5, 15.5] }),
      m("DCC35-12D", "Ø3.5 parallel (DCC), Co-Axis 12°", 3.69, [8, 9, 11, 13, 15], { shape: "parallel", coAxis: 12, overall: [8.5, 9.5, 11.5, 13.5, 15.5] }),
      m("DCT40-12D", "Ø4.0 tapered, Co-Axis 12°", 4.12, [8, 9, 11, 13, 15], { shape: "tapered", coAxis: 12, overall: [8.6, 9.6, 11.6, 13.6, 15.6] }),
      m("DCC40-12D", "Ø4.0 parallel (DCC), Co-Axis 12°", 4.17, [8, 9, 11, 13, 15], { shape: "parallel", coAxis: 12, overall: [8.6, 9.6, 11.6, 13.6, 15.6] }),
      m("DCT50-12D", "Ø5.0 tapered, Co-Axis 12°", 5.12, [9, 11, 13, 15], { shape: "tapered", coAxis: 12, overall: [9.83, 11.83, 13.83, 15.83] }),
      m("DCC50-12D", "Ø5.0 parallel (DCC), Co-Axis 12°", 5.17, [9, 11, 13, 15], { shape: "parallel", coAxis: 12, overall: [9.83, 11.83, 13.83, 15.83] })
    ] },
    { id: "dc-inverta", name: "Deep Conical INVERTA", catalogue: "CAT-2069-05", models: [
      m("IV-DC30-37", "Ø3.0–3.7", 3.75, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC35-45", "Ø3.5–4.5", 4.5, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC3512D-45", "Ø3.5–4.5 Co-Axis 12°", 4.5, [11.5, 13, 15], { shape: "tapered", coAxis: 12 }),
      m("IV-DC40-50", "Ø4.0–5.0", 5.0, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC4012D-50", "Ø4.0–5.0 Co-Axis 12°", 5.0, [11.5, 13, 15], { shape: "tapered", coAxis: 12 }),
      m("IV-DC50-60", "Ø5.0–6.0", 6.0, [10, 11.5, 13, 15], { shape: "tapered" })
    ] },
    { id: "ext-hex", name: "External Hex", catalogue: "CAT-2020-12", models: [
      m("IBNT", "Ø3.25 tapered", 3.43, STD, { shape: "tapered" }),
      m("IBN", "Ø3.25 parallel", 3.43, STD, { shape: "parallel" }),
      m("IBS", "Ø3.75 parallel", 4.07, [7, 8.5, 10, 11.5, 13, 15, 18, 20], { shape: "parallel" }),
      m("IBT", "Ø4.0 tapered", 4.07, STD, { shape: "tapered" }),
      m("BA", "Ø5.0 parallel", 5.0, [6, 7, 8.5, 10, 11.5, 13, 15, 18], { shape: "parallel" }),
      m("BAT", "Ø5.0 tapered", 5.0, [6, 8.5, 10, 11.5, 13, 15, 18], { shape: "tapered" }),
      m("BBBT", "Ø6.0 tapered", 6.0, [6, 8.5, 10, 11.5, 13, 15, 18], { shape: "tapered" })
    ] },
    { id: "co-axis", name: "External Hex Co-Axis", catalogue: "CAT-2020-12", models: [
      m("IBNT12D", "Ø3.25, 12°", 3.43, STD, { shape: "tapered", coAxis: 12, overall: [9.2, 10.7, 12.2, 13.7, 15.7, 18.7] }),
      m("IBT12D", "Ø4.0, 12°", 4.07, STD, { shape: "tapered", coAxis: 12, overall: [9.4, 10.9, 12.4, 13.9, 15.9, 18.9] }),
      m("IBR12D", "Ø4.0 reduced platform, 12°", 4.07, STD, { shape: "tapered", coAxis: 12, overall: [9.3, 10.8, 12.3, 13.8, 15.8, 18.8] }),
      m("IBR24D", "Ø4.0 reduced platform, 24°", 4.07, [8.5, 10, 11.5, 13, 15, 18, 20, 22, 24],
        { shape: "tapered", coAxis: 24, overall: [10.2, 11.7, 13.2, 14.7, 16.7, 19.7, 21.7, 23.7, 25.7] }),
      m("BAT12D", "Ø5.0, 12°", 5.0, [10, 11.5, 13, 15, 18], { shape: "tapered", coAxis: 12, overall: [11.0, 12.5, 14.0, 16.0, 19.0] }),
      m("BAR12D", "Ø5.0 reduced platform, 12°", 4.7, STD, { shape: "tapered", coAxis: 12, overall: [9.4, 10.9, 12.4, 13.9, 15.9, 18.9] }),
      m("BAR24D", "Ø5.0 reduced platform, 24°", 4.7, STD, { shape: "tapered", coAxis: 24, overall: [10.3, 11.8, 13.3, 14.8, 16.8, 19.8] }),
      m("BAR36D", "Ø5.0 reduced platform, 36°", 4.8, STD, { shape: "tapered", coAxis: 36, overall: [11.3, 12.8, 14.3, 15.8, 17.8, 20.8] }),
      m("BBBT12D", "Ø6.0, 12°", 6.0, [10, 11.5, 13, 15, 18], { shape: "tapered", coAxis: 12, overall: [11.2, 12.7, 14.2, 16.2, 19.2] }),
      m("BBBT24D", "Ø6.0, 24°", 6.0, [10, 11.5, 13, 15, 18], { shape: "tapered", coAxis: 24, overall: [12.4, 13.9, 15.4, 17.4, 20.4] })
    ] },
    { id: "max", name: "MAX", catalogue: "CAT-2020-12", models: [
      m("MAX-6", "Ø6.0", 6.0, [6, 7, 9, 11], { shape: "tapered" }),
      m("MAX-7", "Ø7.0", 7.0, [7, 9, 11], { shape: "tapered" }),
      m("MAX-8", "Ø8.0", 8.0, [7, 9, 11], { shape: "tapered" }),
      m("MAX-9", "Ø9.0", 9.0, [7, 9, 11], { shape: "tapered" })
    ] }
  ]
};

/* The Co-Axis platform angles the library offers, smallest first, each with
   the lines that carry it: the corrections the viewer can suggest when the
   implant's axis and the crown's do not agree. */
export function coAxisOptions() {
  var by = {};
  LIBRARY.lines.forEach(function (l) {
    l.models.forEach(function (mo) {
      if (!mo.coAxis) return;
      var a = by[mo.coAxis] = by[mo.coAxis] || [];
      if (a.indexOf(l.name) < 0) a.push(l.name);
    });
  });
  return Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (d) { return { deg: d, lines: by[d] }; });
}

/* For a screw channel `angle` degrees buccal of the crown axis, what each
   Co-Axis angle in the library leaves (positive: still buccal; negative:
   past the crown axis, palatal or lingual), and the nearest. On a tie, the
   one that leaves the access palatal, which is where it is wanted. */
export function coAxisCorrections(angle) {
  var options = coAxisOptions().map(function (o) { return { deg: o.deg, lines: o.lines, leaves: angle - o.deg }; }), nearest = null;
  options.forEach(function (o) {
    var d = Math.abs(o.leaves) - (nearest ? Math.abs(nearest.leaves) : Infinity);
    if (d < -1e-9 || (Math.abs(d) <= 1e-9 && o.leaves < nearest.leaves)) nearest = o;
  });
  return { options: options, nearest: nearest };
}

/* One catalogue item: the size to draw and to check, and how to name it. */
export function libraryItem(lineId, code, nominal) {
  var line = LIBRARY.lines.filter(function (l) { return l.id === lineId; })[0];
  var model = line && line.models.filter(function (x) { return x.code === code; })[0];
  if (!model) return null;
  var k = model.lengths.indexOf(nominal);
  if (k < 0) return null;
  var overall = model.overall ? model.overall[k] : nominal;
  return {
    dia: model.widest, len: overall, nominal: nominal, coAxis: model.coAxis || 0,
    name: LIBRARY.maker + " " + line.name + " " + model.label + ", " + nominal + " mm" +
      (model.overall ? " (" + overall + " mm overall)" : ""),
    code: model.code + "-" + nominal
  };
}
