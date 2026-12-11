import { jsPDF } from 'jspdf';
import QRCode from 'qrcode';
import type { EventItem, StudentProfile } from '../types';

export interface TicketOptions {
  event: EventItem;
  student: StudentProfile;
}

/**
 * Sanitizes text for jsPDF built-in Helvetica (WinAnsi) encoding.
 * Removes emojis / surrogate pairs and normalizes typographic quotes, dashes, and Cyrillic letters
 * so character spacing and width calculations remain accurate without mojibake.
 */
export function sanitizeTicketText(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/[\u2018\u2019\u02BB\u02BC\u0060\u00B4\u02CA\u02CB]/g, "'")
    .replace(/[\u201C\u201D\u00AB\u00BB]/g, '"')
    .replace(/[\u2012\u2013\u2014\u2015]/g, '-')
    .replace(/[\u2022\u2023\u25E6\u2043\u2219\u00B7]/g, '|')
    .replace(/[\u00A0\u2000-\u200D\u202F\u205F\u3000\uFE0E\uFE0F]/g, ' ')
    .replace(/ў/g, "o'").replace(/Ў/g, "O'")
    .replace(/ғ/g, "g'").replace(/Ғ/g, "G'")
    .replace(/қ/g, 'q').replace(/Қ/g, 'Q')
    .replace(/ҳ/g, 'h').replace(/Ҳ/g, 'H')
    .replace(/ш/g, 'sh').replace(/Ш/g, 'Sh')
    .replace(/ч/g, 'ch').replace(/Ч/g, 'Ch')
    .replace(/ю/g, 'yu').replace(/Ю/g, 'Yu')
    .replace(/я/g, 'ya').replace(/Я/g, 'Ya')
    .replace(/ё/g, 'yo').replace(/Ё/g, 'Yo')
    .replace(/е/g, 'ye').replace(/Е/g, 'Ye')
    .replace(/а/g, 'a').replace(/А/g, 'A')
    .replace(/б/g, 'b').replace(/Б/g, 'B')
    .replace(/в/g, 'v').replace(/В/g, 'V')
    .replace(/г/g, 'g').replace(/Г/g, 'G')
    .replace(/д/g, 'd').replace(/Д/g, 'D')
    .replace(/ж/g, 'j').replace(/Ж/g, 'J')
    .replace(/з/g, 'z').replace(/З/g, 'Z')
    .replace(/и/g, 'i').replace(/И/g, 'I')
    .replace(/й/g, 'y').replace(/Й/g, 'Y')
    .replace(/к/g, 'k').replace(/К/g, 'K')
    .replace(/л/g, 'l').replace(/Л/g, 'L')
    .replace(/м/g, 'm').replace(/М/g, 'M')
    .replace(/н/g, 'n').replace(/Н/g, 'N')
    .replace(/о/g, 'o').replace(/О/g, 'O')
    .replace(/п/g, 'p').replace(/П/g, 'P')
    .replace(/р/g, 'r').replace(/Р/g, 'R')
    .replace(/с/g, 's').replace(/С/g, 'S')
    .replace(/т/g, 't').replace(/Т/g, 'T')
    .replace(/у/g, 'u').replace(/У/g, 'U')
    .replace(/ф/g, 'f').replace(/Ф/g, 'F')
    .replace(/х/g, 'x').replace(/Х/g, 'X')
    .replace(/ц/g, 'ts').replace(/Ц/g, 'Ts')
    .replace(/ь/g, '').replace(/Ь/g, '')
    .replace(/ъ/g, "'").replace(/Ъ/g, "'")
    .replace(/э/g, 'e').replace(/Э/g, 'E')
    // Strip all emojis, pictographs, and non-ASCII glyphs that break WinAnsi metrics
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Generates a bright, structured, overflow-safe A5 Entry Pass / Participation Ticket (PDF)
 * with institutional branding, cleanly wrapped student details, and a verification QR code.
 */
export async function downloadEventTicketPdf({ event, student }: TicketOptions): Promise<void> {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a5', // 148mm x 210mm
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const outerMargin = 7;
  const cardX = 11;
  const cardWidth = pageWidth - cardX * 2; // 126mm usable inner column

  // Soft bright page canvas
  doc.setFillColor(241, 245, 249); // slate-100
  doc.rect(0, 0, pageWidth, pageHeight, 'F');

  // Main bright white pass sheet
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(37, 99, 235); // bright royal blue
  doc.setLineWidth(0.9);
  doc.roundedRect(outerMargin, outerMargin, pageWidth - outerMargin * 2, pageHeight - outerMargin * 2, 4.5, 4.5, 'FD');

  // Bright top header band
  const headerX = outerMargin + 0.5;
  const headerW = pageWidth - (outerMargin + 0.5) * 2;
  doc.setFillColor(29, 78, 216); // vibrant blue-700
  doc.roundedRect(headerX, headerX, headerW, 31, 4, 4, 'F');
  // Square off bottom corners of header band cleanly
  doc.rect(headerX, headerX + 20, headerW, 11, 'F');

  // Bright tri-color accent bar right below header
  const thirdW = headerW / 3;
  doc.setFillColor(14, 165, 233); // sky-500
  doc.rect(headerX, headerX + 31, thirdW, 2.2, 'F');
  doc.setFillColor(16, 185, 129); // emerald-500
  doc.rect(headerX + thirdW, headerX + 31, thirdW, 2.2, 'F');
  doc.setFillColor(245, 158, 11); // amber-500
  doc.rect(headerX + thirdW * 2, headerX + 31, thirdW, 2.2, 'F');

  // Header text
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(255, 255, 255);
  doc.text('TOSHKENT KIMYO-TEXNOLOGIYA INSTITUTI YANGIYER FILIALI', pageWidth / 2, 14.5, {
    align: 'center',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(219, 234, 254); // blue-100
  doc.text('Iqtidorli talabalar ilmiy va innovatsion faoliyati axborot tizimi', pageWidth / 2, 19, {
    align: 'center',
  });

  // Bright category badge pill inside header
  const cleanTypeRaw = sanitizeTicketText(event.eventType) || 'ILMIY TADBIR';
  const isOlimpiada = event.eventType === 'Olimpiada' || sanitizeTicketText(event.title).toLowerCase().includes('olimpiada');
  const isTanlov = cleanTypeRaw.toLowerCase().includes('tanlov');
  const badgeLabel = isOlimpiada ? 'FAN OLIMPIADASI' : cleanTypeRaw.toUpperCase();

  if (isOlimpiada) {
    doc.setFillColor(245, 158, 11); // bright amber-500
  } else if (isTanlov) {
    doc.setFillColor(16, 185, 129); // bright emerald-500
  } else {
    doc.setFillColor(14, 165, 233); // bright sky-500
  }
  const badgeW = Math.min(62, Math.max(38, badgeLabel.length * 2.3 + 12));
  doc.roundedRect(pageWidth / 2 - badgeW / 2, 23.5, badgeW, 6.2, 3, 3, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(255, 255, 255);
  doc.text(badgeLabel, pageWidth / 2, 27.8, { align: 'center' });

  // Hero Pass Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text('ISHTIROKCHI QAYD VARAQASI', pageWidth / 2, 47.5, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(37, 99, 235); // blue-600
  doc.text('RASMIY KIRISH CHIPTASI (OFFICIAL ENTRY PASS)', pageWidth / 2, 52.2, { align: 'center' });

  // Event Details Card (dynamic height!)
  const cleanTitle = sanitizeTicketText(event.title) || 'Universitet tadbiri';
  const cleanDate = sanitizeTicketText(event.date) || '-';
  const cleanTime = sanitizeTicketText(event.time) || '10:00';
  const cleanLocation = sanitizeTicketText(event.location) || 'TKTI Yangiyer filiali binosi';

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  const titleLines: string[] = doc.splitTextToSize(cleanTitle, cardWidth - 12);
  const cappedTitleLines = titleLines.slice(0, 3);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  const locationLines: string[] = doc.splitTextToSize(`Manzil: ${cleanLocation}`, cardWidth - 12).slice(0, 2);

  const eventBoxY = 56.5;
  const eventBoxHeight = 11 + cappedTitleLines.length * 4.7 + locationLines.length * 4.2 + 5;

  doc.setFillColor(239, 246, 255); // bright ice-blue-50
  doc.setDrawColor(191, 219, 254); // blue-200
  doc.setLineWidth(0.45);
  doc.roundedRect(cardX, eventBoxY, cardWidth, eventBoxHeight, 3, 3, 'FD');

  // Vibrant left accent stripe on event card
  doc.setFillColor(37, 99, 235); // blue-600
  doc.roundedRect(cardX, eventBoxY, 2.5, eventBoxHeight, 1.2, 1.2, 'F');

  let cursorY = eventBoxY + 6.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(cappedTitleLines, cardX + 6.5, cursorY);
  cursorY += cappedTitleLines.length * 4.7 + 1.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(29, 78, 216);
  doc.text(`Sana: ${cleanDate}   |   Vaqt: ${cleanTime}`, cardX + 6.5, cursorY);
  cursorY += 4.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(51, 65, 85);
  doc.text(locationLines, cardX + 6.5, cursorY);

  // Ticket Tear-Line Perforation Separator
  const tearY = eventBoxY + eventBoxHeight + 5.5;
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  for (let dashX = cardX + 2; dashX < cardX + cardWidth - 2; dashX += 3.5) {
    doc.line(dashX, tearY, Math.min(dashX + 1.8, cardX + cardWidth - 2), tearY);
  }
  // Cutout circles on left/right border
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(37, 99, 235);
  doc.circle(outerMargin, tearY, 2.2, 'FD');
  doc.circle(pageWidth - outerMargin, tearY, 2.2, 'FD');

  // Student Information + Dedicated QR Card (guaranteed zero overlap)
  const studentBoxY = tearY + 5;
  const qrBoxSize = 35; // container width for QR card
  const qrInnerSize = 27;
  const qrBoxX = cardX + cardWidth - qrBoxSize - 3.5; // right aligned inside student card
  const leftTextStartX = cardX + 4.5;
  const labelX = leftTextStartX;
  const valueX = leftTextStartX + 27;
  const maxValueWidth = qrBoxX - valueX - 4; // strictly ends before QR box!

  // Pre-calculate rows so box height wraps everything comfortably
  const rawRows: Array<{ label: string; value: string; boldValue?: boolean }> = [
    { label: 'F.I.SH.:', value: sanitizeTicketText(student.fullName) || '-', boldValue: true },
    { label: "Yo'nalish:", value: sanitizeTicketText(student.facultyOrField) || '-' },
    {
      label: 'Kurs / Guruh:',
      value: `${student.course || '-'}-kurs  |  ${sanitizeTicketText(student.group) || '-'}-guruh`,
    },
  ];
  if (student.phone) {
    rawRows.push({ label: 'Telefon:', value: sanitizeTicketText(student.phone) });
  }
  if (student.customSupervisorName) {
    rawRows.push({ label: 'Ilmiy rahbar:', value: sanitizeTicketText(student.customSupervisorName) });
  }

  doc.setFontSize(7.8);
  const measuredRows = rawRows.map((row) => {
    doc.setFont('helvetica', row.boldValue ? 'bold' : 'normal');
    const wrapped: string[] = doc.splitTextToSize(row.value, maxValueWidth).slice(0, 2);
    return { ...row, lines: wrapped };
  });

  const rowsHeight = measuredRows.reduce((acc, r) => acc + Math.max(1, r.lines.length) * 4.1 + 2.4, 0);
  const studentBoxHeight = Math.max(rowsHeight + 16, qrBoxSize + 18);

  // Student container card
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.45);
  doc.roundedRect(cardX, studentBoxY, cardWidth, studentBoxHeight, 3.2, 3.2, 'FD');

  // Section header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(29, 78, 216);
  doc.text("ISHTIROKCHI TALABA MA'LUMOTLARI", leftTextStartX, studentBoxY + 6.8);

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.3);
  doc.line(leftTextStartX, studentBoxY + 9, qrBoxX - 4, studentBoxY + 9);

  // Draw student rows inside left column
  let stY = studentBoxY + 14;
  for (const row of measuredRows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(row.label, labelX, stY);

    doc.setFont('helvetica', row.boldValue ? 'bold' : 'normal');
    doc.setFontSize(row.boldValue ? 8.1 : 7.7);
    doc.setTextColor(15, 23, 42);
    doc.text(row.lines, valueX, stY);

    stY += Math.max(1, row.lines.length) * 4.1 + 2.4;
  }

  // Dedicated Bright QR Card on right
  const qrCardY = studentBoxY + 4;
  const qrCardH = studentBoxHeight - 8;
  doc.setFillColor(239, 246, 255); // bright blue-50
  doc.setDrawColor(59, 130, 246); // blue-500
  doc.setLineWidth(0.5);
  doc.roundedRect(qrBoxX, qrCardY, qrBoxSize, qrCardH, 3, 3, 'FD');

  const origin = typeof window !== 'undefined' && window.location.origin ? window.location.origin : '';
  const qrVerificationData = `${origin}/#event/${encodeURIComponent(event.id)}?student=${encodeURIComponent(student.id)}`;

  try {
    const qrDataUrl = await QRCode.toDataURL(qrVerificationData, {
      margin: 1,
      width: 240,
      color: {
        dark: '#1d4ed8',
        light: '#ffffff',
      },
    });

    const qrImgX = qrBoxX + (qrBoxSize - qrInnerSize) / 2;
    const qrImgY = qrCardY + 3.5;

    // White backing pad for crisp QR scanning
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(qrImgX - 1.2, qrImgY - 1.2, qrInnerSize + 2.4, qrInnerSize + 2.4, 1.5, 1.5, 'F');
    doc.addImage(qrDataUrl, 'PNG', qrImgX, qrImgY, qrInnerSize, qrInnerSize);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(29, 78, 216);
    doc.text('KIRISH QR-KODI', qrBoxX + qrBoxSize / 2, qrImgY + qrInnerSize + 4.8, { align: 'center' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.4);
    doc.setTextColor(71, 85, 105);
    doc.text('Davomat uchun skanerlang', qrBoxX + qrBoxSize / 2, qrImgY + qrInnerSize + 8.2, { align: 'center' });
  } catch (qrErr) {
    console.warn('QR code generation for pass note:', qrErr);
  }

  // Bright Notice & Instructions Card (dynamically wrapped!)
  const noticeY = studentBoxY + studentBoxHeight + 5;
  const instructions = [
    '1. Ushbu chipta tadbir yoki olimpiada auditoriyasiga kirish uchun rasmiy ruxsatnomadir.',
    '2. Tadbir boshlanishidan 15 daqiqa oldin shaxsni tasdiqlovchi hujjat bilan keling.',
    "3. Natijalar va elektron sertifikatlar platformadagi shaxsiy kabinetingizda e'lon qilinadi.",
  ];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  const wrappedInstructions: string[][] = instructions.map((ins) =>
    doc.splitTextToSize(ins, cardWidth - 11)
  );
  const totalInstructionLines = wrappedInstructions.reduce((sum, lines) => sum + lines.length, 0);
  const noticeHeight = 9 + totalInstructionLines * 3.5 + 3;

  doc.setFillColor(254, 249, 195); // bright sunny yellow-100
  doc.setDrawColor(245, 158, 11); // amber-500
  doc.setLineWidth(0.45);
  doc.roundedRect(cardX, noticeY, cardWidth, noticeHeight, 2.8, 2.8, 'FD');

  doc.setFillColor(245, 158, 11);
  doc.roundedRect(cardX, noticeY, 2.2, noticeHeight, 1, 1, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(146, 64, 14); // amber-900
  doc.text('MUHIM ESLATMA:', cardX + 5.5, noticeY + 5.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.6);
  doc.setTextColor(120, 53, 15);
  let insY = noticeY + 9.8;
  for (const lines of wrappedInstructions) {
    doc.text(lines, cardX + 5.5, insY);
    insY += lines.length * 3.5 + 0.8;
  }

  // Clean Footer
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6);
  doc.setTextColor(100, 116, 139);
  const nowStr = sanitizeTicketText(new Date().toLocaleString('en-GB'));
  const shortId = sanitizeTicketText(event.id).slice(0, 8);
  const shortStudent = sanitizeTicketText(student.id).slice(0, 6);
  doc.text(
    `Chop etilgan: ${nowStr}  |  TKTI Yangiyer filiali  |  Chipta ID: ${shortId}-${shortStudent}`,
    pageWidth / 2,
    pageHeight - 10,
    { align: 'center' }
  );

  const sanitizedFileName = (sanitizeTicketText(student.fullName) || 'Talaba').replace(/[^a-zA-Z0-9_]/g, '_');
  doc.save(`Ishtirokchi_Chiptasi_${sanitizedFileName}.pdf`);
}
