/**
 * Texto libre por fila de una matriz Likert con «columna de observaciones». Viaja en la respuesta
 * aparte de la escala (`_observaciones: { pregunta_id: { fila: texto } }`), así las estadísticas y
 * los gráficos siguen contando solo los valores de la escala.
 */
export const LIKERT_NOTES_KEY = '_observaciones';

type Notes = Record<string, Record<string, string>>;

interface NotesQuestion {
  id: string;
  likert_rows?: unknown;
  options?: unknown;
}

function rowsOf(question: NotesQuestion): string[] {
  if (Array.isArray(question.likert_rows)) return question.likert_rows.map(String);
  const options = question.options as { rows?: unknown } | null | undefined;
  return options && !Array.isArray(options) && Array.isArray(options.rows) ? options.rows.map(String) : [];
}

/**
 * Deja solo el texto (sin espacios sobrantes) de filas existentes de las preguntas dadas, que deben
 * ser las que tienen la columna y están visibles. Sin nada escrito devuelve null (no se envía).
 */
export function cleanLikertNotes(value: unknown, questions: NotesQuestion[]): Notes | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const result: Notes = {};
  for (const question of questions) {
    const rows = source[question.id];
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) continue;
    const valid = new Set(rowsOf(question));
    const kept: Record<string, string> = {};
    for (const [row, text] of Object.entries(rows as Record<string, unknown>)) {
      if (valid.has(row) && typeof text === 'string' && text.trim() !== '') kept[row] = text.trim().slice(0, 2000);
    }
    if (Object.keys(kept).length) result[question.id] = kept;
  }
  return Object.keys(result).length ? result : null;
}
