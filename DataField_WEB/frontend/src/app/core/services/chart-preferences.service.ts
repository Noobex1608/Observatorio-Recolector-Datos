import { Injectable, signal } from '@angular/core';
import { ChartChoice, ChartOrder } from '@core/utils/chart-layout';

export interface ChartPreference {
  choice: ChartChoice;
  order?: ChartOrder;
}

const STORAGE_KEY = 'udf-chart-preferences';
/** Tope de preguntas recordadas, para que el almacenamiento no crezca sin fin. */
const MAX_ENTRIES = 500;

/**
 * Tipo de gráfico y orden elegidos por pregunta en el resumen de respuestas. Se guardan solo en este
 * navegador (cada persona ve como prefiera); el PDF usa lo mismo que se ve en pantalla.
 */
@Injectable({ providedIn: 'root' })
export class ChartPreferencesService {
  private readonly prefs = signal<Record<string, ChartPreference>>(this.read());

  get(questionId: string): ChartPreference {
    return this.prefs()[questionId] ?? { choice: 'auto' };
  }

  all(): Record<string, ChartPreference> {
    return this.prefs();
  }

  set(questionId: string, pref: ChartPreference): void {
    const next = { ...this.prefs() };
    if (pref.choice === 'auto' && !pref.order) delete next[questionId];
    else next[questionId] = pref;
    const keys = Object.keys(next);
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES))) delete next[key];
    this.prefs.set(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Sin almacenamiento (modo privado o bloqueado): la elección dura hasta recargar.
    }
  }

  private read(): Record<string, ChartPreference> {
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
      return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    } catch {
      return {};
    }
  }
}
