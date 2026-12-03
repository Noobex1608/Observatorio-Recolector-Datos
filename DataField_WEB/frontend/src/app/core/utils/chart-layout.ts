/**
 * Cómo se muestra la distribución de una pregunta de opciones, igual en pantalla y en el PDF.
 *
 * - Automático: anillo con hasta 6 opciones con respuestas; con más, barras horizontales. Selección
 *   múltiple siempre en barras (sus porcentajes no suman 100 %, un anillo engaña).
 * - Orden: por cantidad (mayor primero), salvo Likert, que conserva el orden de la escala.
 * - Las opciones sin respuestas se cuentan aparte (no ocupan la lista).
 * - Se muestran las primeras `maxRows` y el resto se junta en «Otras».
 */

export type ChartKind = 'donut' | 'bars';
export type ChartChoice = 'auto' | ChartKind;
export type ChartOrder = 'count' | 'form';

/** Hasta cuántas opciones con respuestas el anillo se sigue leyendo bien. */
export const MAX_DONUT_SLICES = 6;
/** Filas visibles antes de juntar el resto en «Otras». */
export const MAX_CHART_ROWS = 10;

export interface ChartRow {
  category: string;
  value: number;
  /** Porcentaje sobre el total (0-100, con un decimal). */
  share: number;
}

export interface ChartLayout {
  kind: ChartKind;
  order: ChartOrder;
  total: number;
  /** Filas con respuestas, en el orden pedido. */
  rows: ChartRow[];
  /** Las primeras filas que caben (las demás van en `others`). */
  visible: ChartRow[];
  /** Filas que se juntan en «Otras». */
  others: ChartRow[];
  /** Suma de `others`, como una fila más. Null si no hay. */
  othersRow: ChartRow | null;
  /** Opciones configuradas que nadie eligió. */
  zeros: string[];
}

export function autoChartKind(type: string, withAnswers: number): ChartKind {
  if (type === 'MULTIPLE_CHOICE') return 'bars';
  return withAnswers <= MAX_DONUT_SLICES ? 'donut' : 'bars';
}

export function defaultChartOrder(type: string): ChartOrder {
  return type === 'LIKERT' ? 'form' : 'count';
}

function share(value: number, total: number): number {
  return total > 0 ? Math.round((value / total) * 1000) / 10 : 0;
}

export function chartLayout(
  categories: string[],
  values: number[],
  options: { type: string; choice?: ChartChoice; order?: ChartOrder; maxRows?: number },
): ChartLayout {
  const total = values.reduce((sum, value) => sum + (value > 0 ? value : 0), 0);
  const all = categories.map((category, index) => ({ category, value: Math.max(0, values[index] ?? 0), index }));
  const answered = all.filter((row) => row.value > 0);
  const zeros = all.filter((row) => row.value === 0).map((row) => row.category);
  const order = options.order ?? defaultChartOrder(options.type);
  const choice = options.choice ?? 'auto';
  const kind = choice === 'auto' ? autoChartKind(options.type, answered.length) : choice;

  if (order === 'count') answered.sort((a, b) => b.value - a.value || a.index - b.index);
  const rows = answered.map(({ category, value }) => ({ category, value, share: share(value, total) }));

  // Un anillo con muchos colores no se lee: si se forzó, se queda con las primeras y el resto en «Otras».
  const limit = kind === 'donut' ? MAX_DONUT_SLICES : (options.maxRows ?? MAX_CHART_ROWS);
  // Si solo sobraría una, se muestra: «Otras (1)» no ahorra nada.
  const cut = rows.length > limit + 1 ? limit : rows.length;
  const visible = rows.slice(0, cut);
  const others = rows.slice(cut);
  const othersValue = others.reduce((sum, row) => sum + row.value, 0);

  return {
    kind,
    order,
    total,
    rows,
    visible,
    others,
    othersRow: others.length ? { category: '', value: othersValue, share: share(othersValue, total) } : null,
    zeros,
  };
}

/**
 * Colores del anillo (máx. 6 porciones), alternando claros, oscuros y rojo para que dos porciones
 * vecinas no se confundan. «Otras» va en gris. Los usan la pantalla y el PDF.
 */
export const DONUT_COLORS = ['#0059A8', '#46A4FF', '#BC1421', '#00366F', '#86C3FF', '#D83B47'];
export const OTHERS_COLOR = '#94A3B8';
