export interface NumerableQuestion {
  id: string;
  order: number;
  section_name?: string | null;
  parent_question_id?: string | null;
}

/**
 * Numeración multinivel, igual que en el editor web: en la sección N las preguntas
 * son N.1, N.2… y sus subpreguntas N.1.1. Las preguntas sin sección se numeran 1, 2…
 * Las secciones se numeran en el orden en que aparecen.
 */
export function numerarPreguntas(questions: NumerableQuestion[]): Map<string, string> {
  const hijos = new Map<string | null, NumerableQuestion[]>();
  const ids = new Set(questions.map(q => q.id));
  for (const q of questions) {
    const padre = q.parent_question_id && ids.has(q.parent_question_id) ? q.parent_question_id : null;
    const lista = hijos.get(padre) ?? [];
    lista.push(q);
    hijos.set(padre, lista);
  }
  for (const lista of hijos.values()) lista.sort((a, b) => a.order - b.order);

  const numeros = new Map<string, string>();
  const recorrer = (q: NumerableQuestion, ruta: number[]): void => {
    numeros.set(q.id, ruta.join('.'));
    (hijos.get(q.id) ?? []).forEach((hijo, i) => recorrer(hijo, [...ruta, i + 1]));
  };

  const numeroSeccion = new Map<string, number>();
  const contadores = new Map<string, number>();
  for (const raiz of hijos.get(null) ?? []) {
    const seccion = (raiz.section_name ?? '').trim();
    if (seccion && !numeroSeccion.has(seccion)) numeroSeccion.set(seccion, numeroSeccion.size + 1);
    const posicion = (contadores.get(seccion) ?? 0) + 1;
    contadores.set(seccion, posicion);
    const n = numeroSeccion.get(seccion);
    recorrer(raiz, n ? [n, posicion] : [posicion]);
  }
  return numeros;
}
