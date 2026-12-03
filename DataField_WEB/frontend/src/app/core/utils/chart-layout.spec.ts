import { autoChartKind, chartLayout } from './chart-layout';

const nombres = (n: number) => Array.from({ length: n }, (_, i) => `Opción ${i + 1}`);

describe('chartLayout', () => {
  it('elige anillo con hasta 6 opciones con respuestas y barras con más; selección múltiple siempre barras', () => {
    expect(autoChartKind('SINGLE_CHOICE', 6)).toBe('donut');
    expect(autoChartKind('SINGLE_CHOICE', 7)).toBe('bars');
    expect(autoChartKind('LIKERT', 3)).toBe('donut');
    expect(autoChartKind('MULTIPLE_CHOICE', 2)).toBe('bars');
  });

  it('cuenta solo las opciones con respuestas: 13 opciones con 2 respondidas es un anillo', () => {
    const categories = nombres(13);
    const values = categories.map((_, i) => (i === 3 ? 9 : i === 12 ? 29 : 0));
    const layout = chartLayout(categories, values, { type: 'SINGLE_CHOICE' });

    expect(layout.kind).toBe('donut');
    expect(layout.total).toBe(38);
    expect(layout.visible.map((r) => [r.category, r.value, r.share])).toEqual([
      ['Opción 13', 29, 76.3],
      ['Opción 4', 9, 23.7],
    ]);
    expect(layout.zeros).toHaveLength(11);
    expect(layout.othersRow).toBeNull();
  });

  it('con muchas opciones respondidas usa barras, ordena de mayor a menor y junta el resto en «Otras»', () => {
    const categories = nombres(40);
    const values = categories.map((_, i) => (i < 30 ? i + 1 : 0)); // la 30 tiene más
    const layout = chartLayout(categories, values, { type: 'SINGLE_CHOICE' });

    expect(layout.kind).toBe('bars');
    expect(layout.visible).toHaveLength(10);
    expect(layout.visible[0]).toEqual({ category: 'Opción 30', value: 30, share: expect.any(Number) });
    expect(layout.others).toHaveLength(20);
    expect(layout.othersRow?.value).toBe(layout.others.reduce((s, r) => s + r.value, 0));
    expect(layout.zeros).toHaveLength(10);
  });

  it('no crea «Otras» para una sola opción sobrante', () => {
    const categories = nombres(11);
    const layout = chartLayout(categories, categories.map(() => 1), { type: 'SINGLE_CHOICE' });
    expect(layout.visible).toHaveLength(11);
    expect(layout.othersRow).toBeNull();
  });

  it('Likert conserva el orden de la escala; se puede pedir cualquier orden y tipo', () => {
    const categories = ['Nada', 'Poco', 'Mucho'];
    const values = [1, 5, 3];
    expect(chartLayout(categories, values, { type: 'LIKERT' }).visible.map((r) => r.category)).toEqual(categories);
    expect(chartLayout(categories, values, { type: 'LIKERT', order: 'count' }).visible.map((r) => r.category)).toEqual(['Poco', 'Mucho', 'Nada']);
    expect(chartLayout(categories, values, { type: 'LIKERT', choice: 'bars' }).kind).toBe('bars');
  });

  it('un anillo forzado con muchas opciones deja 6 porciones y el resto en «Otras»', () => {
    const categories = nombres(20);
    const layout = chartLayout(categories, categories.map(() => 2), { type: 'SINGLE_CHOICE', choice: 'donut' });
    expect(layout.kind).toBe('donut');
    expect(layout.visible).toHaveLength(6);
    expect(layout.othersRow).toEqual({ category: '', value: 28, share: 70 });
  });

  it('sin respuestas no hay filas', () => {
    const layout = chartLayout(['A', 'B'], [0, 0], { type: 'SINGLE_CHOICE' });
    expect(layout.total).toBe(0);
    expect(layout.rows).toEqual([]);
    expect(layout.zeros).toEqual(['A', 'B']);
  });
});
