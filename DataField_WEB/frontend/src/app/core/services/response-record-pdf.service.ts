import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Form, FormQuestion } from './form.service';

/** Una respuesta tal como la muestra la vista de respuestas. */
export interface ResponseRecord {
  id: string;
  submitted_at: string;
  /** Texto ya formateado por pregunta (lo que se ve en la tabla de respuestas). */
  answers: Record<string, string>;
  rawAnswers: Record<string, unknown>;
}

export interface ResponseRecordPdfInput {
  form: Form | null;
  questions: FormQuestion[];
  response: ResponseRecord;
  collector: string | null;
  zone: string | null;
  /** Imagen de la firma capturada en la encuesta (data URL PNG/JPEG), si la hay y se pudo cargar. */
  signatureImage: string | null;
  /** La encuesta tiene firma pero no se pudo descargar la imagen. */
  signatureUnavailable: boolean;
}

/** Preguntas que van en la tabla: sin notas (no son respuestas) y sin la firma (va en su propio bloque). */
export function recordRows(
  questions: FormQuestion[],
  response: ResponseRecord,
  labels: { noAnswer: string; file: string },
): { label: string; value: string }[] {
  return [...questions]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .filter((question) => question.type !== 'NOTE' && question.type !== 'SIGNATURE')
    .map((question) => {
      const raw = response.rawAnswers?.[question.id];
      const empty = raw === null || raw === undefined || raw === '' || (Array.isArray(raw) && raw.length === 0);
      let value = (response.answers?.[question.id] ?? '').trim();
      if (question.type === 'MULTIMEDIA') value = empty ? '' : labels.file;
      return { label: question.label, value: empty || !value || value === '-' ? labels.noAnswer : value };
    });
}

/** La primera pregunta de firma con respuesta, si la hay. */
export function answeredSignature(questions: FormQuestion[], response: ResponseRecord): FormQuestion | null {
  return questions.find((question) => {
    if (question.type !== 'SIGNATURE') return false;
    const raw = response.rawAnswers?.[question.id];
    return raw !== null && raw !== undefined && raw !== '';
  }) ?? null;
}

/** Nombre de archivo sin acentos ni signos: «registro-juicio-de-expertos-1a2b3c4d.pdf». */
export function recordFileName(title: string, responseId: string): string {
  const slug = title.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'formulario';
  return `registro-${slug}-${responseId.replace(/-/g, '').slice(0, 8)}.pdf`;
}

/**
 * Registro de una respuesta en PDF para firmar a mano o con firma electrónica (p. ej. FirmaEC).
 * Es un PDF de texto (no una imagen de la pantalla) y deja libre el espacio de la firma, para que el
 * firmador pueda estampar la firma visible ahí. Si la encuesta ya trae una firma dibujada, se incluye.
 */
@Injectable({ providedIn: 'root' })
export class ResponseRecordPdfService {
  private readonly i18n = inject(TranslateService);

  build(input: ResponseRecordPdfInput): jsPDF {
    const t = (key: string, params?: Record<string, unknown>): string => this.i18n.instant(key, params);
    const locale = this.i18n.getCurrentLang() === 'en' ? 'en-US' : 'es-EC';
    const date = (value: string | Date) => new Date(value).toLocaleString(locale, {
      day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
    });

    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 16;
    const contentWidth = pageWidth - margin * 2;
    const primary: [number, number, number] = [30, 58, 138];
    const dark: [number, number, number] = [15, 23, 42];
    const muted: [number, number, number] = [100, 116, 139];
    const title = input.form?.title || t('responseRecord.defaultForm');
    let y = margin;

    doc.setProperties({ title: `${t('responseRecord.title')} - ${title}`, subject: input.response.id, creator: 'ULEAM DataField' });

    // Encabezado institucional
    doc.setFillColor(...primary);
    doc.rect(margin, y, contentWidth, 3, 'F');
    y += 8;
    doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...primary);
    doc.text(t('pdfReport.university'), margin, y);
    doc.setFont('helvetica', 'normal').setFontSize(8).setTextColor(...muted);
    doc.text(t('pdfReport.platform'), margin, y + 4);
    doc.text(t('pdfReport.issuedAt', { date: date(new Date()) }), pageWidth - margin, y, { align: 'right' });
    y += 13;

    doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...dark);
    doc.text(t('responseRecord.title'), margin, y);
    y += 6;
    doc.setFont('helvetica', 'normal').setFontSize(11).setTextColor(...primary);
    const titleLines = doc.splitTextToSize(title, contentWidth);
    doc.text(titleLines, margin, y);
    y += titleLines.length * 5 + 3;

    // Datos del registro
    const meta: [string, string][] = [
      [t('responseRecord.meta.project'), input.form?.project?.name || '—'],
      [t('responseRecord.meta.record'), input.response.id],
      [t('responseRecord.meta.submitted'), date(input.response.submitted_at)],
      [t('responseRecord.meta.collector'), input.collector || t('responseRecord.publicSurvey')],
    ];
    if (input.zone) meta.push([t('responseRecord.meta.zone'), input.zone]);
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin },
      body: meta.map(([label, value]) => [{ content: label, styles: { fontStyle: 'bold', textColor: dark } }, value]),
      theme: 'plain',
      styles: { fontSize: 9, cellPadding: { top: 1.2, bottom: 1.2, left: 0, right: 2 }, textColor: dark },
      columnStyles: { 0: { cellWidth: 38 } },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 5;

    // Preguntas y respuestas
    const rows = recordRows(input.questions, input.response, {
      noAnswer: t('responseRecord.noAnswer'),
      file: t('responseRecord.file'),
    });
    autoTable(doc, {
      startY: y,
      margin: { left: margin, right: margin, bottom: 18 },
      head: [[t('responseRecord.question'), t('responseRecord.answer')]],
      body: rows.map((row) => [row.label, row.value]),
      theme: 'grid',
      headStyles: { fillColor: primary, textColor: 255, fontStyle: 'bold', fontSize: 9.5 },
      styles: { fontSize: 9, cellPadding: 2.2, valign: 'top', textColor: dark, lineColor: [203, 213, 225], overflow: 'linebreak' },
      columnStyles: { 0: { cellWidth: contentWidth * 0.42, fontStyle: 'bold' } },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 8;

    // Declaración y bloque de firma: siempre juntos en la misma página.
    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(...dark);
    const declaration = doc.splitTextToSize(t('responseRecord.declaration'), contentWidth);
    const blockHeight = declaration.length * 4.5 + 70;
    if (y + blockHeight > pageHeight - 18) {
      doc.addPage();
      y = margin + 4;
    }
    doc.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(...dark);
    doc.text(declaration, margin, y);
    y += declaration.length * 4.5 + 6;

    const lineWidth = 80;
    const signatureTop = y;
    const signatureHeight = 26;
    if (input.signatureImage) {
      const props = doc.getImageProperties(input.signatureImage);
      const ratio = props.width / props.height;
      const height = Math.min(signatureHeight, lineWidth / ratio);
      const width = height * ratio;
      doc.addImage(input.signatureImage, props.fileType, margin + (lineWidth - width) / 2, signatureTop + signatureHeight - height, width, height);
    }
    y = signatureTop + signatureHeight + 1;
    doc.setDrawColor(...dark).setLineWidth(0.3);
    doc.line(margin, y, margin + lineWidth, y);
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...dark);
    doc.text(t('responseRecord.signature'), margin + lineWidth / 2, y + 4.5, { align: 'center' });
    doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...muted);
    const signatureNote = input.signatureImage
      ? t('responseRecord.signatureCaptured')
      : input.signatureUnavailable ? t('responseRecord.signatureUnavailable') : t('responseRecord.signatureHint');
    doc.text(doc.splitTextToSize(signatureNote, lineWidth + 10), margin + lineWidth / 2, y + 8.5, { align: 'center' });

    // Datos a completar a mano, a la derecha de la firma.
    const fieldsX = margin + lineWidth + 14;
    const fieldsWidth = pageWidth - margin - fieldsX;
    doc.setFont('helvetica', 'normal').setFontSize(9).setTextColor(...dark);
    [t('responseRecord.fields.name'), t('responseRecord.fields.id'), t('responseRecord.fields.date')].forEach((label, index) => {
      const lineY = signatureTop + 8 + index * 10;
      doc.text(label, fieldsX, lineY);
      const labelWidth = doc.getTextWidth(label) + 2;
      doc.line(fieldsX + labelWidth, lineY + 0.8, fieldsX + fieldsWidth, lineY + 0.8);
    });

    // Pie de página: identifica el registro en cada hoja (sirve si se imprime y se separan las hojas).
    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
      doc.setPage(page);
      doc.setFont('helvetica', 'normal').setFontSize(7.5).setTextColor(...muted);
      doc.text(t('responseRecord.footer', { id: input.response.id }), margin, pageHeight - 8);
      doc.text(t('responseRecord.page', { page, pages }), pageWidth - margin, pageHeight - 8, { align: 'right' });
    }

    return doc;
  }

  download(input: ResponseRecordPdfInput): void {
    this.build(input).save(recordFileName(input.form?.title || 'formulario', input.response.id));
  }
}
