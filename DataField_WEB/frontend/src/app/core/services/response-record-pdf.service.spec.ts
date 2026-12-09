import { TestBed } from '@angular/core/testing';
import { FormQuestion } from './form.service';
import {
  answeredSignature,
  recordFileName,
  recordRows,
  ResponseRecord,
  ResponseRecordPdfService,
} from './response-record-pdf.service';
import { provideSpanishTranslations } from '../../testing/spanish-translations';

const questions = [
  { id: 'nota', type: 'NOTE', label: 'Instrucciones', order: 0 },
  { id: 'nombre', type: 'TEXT', label: 'Nombre del experto', order: 1 },
  { id: 'nivel', type: 'SINGLE_CHOICE', label: 'Pertinencia', order: 2 },
  { id: 'foto', type: 'MULTIMEDIA', label: 'Evidencia', order: 3 },
  { id: 'vacia', type: 'TEXT', label: 'Comentario opcional', order: 4 },
  { id: 'firma', type: 'SIGNATURE', label: 'Firma', order: 5 },
] as unknown as FormQuestion[];

const response: ResponseRecord = {
  id: '01a2b3c4-d5e6-7f80-9a0b-1c2d3e4f5a6b',
  submitted_at: '2026-12-09T15:30:00Z',
  answers: { nombre: 'Dra. Ana Pérez', nivel: 'Alta', foto: 'foto.jpg', vacia: '-', firma: 'firma' },
  rawAnswers: { nombre: 'Dra. Ana Pérez', nivel: 'Alta', foto: { path: 'x.jpg' }, vacia: '', firma: { path: 'f.png' } },
};

/** PNG de 1×1 válido. */
const PIXEL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

describe('Registro de respuesta en PDF', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideSpanishTranslations() }));

  it('lista las respuestas sin notas ni firma, con archivos y vacías bien rotulados', () => {
    expect(recordRows(questions, response, { noAnswer: 'Sin respuesta', file: 'Archivo' })).toEqual([
      { label: 'Nombre del experto', value: 'Dra. Ana Pérez' },
      { label: 'Pertinencia', value: 'Alta' },
      { label: 'Evidencia', value: 'Archivo' },
      { label: 'Comentario opcional', value: 'Sin respuesta' },
    ]);
    expect(answeredSignature(questions, response)?.id).toBe('firma');
    expect(answeredSignature(questions, { ...response, rawAnswers: {} })).toBeNull();
  });

  it('nombra el archivo con el formulario y el registro, sin acentos', () => {
    expect(recordFileName('Instrumento de Validación (Juicio de Expertos)', response.id))
      .toBe('registro-instrumento-de-validacion-juicio-de-expertos-01a2b3c4.pdf');
  });

  it('genera un PDF de texto con las respuestas, el bloque de firma y el registro en el pie', () => {
    const service = TestBed.inject(ResponseRecordPdfService);
    const doc = service.build({
      form: { id: 'f1', title: 'Juicio de expertos', project: { id: 'p1', name: 'Plataforma Viva' } } as never,
      questions, response, collector: 'Luis Encuestador', zone: null, signatureImage: null, signatureUnavailable: false,
    });
    const pdf = doc.output();

    expect(pdf.startsWith('%PDF-')).toBe(true);
    for (const text of ['Registro de respuestas', 'Juicio de expertos', 'Plataforma Viva', 'Luis Encuestador', 'Pertinencia', 'Alta',
      'Firma del encuestado', 'Firma manuscrita o electr', 'Nombre:', 'C.I.:', 'Fecha:', `Registro ${response.id}`]) {
      expect(pdf, text).toContain(text);
    }
    expect(pdf).not.toContain('/Subtype /Image');
  });

  it('pone la firma capturada en la encuesta dentro del bloque de firma', () => {
    const service = TestBed.inject(ResponseRecordPdfService);
    const pdf = service.build({
      form: null, questions, response, collector: null, zone: 'Zona Norte', signatureImage: PIXEL, signatureUnavailable: false,
    }).output();

    expect(pdf).toContain('/Subtype /Image');
    expect(pdf).toContain('Firma registrada en la encuesta');
    expect(pdf).toContain('Zona Norte');
    expect(pdf).toContain('Encuesta p');
  });
});
