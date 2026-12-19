/* ==========================================================================
   Implant library: Southern Implants, the lines the clinical lead uses.

   Read from Southern Implants' own product catalogues, 19 December 2026:
     - CAT-2069-05  Deep Conical INVERTA Implants Product Catalogue
     - CAT-2020-12  External Hex Implants Product Catalogue (incl. Co-Axis, MAX)
   Lengths are the item codes as printed (MSC- variants, which share the
   geometry, are not listed separately).

   How each implant is drawn, deliberately on the cautious side:
   - at its WIDEST diameter along its whole length. The catalogues' dimension
     tables do not read reliably enough to give each apex width, and a
     cylinder at the widest diameter can only overstate an implant's width,
     never understate it. For a Deep Conical INVERTA the widest diameter is
     the second figure in its name (the body below the inverted collar).
   - at its OVERALL length. For an External Hex Co-Axis implant that is the
     catalogue's L1, which runs longer than the nominal length because of the
     angled collar. Where no L1 is printed, the nominal length is used.
   The size that goes into the form is the size drawn, so the plan's checks
   run on the same cautious figures.

   Catalogue oddities, noted rather than guessed at:
   - CAT-2020-12 labels the BA implants "Ø3.75 mm Parallel Walled" on one page
     but lists them under "Ø5.0 mm Implants". Taken as Ø5.0, the wider.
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
    { id: "dc-inverta", name: "Deep Conical INVERTA", catalogue: "CAT-2069-05", models: [
      m("IV-DC30-37", "Ø3.0–3.7", 3.75, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC35-45", "Ø3.5–4.5", 4.5, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC3512D-45", "Ø3.5–4.5 Co-Axis 12°", 4.5, [11.5, 13, 15], { shape: "tapered", coAxis: 12 }),
      m("IV-DC40-50", "Ø4.0–5.0", 5.0, [8, 10, 11.5, 13, 15], { shape: "tapered" }),
      m("IV-DC4012D-50", "Ø4.0–5.0 Co-Axis 12°", 5.0, [11.5, 13, 15], { shape: "tapered", coAxis: 12 }),
      m("IV-DC50-60", "Ø5.0–6.0", 6.0, [10, 11.5, 13, 15], { shape: "tapered" })
    ] },
    { id: "ext-hex", name: "External Hex", catalogue: "CAT-2020-12", models: [
      m("IBNT", "Ø3.25 tapered", 3.25, STD, { shape: "tapered" }),
      m("IBN", "Ø3.25 parallel", 3.25, STD, { shape: "parallel" }),
      m("IBS", "Ø3.75 parallel", 3.75, [7, 8.5, 10, 11.5, 13, 15, 18, 20], { shape: "parallel" }),
      m("IBT", "Ø4.0 tapered", 4.0, STD, { shape: "tapered" }),
      m("BA", "Ø5.0 parallel", 5.0, [6, 7, 8.5, 10, 11.5, 13, 15, 18], { shape: "parallel" }),
      m("BAT", "Ø5.0 tapered", 5.0, [6, 8.5, 10, 11.5, 13, 15, 18], { shape: "tapered" }),
      m("BBBT", "Ø6.0 tapered", 6.0, [6, 8.5, 10, 11.5, 13, 15, 18], { shape: "tapered" })
    ] },
    { id: "co-axis", name: "External Hex Co-Axis", catalogue: "CAT-2020-12", models: [
      m("IBNT12D", "Ø3.25, 12°", 3.25, STD, { shape: "tapered", coAxis: 12, overall: [9.2, 10.7, 12.2, 13.7, 15.7, 18.7] }),
      m("IBT12D", "Ø4.0, 12°", 4.0, STD, { shape: "tapered", coAxis: 12, overall: [9.4, 10.9, 12.4, 13.9, 15.9, 18.9] }),
      m("IBR12D", "Ø4.0 reduced platform, 12°", 4.0, STD, { shape: "tapered", coAxis: 12, overall: [9.3, 10.8, 12.3, 13.8, 15.8, 18.8] }),
      m("IBR24D", "Ø4.0 reduced platform, 24°", 4.0, [8.5, 10, 11.5, 13, 15, 18, 20, 22, 24],
        { shape: "tapered", coAxis: 24, overall: [10.2, 11.7, 13.2, 14.7, 16.7, 19.7, 21.7, 23.7, 25.7] }),
      m("BAT12D", "Ø5.0, 12°", 5.0, [10, 11.5, 13, 15, 18], { shape: "tapered", coAxis: 12, overall: [11.0, 12.5, 14.0, 16.0, 19.0] }),
      m("BAR12D", "Ø5.0 reduced platform, 12°", 5.0, STD, { shape: "tapered", coAxis: 12, overall: [9.4, 10.9, 12.4, 13.9, 15.9, 18.9] }),
      m("BAR24D", "Ø5.0 reduced platform, 24°", 5.0, STD, { shape: "tapered", coAxis: 24, overall: [10.3, 11.8, 13.3, 14.8, 16.8, 19.8] }),
      m("BAR36D", "Ø5.0 reduced platform, 36°", 5.0, STD, { shape: "tapered", coAxis: 36, overall: [11.3, 12.8, 14.3, 15.8, 17.8, 20.8] }),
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
