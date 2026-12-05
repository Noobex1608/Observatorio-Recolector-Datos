import { cleanLikertNotes } from './likert-notes';

describe('Observaciones por fila de la matriz Likert', () => {
  const matriz = { id: 'm', likert_rows: ['Pertinencia', 'Rigor'] };

  it('deja el texto recortado de filas existentes y descarta lo vacío', () => {
    expect(cleanLikertNotes({ m: { Pertinencia: '  Falta tesis  ', Rigor: '   ', Otra: 'x' } }, [matriz]))
      .toEqual({ m: { Pertinencia: 'Falta tesis' } });
  });

  it('sin texto, o de preguntas que no corresponden, no envía nada', () => {
    expect(cleanLikertNotes({ m: { Rigor: '' } }, [matriz])).toBeNull();
    expect(cleanLikertNotes({ oculta: { Rigor: 'x' } }, [matriz])).toBeNull();
    expect(cleanLikertNotes(undefined, [matriz])).toBeNull();
  });

  it('lee las filas también del formato del editor ({ rows, columns })', () => {
    expect(cleanLikertNotes({ m: { A: 'nota' } }, [{ id: 'm', options: { rows: ['A'], columns: ['1'] } }]))
      .toEqual({ m: { A: 'nota' } });
  });
});
