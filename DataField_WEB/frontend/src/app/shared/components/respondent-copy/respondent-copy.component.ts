import { Component, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NotificationService } from '@core/services/notification.service';
import { ResponseNotificationService } from '@core/services/response-notification.service';

/**
 * Interruptor del líder: el encuestado puede pedir, al terminar la encuesta, una copia de sus respuestas
 * a su correo. Vale para todos los formularios del proyecto (web y app). Se guarda al cambiarlo.
 */
@Component({
  selector: 'app-respondent-copy',
  standalone: true,
  imports: [TranslateModule],
  template: `
    <section class="copy" aria-labelledby="respondent-copy-title">
      <div class="copy-header">
        <span class="material-icons" aria-hidden="true">mark_email_read</span>
        <span class="copy-heading">
          <span id="respondent-copy-title" class="copy-title">{{ 'respondentCopy.title' | translate }}</span>
          <span class="copy-subtitle">{{ 'respondentCopy.subtitle' | translate }}</span>
        </span>
        @if (enabled() !== null) {
          <span class="status" [class.status--on]="enabled()">
            {{ (enabled() ? 'responseNotifications.on' : 'responseNotifications.off') | translate }}
          </span>
        }
      </div>
      <div class="copy-body">
        @if (loading()) {
          <p class="muted">{{ 'respondentCopy.loading' | translate }}</p>
        } @else if (enabled() === null) {
          <p class="muted">{{ 'respondentCopy.loadFailed' | translate }}</p>
        } @else {
          <label class="check">
            <input type="checkbox" [checked]="enabled()" [disabled]="busy()" (change)="toggle($any($event.target).checked)" />
            <span>
              {{ 'respondentCopy.enable' | translate }}
              <small>{{ 'respondentCopy.hint' | translate }}</small>
            </span>
          </label>
        }
      </div>
    </section>
  `,
  styles: `
    .copy { border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-primary); margin-top: 1rem; }
    .copy-header { display: flex; align-items: center; gap: 0.75rem; padding: 0.9rem 1rem; color: var(--text-primary); }
    .copy-header > .material-icons { color: var(--primary-text-600); }
    .copy-heading { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .copy-title { font-weight: 800; }
    .copy-subtitle { color: var(--text-secondary); font-size: 0.82rem; }
    .status {
      flex-shrink: 0; padding: 0.2rem 0.6rem; border-radius: 999px; font-size: 0.75rem; font-weight: 800;
      background: var(--hover-bg); color: var(--text-secondary); border: 1px solid var(--border-color);
    }
    .status--on { background: var(--success-bg); color: var(--success-color-dark); border-color: var(--success-border); }
    .copy-body { padding: 0 1rem 1rem; }
    .check { display: flex; align-items: flex-start; gap: 0.55rem; font-size: 0.92rem; color: var(--text-primary); cursor: pointer; }
    .check input { margin-top: 0.2rem; width: 1rem; height: 1rem; accent-color: var(--primary-600); }
    .check small { display: block; color: var(--text-secondary); font-size: 0.8rem; line-height: 1.4; }
    .muted { margin: 0; color: var(--text-secondary); }
  `,
})
export class RespondentCopyComponent {
  readonly projectId = input.required<string>();

  private readonly service = inject(ResponseNotificationService);
  private readonly notify = inject(NotificationService);
  private readonly i18n = inject(TranslateService);

  readonly loading = signal(true);
  readonly busy = signal(false);
  /** null: no se pudo cargar. */
  readonly enabled = signal<boolean | null>(null);

  constructor() {
    effect(() => {
      const id = this.projectId();
      untracked(() => this.load(id));
    });
  }

  private load(id: string): void {
    this.loading.set(true);
    this.enabled.set(null);
    this.service.getRespondentCopy(id).subscribe({
      next: ({ enabled }) => {
        if (this.projectId() !== id) return;
        this.enabled.set(enabled);
        this.loading.set(false);
      },
      error: () => {
        if (this.projectId() === id) this.loading.set(false);
      },
    });
  }

  toggle(enabled: boolean): void {
    const previous = this.enabled();
    this.enabled.set(enabled);
    this.busy.set(true);
    this.service.saveRespondentCopy(this.projectId(), enabled).subscribe({
      next: (result) => {
        this.enabled.set(result.enabled);
        this.busy.set(false);
        this.notify.success(this.i18n.instant(result.enabled ? 'respondentCopy.savedOn' : 'respondentCopy.savedOff'));
      },
      error: (error) => {
        this.enabled.set(previous);
        this.busy.set(false);
        this.notify.error(error?.error?.message || this.i18n.instant('respondentCopy.saveFailed'));
      },
    });
  }
}
