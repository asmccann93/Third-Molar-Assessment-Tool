/* Third molar tool - the PDF summary.

   Its own file since 24 December 2026. pdf-lib is a quarter of a megabyte of
   code that nothing needs until a summary is on screen, and it used to be read
   before the first question could appear. bundle_entry.jsx fetches this when the
   summary opens, so it is ready by the time Download PDF is pressed, and sw.js
   keeps a copy so it also works offline. Built by build.mjs to ../pdf.js. */
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

// provisional: { noRadiograph, incomplete, floor } - used only when there is no score.
export async function buildAndDownloadPdf(score, findings, responseRows, radiographImage, assessor, assessedOn, provisional, dates) {
  const pageSize = [595.28, 841.89]; // A4 in points
  const margin = 50;
  const pdfDoc = await PDFDocument.create();
  const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  let page = pdfDoc.addPage(pageSize);
  let y = page.getHeight() - margin;
  const maxWidth = page.getWidth() - margin * 2;

  const inkColor = rgb(0.0627, 0.1176, 0.2392);
  const inkSoftColor = rgb(0.3176, 0.3765, 0.4784);
  const clayColor = rgb(0.6314, 0.1137, 0.1804);

  function newPage() {
    page = pdfDoc.addPage(pageSize);
    y = page.getHeight() - margin;
  }

  function wrapText(text, f, size, width) {
    // A single token longer than the column has to be broken by character,
    // otherwise it is drawn straight off the edge of the page.
    const breakLongWord = (word) => {
      const pieces = [];
      let piece = "";
      for (const ch of word) {
        if (piece && f.widthOfTextAtSize(piece + ch, size) > width) {
          pieces.push(piece);
          piece = ch;
        } else {
          piece += ch;
        }
      }
      if (piece) pieces.push(piece);
      return pieces;
    };

    const words = [];
    for (const word of String(text).split(" ")) {
      if (f.widthOfTextAtSize(word, size) > width) words.push(...breakLongWord(word));
      else words.push(word);
    }

    const lines = [];
    let line = "";
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (f.widthOfTextAtSize(test, size) > width && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
    return lines;
  }

  const sanitizePdfText = (t) =>
    String(t).replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, "?");

  function drawParagraph(text, { size = 10.5, bold = false, color = inkColor, gapAfter = 6, indent = 0 } = {}) {
    const f = bold ? fontBold : font;
    const lines = wrapText(sanitizePdfText(text), f, size, maxWidth - indent);
    lines.forEach((ln) => {
      if (y - size < margin) newPage();
      page.drawText(ln, { x: margin + indent, y, size, font: f, color });
      y -= size + 3;
    });
    y -= gapAfter;
  }

  drawParagraph("Third Molar Assessment", { size: 18, bold: true, gapAfter: 2 });
  // The day the tool last changed and the day its guidance was last checked: a record
  // has to say which edition of the tool wrote it.
  drawParagraph(dates, { size: 9.5, color: inkSoftColor, gapAfter: 8 });
  const assessmentDate = new Date(assessedOn || Date.now()).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  drawParagraph(
    `Assessed by: ${assessor && assessor.trim() ? assessor.trim() : "\u2013"}     Date: ${assessmentDate}`,
    { size: 10, color: inkSoftColor, gapAfter: 14 }
  );
  drawParagraph("Assessment summary", { size: 9.5, bold: true, color: inkSoftColor, gapAfter: 2 });
  drawParagraph("Third molar surgical risk profile", { size: 15, bold: true, gapAfter: 10 });

  if (score) {
    drawParagraph(`Surgical Difficulty Score: ${score.total} / 10 \u2013 ${score.category}`, { size: 13, bold: true, gapAfter: 2 });
    drawParagraph(
      `Angulation: ${score.angulationPoints}    Depth: ${score.depthPoints}    ${score.thirdFactorLabel}: ${score.spacePoints}`,
      { size: 10, color: inkSoftColor, gapAfter: 8 }
    );
    drawParagraph(`Suggested provider: ${score.referral}`, { size: 11.5, bold: true, gapAfter: score.referralEscalated || score.referralConsult ? 2 : 12 });
    if (score.referralEscalated) {
      drawParagraph(
        `Escalated above the surgical difficulty score due to: ${score.referralFloorReasons.join("; ")}.`,
        { size: 9.5, color: clayColor, gapAfter: score.referralConsult ? 2 : 12 }
      );
    }
    if (score.referralConsult) drawParagraph(score.referralConsult, { size: 9.5, color: clayColor, gapAfter: 12 });
  }

  if (!score) {
    drawParagraph(
      provisional && !provisional.noRadiograph
        ? `Provisional assessment: ${provisional.incomplete}. A surgical difficulty score could not be calculated.`
        : "Provisional assessment: no radiograph was available, so the radiographic steps were not completed and a surgical difficulty score could not be calculated. Obtain a periapical (PA) or an orthopantomogram (OPG/OPT) and repeat the assessment before surgical planning.",
      { size: 10.5, bold: true, color: clayColor, gapAfter: 12 }
    );
    // The medical referral minimum applies whether or not a score exists.
    if (provisional && provisional.floor) {
      drawParagraph(`Suggested provider (minimum): ${provisional.floor.text}`, { size: 11.5, bold: true, gapAfter: 2 });
      drawParagraph(
        `Minimum set by the factors recorded, as no surgical difficulty score could be calculated: ${provisional.floor.reasons.join("; ")}.`,
        { size: 9.5, color: clayColor, gapAfter: 12 }
      );
    }
  }

  if (findings.length) {
    drawParagraph("Findings", { size: 12, bold: true, gapAfter: 4 });
    findings.forEach((f) => drawParagraph(`\u2022  ${f.text}`, { size: 10, gapAfter: 6, indent: 4 }));
    y -= 2;
  }

  if (radiographImage) {
    try {
      const base64 = radiographImage.split(",")[1];
      const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
      const isJpeg = radiographImage.startsWith("data:image/jpeg");
      const embedded = isJpeg ? await pdfDoc.embedJpg(bytes) : await pdfDoc.embedPng(bytes);
      // Fit the width and the height of a page (less the heading), so a tall
      // image is not cut off at the bottom.
      const headingSpace = 21;
      const scale = Math.min(1, maxWidth / embedded.width, (page.getHeight() - margin * 2 - headingSpace) / embedded.height);
      const imgWidth = embedded.width * scale;
      const imgHeight = embedded.height * scale;
      // Keep the heading on the same page as the image.
      if (y - headingSpace - imgHeight < margin) newPage();
      drawParagraph("Attached radiograph", { size: 12, bold: true, gapAfter: 6 });
      if (y - imgHeight < margin) newPage();
      page.drawImage(embedded, { x: margin, y: y - imgHeight, width: imgWidth, height: imgHeight });
      y -= imgHeight + 14;
    } catch (e) {
      // If the image can't be embedded for any reason, skip it rather than failing the whole PDF.
    }
  }

  drawParagraph("Recorded responses", { size: 12, bold: true, gapAfter: 4 });
  responseRows.forEach(([label, value]) => {
    drawParagraph(`${label}: ${value || "\u2013"}`, { size: 10, gapAfter: 3 });
  });

  y -= 6;
  drawParagraph(
    "This is a chairside decision-support tool. It is not designed to replace clinical judgement, a full history and examination, or the consent process.",
    { size: 9, color: inkSoftColor }
  );

  const bytes = await pdfDoc.save();
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "third-molar-assessment-summary.pdf";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
