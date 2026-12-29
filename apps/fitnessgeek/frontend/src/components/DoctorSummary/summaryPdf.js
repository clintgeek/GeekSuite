/**
 * The doctor's summary as a PDF: drawn as text (not a picture of the screen,
 * which on a phone comes out as a blurred, phone-shaped strip), on US Letter.
 */
const PAGE = { w: 612, h: 792, margin: 44 };
const READING_COLUMNS = 3;
const ROW = 13;

// The built-in PDF face has no narrow or non-breaking spaces.
const plain = (text) => String(text).replace(/[\u00a0\u2009\u202f]/g, ' ');

export async function summaryPdf(summary) {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const width = PAGE.w - PAGE.margin * 2;
  const bottom = PAGE.h - PAGE.margin;
  let y = PAGE.margin;

  const face = (size, weight = 'normal', grey = 0) => {
    doc.setFont('helvetica', weight);
    doc.setFontSize(size);
    doc.setTextColor(grey);
  };
  const room = (needed) => {
    if (y + needed <= bottom) return;
    doc.addPage();
    y = PAGE.margin;
  };
  const paragraph = (text, size, grey) => {
    face(size, 'normal', grey);
    for (const line of doc.splitTextToSize(plain(text), width)) {
      room(size + 4);
      doc.text(line, PAGE.margin, y + size);
      y += size + 4;
    }
  };
  const heading = (text) => {
    room(60);
    y += 12;
    face(13, 'bold');
    doc.text(plain(text), PAGE.margin, y + 10);
    y += 16;
    doc.setDrawColor(170);
    doc.line(PAGE.margin, y, PAGE.margin + width, y);
    y += 5;
  };

  face(20, 'bold');
  doc.text(summary.title, PAGE.margin, y + 16);
  y += 24;
  if (summary.name) {
    face(13, 'bold');
    doc.text(doc.splitTextToSize(plain(summary.name), width)[0], PAGE.margin, y + 11);
    y += 17;
  }
  paragraph([summary.details, summary.period].filter(Boolean).join('  ·  '), 11, 60);

  const half = width / 2 - 8;
  for (const section of summary.sections) {
    heading(section.heading);
    for (const [label, value] of section.lines) {
      face(10.5, 'normal', 60);
      const left = doc.splitTextToSize(plain(label), half);
      face(10.5, 'bold');
      const right = doc.splitTextToSize(plain(value), half);
      const lines = Math.max(left.length, right.length);
      room(lines * ROW + 3);
      doc.text(right, PAGE.margin + width / 2 + 8, y + 10);
      face(10.5, 'normal', 60);
      doc.text(left, PAGE.margin, y + 10);
      y += lines * ROW + 3;
    }
    if (section.note) paragraph(section.note, 9, 90);
  }

  if (summary.readings.length) {
    heading(`All ${summary.readings.length} readings, newest first`);
    const column = width / READING_COLUMNS;
    let left = summary.readings;
    while (left.length) {
      const fits = Math.floor((bottom - y) / ROW);
      const rows = Math.min(fits, Math.ceil(left.length / READING_COLUMNS));
      left.slice(0, rows * READING_COLUMNS).forEach((r, i) => {
        const x = PAGE.margin + Math.floor(i / rows) * column;
        const line = y + (i % rows) * ROW + 9;
        face(8.5, 'normal', 60);
        doc.text(plain(r.when), x, line);
        face(8.5, 'bold');
        doc.text(`${r.value}${r.veryHigh ? ' *' : ''}`, x + 78, line);
        face(8.5, 'normal', 60);
        doc.text(plain(r.pulse), x + 118, line);
      });
      left = left.slice(rows * READING_COLUMNS);
      y += rows * ROW;
      if (left.length) { doc.addPage(); y = PAGE.margin; }
    }
    if (summary.readings.some((r) => r.veryHigh)) paragraph('* Very high (crisis)', 9, 60);
  }

  y += 8;
  paragraph(summary.made, 9, 90);
  return doc;
}
