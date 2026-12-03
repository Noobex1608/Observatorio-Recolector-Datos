import { Component, computed, inject, input, signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { ChartPreferencesService } from '@core/services/chart-preferences.service';
import { ChartChoice, ChartOrder, DONUT_COLORS, OTHERS_COLOR, chartLayout, defaultChartOrder } from '@core/utils/chart-layout';

/**
 * Distribución de una pregunta de opciones. Elige solo entre anillo y barras (`chart-layout.ts`),
 * ordena por cantidad, separa las opciones sin respuestas y junta las sobrantes en «Otras».
 * Cada persona puede cambiar el tipo y el orden por pregunta; se recuerda en su navegador.
 */
@Component({
  selector: 'app-choice-chart',
  standalone: true,
  imports: [TranslateModule],
  template: `
    <div class="chart-tools">
      <div class="segmented" role="group" [attr.aria-label]="'forms.responses.chart.kindLabel' | translate">
        @for (option of choices; track option) {
          <button type="button" [attr.aria-pressed]="choice() === option" (click)="setChoice(option)">
            {{ ('forms.responses.chart.kind.' + option) | translate }}
          </button>
        }
      </div>
      @if (layout().rows.length > 1) {
        <button type="button" class="order-btn" (click)="toggleOrder()"
          [title]="'forms.responses.chart.orderLabel' | translate">
          <span aria-hidden="true">⇅</span>
          {{ (layout().order === 'count' ? 'forms.responses.chart.orderCount' : 'forms.responses.chart.orderForm') | translate }}
        </button>
      }
    </div>

    @if (layout().total === 0) {
      <div class="chart-empty">
        <span></span>
        <p>{{ 'forms.responses.chart.noData' | translate }}</p>
      </div>
    } @else if (layout().kind === 'donut') {
      <div class="donut-layout">
        <div class="donut-wrap">
          <div class="donut" [style.background]="donutGradient()" aria-hidden="true">
            <span>
              <strong>{{ layout().total }}</strong>
              <small>{{ totalLabel() | translate }}</small>
            </span>
          </div>
        </div>
        <ul class="legend">
          @for (row of layout().visible; track row.category; let i = $index) {
            <li>
              <span class="dot" [style.background]="colors[i]"></span>
              <span class="label" [title]="row.category">{{ row.category }}</span>
              <strong>{{ row.value }} · {{ row.share }}%</strong>
            </li>
          }
          @if (layout().othersRow; as others) {
            <li>
              <span class="dot" [style.background]="othersColor"></span>
              <span class="label">{{ 'forms.responses.chart.others' | translate: { count: layout().others.length } }}</span>
              <strong>{{ others.value }} · {{ others.share }}%</strong>
            </li>
          }
        </ul>
      </div>
    } @else {
      <p class="bars-summary">
        <strong>{{ layout().total }}</strong> {{ totalLabel() | translate }}
        · {{ 'forms.responses.chart.topFrequency' | translate }}: <strong>{{ layout().rows[0]?.category }}</strong>
      </p>
      <ul class="bars">
        @for (row of barRows(); track row.category) {
          <li>
            <span class="label" [title]="row.category">{{ row.category }}</span>
            <strong>{{ row.value }} · {{ row.share }}%</strong>
            <span class="track"><span [style.width.%]="(row.value / maxValue()) * 100"></span></span>
          </li>
        }
        @if (layout().othersRow && !showOthers()) {
          <li class="others">
            <button type="button" class="link-btn" (click)="showOthers.set(true)" [attr.aria-expanded]="false">
              {{ 'forms.responses.chart.others' | translate: { count: layout().others.length } }}
            </button>
            <!-- Sin barra: es la suma de varias opciones y se vería más grande que cualquiera de ellas. -->
            <strong>{{ layout().othersRow!.value }} · {{ layout().othersRow!.share }}%</strong>
          </li>
        }
      </ul>
      @if (showOthers() && layout().others.length) {
        <button type="button" class="link-btn" (click)="showOthers.set(false)" [attr.aria-expanded]="true">
          {{ 'forms.responses.chart.hideOthers' | translate }}
        </button>
      }
    }

    @if (layout().zeros.length && layout().total > 0) {
      <div class="zeros">
        <button type="button" class="link-btn" (click)="showZeros.set(!showZeros())" [attr.aria-expanded]="showZeros()">
          {{ (showZeros() ? 'forms.responses.chart.hideZeros' : 'forms.responses.chart.showZeros') | translate: { count: layout().zeros.length } }}
        </button>
        @if (showZeros()) {
          <p>{{ layout().zeros.join(' · ') }}</p>
        }
      </div>
    }
  `,
  styles: [
    `
      :host { display: grid; gap: 0.85rem; }

      .chart-tools {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem;
      }

      .segmented {
        display: inline-flex;
        padding: 2px;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }

      .segmented button,
      .order-btn {
        min-height: 32px;
        padding: 0 0.7rem;
        border: 0;
        border-radius: calc(var(--radius-md) - 2px);
        background: transparent;
        color: var(--text-secondary);
        font: inherit;
        font-size: 0.78rem;
        font-weight: 600;
        cursor: pointer;
      }

      .segmented button[aria-pressed='true'] {
        background: var(--card-bg);
        color: var(--text-primary);
        box-shadow: 0 1px 2px rgb(15 23 42 / 0.12);
      }

      .order-btn { border: 1px solid var(--border-color); }
      .segmented button:hover, .order-btn:hover { color: var(--text-primary); }
      .segmented button:focus-visible, .order-btn:focus-visible, .link-btn:focus-visible {
        outline: 2px solid var(--focus-ring, var(--primary-color));
        outline-offset: 2px;
      }

      .donut-layout {
        display: grid;
        grid-template-columns: 150px minmax(0, 1fr);
        align-items: center;
        gap: 1.15rem;
      }

      .donut-wrap { display: grid; justify-items: center; }

      .donut {
        display: grid;
        width: min(150px, 100%);
        aspect-ratio: 1;
        place-items: center;
        border-radius: 50%;
      }

      .donut span {
        display: grid;
        place-items: center;
        width: 62%;
        aspect-ratio: 1;
        border-radius: var(--radius-full);
        background: var(--card-bg);
        text-align: center;
      }

      .donut strong { color: var(--text-primary); font-size: 1.35rem; font-weight: 700; line-height: 1; }
      .donut small { color: var(--text-tertiary); font-size: 0.68rem; font-weight: 700; }

      ul { display: grid; gap: 0.6rem; margin: 0; padding: 0; list-style: none; min-width: 0; }

      .legend li {
        display: grid;
        grid-template-columns: 10px minmax(0, 1fr) auto;
        align-items: center;
        gap: 0.55rem;
        font-size: 0.8125rem;
      }

      .dot { width: 10px; height: 10px; border-radius: var(--radius-full); }

      .label {
        overflow: hidden;
        color: var(--text-primary);
        font-weight: 600;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      li strong { color: var(--text-primary); font-variant-numeric: tabular-nums; white-space: nowrap; }

      .bars-summary { margin: 0; color: var(--text-secondary); font-size: 0.8125rem; }
      .bars-summary strong { color: var(--text-primary); }

      .bars li {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        column-gap: 0.75rem;
        row-gap: 0.3rem;
        font-size: 0.8125rem;
      }

      .track {
        grid-column: 1 / -1;
        height: 10px;
        overflow: hidden;
        border-radius: var(--radius-full);
        background: var(--bg-secondary);
      }

      .track span { display: block; height: 100%; border-radius: inherit; background: var(--primary-color, #0059a8); }

      .link-btn {
        justify-self: start;
        padding: 0;
        border: 0;
        background: none;
        color: var(--primary-color, #0059a8);
        font: inherit;
        font-size: 0.8125rem;
        font-weight: 600;
        text-align: left;
        cursor: pointer;
      }

      .link-btn:hover { text-decoration: underline; }

      .zeros { display: grid; gap: 0.35rem; }
      .zeros p { margin: 0; color: var(--text-secondary); font-size: 0.78rem; line-height: 1.5; }

      .chart-empty {
        display: grid;
        min-height: 160px;
        place-items: center;
        color: var(--text-tertiary);
        text-align: center;
      }

      .chart-empty span {
        width: 64px;
        height: 64px;
        border: 11px solid var(--bg-secondary);
        border-radius: var(--radius-full);
      }

      .chart-empty p { margin: 0; }

      @media (max-width: 620px) {
        .donut-layout { grid-template-columns: 1fr; }
      }
    `,
  ],
})
export class ChoiceChartComponent {
  private readonly preferences = inject(ChartPreferencesService);

  readonly questionId = input.required<string>();
  readonly type = input.required<string>();
  readonly categories = input<string[]>([]);
  readonly values = input<number[]>([]);

  protected readonly choices: ChartChoice[] = ['auto', 'donut', 'bars'];
  protected readonly colors = DONUT_COLORS;
  protected readonly othersColor = OTHERS_COLOR;
  protected readonly showOthers = signal(false);
  protected readonly showZeros = signal(false);
  /** Copia local de la preferencia para que la vista reaccione al cambiarla. */
  private readonly pref = signal<{ choice: ChartChoice; order?: ChartOrder } | null>(null);

  protected readonly choice = computed(() => (this.pref() ?? this.preferences.get(this.questionId())).choice);
  private readonly order = computed(() => (this.pref() ?? this.preferences.get(this.questionId())).order);

  readonly layout = computed(() =>
    chartLayout(this.categories(), this.values(), { type: this.type(), choice: this.choice(), order: this.order() }),
  );

  protected readonly barRows = computed(() => {
    const layout = this.layout();
    return this.showOthers() ? layout.rows : layout.visible;
  });

  protected readonly maxValue = computed(() => Math.max(1, ...this.layout().rows.map((row) => row.value)));

  protected readonly totalLabel = computed(() =>
    this.type() === 'MULTIPLE_CHOICE' ? 'forms.responses.chart.selections' : 'forms.responses.chart.responses',
  );

  protected readonly donutGradient = computed(() => {
    const layout = this.layout();
    const slices = [
      ...layout.visible.map((row, i) => ({ value: row.value, color: DONUT_COLORS[i % DONUT_COLORS.length] })),
      ...(layout.othersRow ? [{ value: layout.othersRow.value, color: OTHERS_COLOR }] : []),
    ];
    let cursor = 0;
    const stops = slices.map((slice) => {
      const start = cursor;
      cursor += (slice.value / layout.total) * 360;
      return `${slice.color} ${start}deg ${cursor}deg`;
    });
    return `conic-gradient(${stops.join(', ')})`;
  });

  protected setChoice(choice: ChartChoice): void {
    this.save({ choice, order: this.order() });
  }

  protected toggleOrder(): void {
    const next: ChartOrder = this.layout().order === 'count' ? 'form' : 'count';
    // Si vuelve al orden por defecto de la pregunta, no se guarda nada.
    this.save({ choice: this.choice(), order: next === defaultChartOrder(this.type()) ? undefined : next });
  }

  private save(pref: { choice: ChartChoice; order?: ChartOrder }): void {
    this.pref.set(pref);
    this.preferences.set(this.questionId(), pref);
  }
}
