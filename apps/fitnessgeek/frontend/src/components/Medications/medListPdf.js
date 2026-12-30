/**
 * The medication list as a PDF to print or send: what she takes now, then
 * what she has stopped. jspdf is ~590 kB and is reachable only from the
 * "Download PDF" button, so it is imported here, when asked for.
 */
import { localDateString } from '@geeksuite/utils';
import { createFitnessTheme } from '../../theme/theme.jsx';
import { shortDay } from '../../utils/dates.js';
import { scheduleWords } from '../../utils/medSchedule.js';
import { currentMeds, stoppedMeds, tidyDrugName } from '../../utils/medExport.js';

// A printout: it takes its inks from the light theme (no literal colours
// here), whatever mode the app is in.
const PRINT = createFitnessTheme('light').palette;

export async function downloadMedListPdf(meds) {
  const { default: jsPDF } = await import('jspdf');
  const doc = new jsPDF({ unit: 'pt', format: 'letter' });
  const page = { w: 612, h: 792 };
  const margin = 40;
  let y = margin;

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.text('Medications and supplements', margin, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text(`Made: ${shortDay(localDateString(), undefined, { withYear: true })}`, margin, y + 16);
  y += 36;

  // Legend
  const legend = [
    { label: 'RX = Prescription', color: PRINT.text.primary },
    { label: 'OTC = Over-the-counter', color: PRINT.text.primary },
    { label: 'SUPPLEMENT', color: PRINT.text.primary },
  ];
  legend.forEach((l, i) => {
    doc.setFontSize(10);
    doc.text(l.label, margin + i * 170, y);
  });
  y += 16;

  const drawSectionHeader = (title) => {
    // Gray band with section title
    doc.setFillColor(PRINT.track);
    doc.rect(margin, y, page.w - margin * 2, 22, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.text(title.toUpperCase(), margin + 8, y + 15);
    y += 26;
  };

  const columns = [
    { key: 'name', title: 'Name', width: 140 },
    { key: 'strength', title: 'Strength', width: 95 },
    { key: 'when', title: 'When', width: 120 },
    { key: 'type', title: 'Type', width: 80 },
    { key: 'ind', title: 'What it’s for', width: 90 },
  ];

  const drawTableHeader = () => {
    doc.setFillColor(PRINT.divider);
    doc.rect(margin, y, page.w - margin * 2, 22, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    let x = margin + 8;
    columns.forEach(col => {
      doc.text(col.title, x, y + 14);
      x += col.width;
    });
    y += 26;
  };

  const ensureRoom = (needed = 26) => {
    if (y + needed > page.h - margin) {
      doc.addPage();
      y = margin;
    }
  };

  const drawRow = (row, idx) => {
    const rowHeight = 18 * Math.max(
      1,
      ...columns.map(col => doc.splitTextToSize(row[col.key] || '', col.width - 8).length)
    );
    ensureRoom(rowHeight + 6);
    // alternate row fill
    if (idx % 2 === 0) {
      doc.setFillColor(PRINT.background.default);
      doc.rect(margin, y - 4, page.w - margin * 2, rowHeight + 8, 'F');
    }
    let x = margin + 8;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(10);
    columns.forEach(col => {
      const text = doc.splitTextToSize(row[col.key] || '', col.width - 8);
      doc.text(text, x, y);
      x += col.width;
    });
    y += rowHeight + 6;
  };

  const drawSection = (title, meds, when) => {
    ensureRoom(60);
    drawSectionHeader(title);
    drawTableHeader();
    meds.forEach((m, idx) => drawRow({
      name: m.display_name || '',
      strength: tidyDrugName(m.strength),
      when: when(m),
      type: (m.med_type || 'rx').toUpperCase(),
      ind: (m.user_indications || []).join(', '),
    }, idx));
    y += 6;
  };
  const current = currentMeds(meds);
  if (current.length) drawSection('Taking now', current, scheduleWords);
  const stoppedList = stoppedMeds(meds);
  if (stoppedList.length) {
    drawSection('Stopped', stoppedList, (m) => `Stopped ${shortDay(m.stopped_on, undefined, { withYear: true })}`);
  }

  // Footer page numbers
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFontSize(9);
    doc.text(`Page ${i} of ${pageCount}`, page.w - margin - 80, page.h - margin / 2);
  }

  doc.save(`medications_${localDateString()}.pdf`);
}
