import { DEPARTMENTS } from './departments.js';

/**
 * Escape raw text for inclusion inside PDF literal string parentheses: ( ... )
 */
function escapePdfText(str) {
  if (typeof str !== 'string') return '';
  return str
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\r/g, '')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, ' '); // Replace non-Latin/control chars with spaces for standard Helvetica
}

/**
 * Word wrap text into lines with a maximum character width.
 */
function wrapLines(text, maxChars = 75) {
  if (!text) return [];
  const rawLines = text.split('\n');
  const out = [];

  for (const raw of rawLines) {
    const trimmed = raw.trimEnd();
    if (!trimmed) {
      out.push('');
      continue;
    }
    const words = trimmed.split(' ');
    let current = '';

    for (const w of words) {
      if (!current) {
        current = w;
      } else if ((current + ' ' + w).length <= maxChars) {
        current += ' ' + w;
      } else {
        out.push(current);
        current = w;
      }
    }
    if (current) out.push(current);
  }
  return out;
}

/**
 * Pure JavaScript PDF 1.4 Document Builder.
 * Produces valid, standard, multi-page PDF byte streams with Helvetica/Helvetica-Bold fonts.
 */
class SimplePdfBuilder {
  constructor({ title = 'RTI Document', subject = 'RTI' } = {}) {
    this.title = title;
    this.subject = subject;
    this.pages = []; // Array of line commands per page
    this.currentPageLines = [];
    this.maxLinesPerPage = 44;
  }

  addPage() {
    if (this.currentPageLines.length > 0) {
      this.pages.push([...this.currentPageLines]);
      this.currentPageLines = [];
    }
  }

  addHeader(text, isBold = true) {
    this.checkPageSpace(2);
    this.currentPageLines.push({ type: 'header', text, isBold });
  }

  addText(text, { isBold = false, isMuted = false } = {}) {
    const lines = wrapLines(text, 78);
    for (const line of lines) {
      this.checkPageSpace(1);
      this.currentPageLines.push({ type: 'text', text: line, isBold, isMuted });
    }
  }

  addEmptyLine() {
    this.checkPageSpace(1);
    this.currentPageLines.push({ type: 'empty' });
  }

  addDivider() {
    this.checkPageSpace(1);
    this.currentPageLines.push({ type: 'divider' });
  }

  checkPageSpace(linesNeeded) {
    if (this.currentPageLines.length + linesNeeded > this.maxLinesPerPage) {
      this.addPage();
    }
  }

  build() {
    if (this.currentPageLines.length > 0) {
      this.pages.push([...this.currentPageLines]);
      this.currentPageLines = [];
    }
    if (this.pages.length === 0) {
      this.pages.push([]);
    }

    const totalPages = this.pages.length;
    const pageObjects = [];
    const contentObjects = [];

    // Page dimensions (A4 in points: 595.28 x 841.89)
    const pageWidth = 595.28;
    const pageHeight = 841.89;
    const marginX = 48;
    const marginTop = 790;
    const lineHeight = 15;

    for (let pageIdx = 0; pageIdx < totalPages; pageIdx++) {
      const lines = this.pages[pageIdx];
      let stream = '';

      // Top decorative header bar
      stream += `0.15 0.25 0.55 rg 48 805 499 3 re f\n`;

      // Header letterhead text
      stream += `BT /F2 13 Tf 0.15 0.2 0.45 rg 48 815 Td (${escapePdfText(this.title)}) Tj ET\n`;
      stream += `BT /F1 8 Tf 0.45 0.45 0.45 rg 400 815 Td (Right to Information Act 2005) Tj ET\n`;

      // Running page content
      let currentY = marginTop - 20;

      for (const item of lines) {
        if (item.type === 'empty') {
          currentY -= lineHeight * 0.7;
          continue;
        }

        if (item.type === 'divider') {
          stream += `0.85 0.85 0.85 RG 48 ${currentY} m 547 ${currentY} l S\n`;
          currentY -= lineHeight * 0.8;
          continue;
        }

        if (item.type === 'header') {
          currentY -= 5;
          const font = item.isBold ? '/F2' : '/F1';
          stream += `BT ${font} 11 Tf 0.1 0.15 0.35 rg ${marginX} ${currentY} Td (${escapePdfText(item.text)}) Tj ET\n`;
          currentY -= lineHeight * 1.1;
          continue;
        }

        const font = item.isBold ? '/F2' : '/F1';
        const color = item.isMuted ? '0.45 0.45 0.45' : '0.15 0.15 0.15';
        stream += `BT ${font} 9.5 Tf ${color} rg ${marginX} ${currentY} Td (${escapePdfText(item.text)}) Tj ET\n`;
        currentY -= lineHeight;
      }

      // Footer
      const footerY = 35;
      stream += `0.8 0.8 0.8 RG 48 ${footerY + 12} m 547 ${footerY + 12} l S\n`;
      stream += `BT /F1 8 Tf 0.5 0.5 0.5 rg 48 ${footerY} Td (${escapePdfText('Generated via National RTI-AI Portal - Certified Statutory Copy')}) Tj ET\n`;
      stream += `BT /F1 8 Tf 0.5 0.5 0.5 rg 480 ${footerY} Td (Page ${pageIdx + 1} of ${totalPages}) Tj ET\n`;

      contentObjects.push(stream);
    }

    // Assemble PDF 1.4 objects
    // Obj 1: Catalog
    // Obj 2: Pages
    // For each page:
    //   Obj (3 + 2*i): Page
    //   Obj (4 + 2*i): Contents
    // Obj Font1, Font2

    const objects = [];
    const font1Id = 3 + totalPages * 2;
    const font2Id = font1Id + 1;

    // Catalog (1 0 obj)
    objects[1] = `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`;

    // Pages (2 0 obj)
    const pageKids = [];
    for (let i = 0; i < totalPages; i++) {
      pageKids.push(`${3 + i * 2} 0 R`);
    }
    objects[2] = `2 0 obj\n<< /Type /Pages /Kids [${pageKids.join(' ')}] /Count ${totalPages} >>\nendobj\n`;

    // Page and Content streams
    for (let i = 0; i < totalPages; i++) {
      const pageObjId = 3 + i * 2;
      const contentObjId = pageObjId + 1;
      const contentStream = contentObjects[i];
      const streamLen = Buffer.byteLength(contentStream, 'utf8');

      objects[pageObjId] = `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentObjId} 0 R >>\nendobj\n`;

      objects[contentObjId] = `${contentObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${contentStream}\nendstream\nendobj\n`;
    }

    // Fonts
    objects[font1Id] = `${font1Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`;
    objects[font2Id] = `${font2Id} 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`;

    // Cross-reference table
    let body = `%PDF-1.4\n%\xE2\xE3\xCF\xD3\n`;
    const xrefOffsets = [0];

    for (let id = 1; id < objects.length; id++) {
      xrefOffsets[id] = Buffer.byteLength(body, 'utf8');
      body += objects[id];
    }

    const startXref = Buffer.byteLength(body, 'utf8');
    body += `xref\n0 ${objects.length}\n`;
    body += `0000000000 65535 f \n`;
    for (let id = 1; id < objects.length; id++) {
      body += `${String(xrefOffsets[id]).padStart(10, '0')} 00000 n \n`;
    }

    body += `trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${startXref}\n%%EOF\n`;
    return Buffer.from(body, 'utf8');
  }
}

/**
 * Generate a PDF for a submitted RTI Application.
 */
export function generateRtiApplicationPdf(application) {
  const dept = DEPARTMENTS.find((d) => d.id === application.departmentId) || { name: application.departmentId };
  const builder = new SimplePdfBuilder({
    title: 'RTI APPLICATION RECEIPT & DETAILS',
    subject: application.subject,
  });

  builder.addHeader('RIGHT TO INFORMATION APPLICATION DETAILS (SECTION 6(1))', true);
  builder.addDivider();

  builder.addText(`Application Number: ${application.id}`, { isBold: true });
  builder.addText(`Date of Submission: ${new Date(application.createdAt).toLocaleString('en-IN')}`);
  builder.addText(`Statutory Due Date: ${new Date(application.dueDate).toLocaleDateString('en-IN')}`);
  builder.addText(`Current Status: ${application.status.toUpperCase()}`, { isBold: true });
  builder.addText(`Public Authority: ${dept.name}`);
  builder.addEmptyLine();

  builder.addHeader('APPLICANT PARTICULARS', true);
  builder.addDivider();
  builder.addText(`Applicant Name: ${application.applicantName}`);
  if (application.applicantEmail) {
    builder.addText(`Email Address: ${application.applicantEmail}`);
  }
  builder.addText(`Fee Paid: INR ${application.fee} ${application.bpl ? '(BPL Exemption Applied)' : '(Online Payment Receipt Generated)'}`);
  if (application.urgent) {
    builder.addText(`Urgency Flag: YES - Life or Liberty Concern (Section 7(1) 48-Hour Deadline)`, { isBold: true });
  }
  builder.addEmptyLine();

  builder.addHeader('SUBJECT OF REQUEST', true);
  builder.addDivider();
  builder.addText(application.subject, { isBold: true });
  builder.addEmptyLine();

  builder.addHeader('DETAILED INFORMATION REQUESTED', true);
  builder.addDivider();
  builder.addText(application.description);
  builder.addEmptyLine();

  if (Array.isArray(application.documents) && application.documents.length > 0) {
    builder.addHeader('SUPPORTING DOCUMENTS ATTACHED', true);
    builder.addDivider();
    application.documents.forEach((d, idx) => {
      builder.addText(`${idx + 1}. ${d.fileName} (${(d.fileSize / 1024).toFixed(0)} KB)`);
    });
    builder.addEmptyLine();
  }

  if (Array.isArray(application.timeline) && application.timeline.length > 0) {
    builder.addHeader('ACTION & PROCESSING TIMELINE', true);
    builder.addDivider();
    application.timeline.forEach((t) => {
      builder.addText(`• [${new Date(t.at).toLocaleDateString('en-IN')}] ${t.status.toUpperCase()}: ${t.note}`);
    });
  }

  return builder.build();
}

/**
 * Generate a PDF for an Official RTI Response.
 */
export function generateRtiResponsePdf(application) {
  if (application.status !== 'responded' && application.status !== 'rejected') {
    throw new Error('No official decision or response has been recorded for this application.');
  }

  const dept = DEPARTMENTS.find((d) => d.id === application.departmentId) || { name: application.departmentId };
  const isRejected = application.status === 'rejected';

  const builder = new SimplePdfBuilder({
    title: isRejected ? 'OFFICIAL RTI REJECTION ORDER' : 'OFFICIAL RTI RESPONSE & DISCLOSURE',
    subject: application.subject,
  });

  builder.addHeader(
    isRejected
      ? 'ORDER OF REJECTION UNDER RIGHT TO INFORMATION ACT 2005'
      : 'OFFICIAL INFORMATION DISCLOSURE UNDER RTI ACT 2005',
    true
  );
  builder.addDivider();

  builder.addText(`RTI Application Reference: ${application.id}`, { isBold: true });
  builder.addText(`Public Authority / Department: ${dept.name}`);
  builder.addText(`Date of Original Request: ${new Date(application.createdAt).toLocaleDateString('en-IN')}`);
  builder.addText(`Date of Decision / Response: ${application.responseDate ? new Date(application.responseDate).toLocaleString('en-IN') : 'N/A'}`);
  builder.addText(`Applicant: ${application.applicantName}`);
  builder.addEmptyLine();

  builder.addHeader('SUBJECT MATTER', true);
  builder.addDivider();
  builder.addText(application.subject, { isBold: true });
  builder.addEmptyLine();

  builder.addHeader('ORIGINAL REQUEST', true);
  builder.addDivider();
  builder.addText(application.description, { isMuted: true });
  builder.addEmptyLine();

  builder.addHeader(isRejected ? 'REASONS FOR REJECTION' : 'DECISION AND POINT-WISE INFORMATION', true);
  builder.addDivider();
  const responseContent = isRejected
    ? application.rejectionReason || application.finalResponse || 'Request rejected under applicable provisions.'
    : application.finalResponse || 'No details provided.';
  builder.addText(responseContent);
  builder.addEmptyLine();

  builder.addHeader('STATUTORY RIGHT OF FIRST APPEAL', true);
  builder.addDivider();
  builder.addText(
    'If you are aggrieved by this decision or incomplete disclosure, you may prefer a First Appeal under Section 19(1) of the Right to Information Act 2005 within thirty (30) days from receipt of this reply before the First Appellate Authority of this Department.',
    { isMuted: false }
  );

  return builder.build();
}
