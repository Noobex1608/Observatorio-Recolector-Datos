import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { NotificationService } from '@core/services/notification.service';
import {
  MAX_NOTIFICATION_EMAILS,
  parseEmails,
  ResponseNotificationMode,
  ResponseNotificationService,
  ResponseNotificationSettings,
  ResponseNotificationTarget,
} from '@core/services/response-notification.service';

/**
 * Avisos de respuestas por correo. El mismo panel sirve para:
 * - un formulario (editor; solo el superadministrador), p. ej. una alerta a un correo externo;
 * - un proyecto (pestaña del proyecto; el líder): una persona recibe las respuestas de todos sus formularios.
 * Quien lo muestra decide si el usuario puede verlo; el servidor vuelve a comprobarlo.
 */
@Component({
  selector: 'app-response-notifications',
  standalone: true,
  imports: [FormsModule, TranslateModule],
  template: `
    <section class="notify" [attr.aria-labelledby]="ids.title">
      <button type="button" class="notify-header" (click)="expanded.set(!expanded())" [attr.aria-expanded]="expanded()" [attr.aria-controls]="ids.body">
        <span class="material-icons" aria-hidden="true">forward_to_inbox</span>
        <span class="notify-heading">
          <span [id]="ids.title" class="notify-title">{{ 'responseNotifications.title' | translate }}</span>
          <span class="notify-subtitle">{{ 'responseNotifications.subtitle.' + target() | translate }}</span>
        </span>
        @if (saved(); as current) {
          <span class="status" [class.status--on]="current.enabled">
            {{ (current.enabled ? 'responseNotifications.on' : 'responseNotifications.off') | translate }}
          </span>
        }
        <span class="material-icons chevron" aria-hidden="true">{{ expanded() ? 'expand_less' : 'expand_more' }}</span>
      </button>

      @if (expanded()) {
        <div [id]="ids.body" class="notify-body">
          @if (loading()) {
            <p class="muted">{{ 'responseNotifications.loading' | translate }}</p>
          } @else if (saved()) {
            <p class="notice">
              <span class="material-icons" aria-hidden="true">visibility_off</span>
              {{ 'responseNotifications.private' | translate }}
            </p>

            <label class="check">
              <input type="checkbox" [ngModel]="enabled()" (ngModelChange)="enabled.set($event)" [disabled]="busy()" />
              <span>{{ 'responseNotifications.enable' | translate }}</span>
            </label>

            <label class="field">
              <span class="field-label">{{ 'responseNotifications.emails' | translate }}</span>
              <textarea
                rows="2"
                [placeholder]="'responseNotifications.emailsPlaceholder' | translate"
                [ngModel]="emailsText()"
                (ngModelChange)="emailsText.set($event)"
                [disabled]="busy()"
                [attr.aria-invalid]="emailError() ? true : null"
                [attr.aria-describedby]="ids.emailsHint"
              ></textarea>
              <span [id]="ids.emailsHint" class="hint" [class.hint--error]="emailError()">
                @if (parsed().invalid.length) {
                  {{ 'responseNotifications.invalidEmails' | translate: { emails: parsed().invalid.join(', ') } }}
                } @else if (parsed().valid.length > maxEmails) {
                  {{ 'responseNotifications.tooManyEmails' | translate: { max: maxEmails } }}
                } @else if (enabled() && !parsed().valid.length) {
                  {{ 'responseNotifications.needEmail' | translate }}
                } @else {
                  {{ 'responseNotifications.emailsHint' | translate: { max: maxEmails } }}
                }
              </span>
            </label>

            <fieldset class="modes" [disabled]="busy()">
              <legend class="field-label">{{ 'responseNotifications.mode' | translate }}</legend>
              @for (option of modes; track option) {
                <label class="mode" [class.mode--selected]="mode() === option">
                  <input type="radio" [name]="ids.mode" [value]="option" [ngModel]="mode()" (ngModelChange)="mode.set($event)" />
                  <span>
                    <strong>{{ 'responseNotifications.modes.' + option + '.label' | translate }}</strong>
                    <small>{{ 'responseNotifications.modes.' + option + '.hint' | translate }}</small>
                  </span>
                </label>
              }
            </fieldset>

            @if (mode() === 'instant') {
              <label class="check">
                <input type="checkbox" [ngModel]="includeAnswers()" (ngModelChange)="includeAnswers.set($event)" [disabled]="busy()" />
                <span>
                  {{ 'responseNotifications.includeAnswers' | translate }}
                  <small>{{ 'responseNotifications.includeAnswersHint' | translate }}</small>
                </span>
              </label>
            }

            <div class="actions">
              <button type="button" class="btn btn-primary" (click)="save()" [disabled]="!canSave()">
                <span class="material-icons" aria-hidden="true">save</span>
                {{ 'responseNotifications.save' | translate }}
              </button>
            </div>
          } @else {
            <p class="muted">{{ 'responseNotifications.loadFailed' | translate }}</p>
          }
        </div>
      }
    </section>
  `,
  styles: `
    .notify { border: 1px solid var(--border-color); border-radius: var(--radius-lg); background: var(--bg-primary); }
    .notify-header {
      display: flex; align-items: center; gap: 0.75rem; width: 100%; padding: 0.9rem 1rem;
      border: 0; background: transparent; color: var(--text-primary); text-align: left; cursor: pointer; font: inherit;
    }
    .notify-header > .material-icons:first-child { color: var(--primary-text-600); }
    .notify-heading { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    .notify-title { font-weight: 800; }
    .notify-subtitle { color: var(--text-secondary); font-size: 0.82rem; }
    .chevron { color: var(--text-secondary); }
    .status {
      flex-shrink: 0; padding: 0.2rem 0.6rem; border-radius: 999px; font-size: 0.75rem; font-weight: 800;
      background: var(--hover-bg); color: var(--text-secondary); border: 1px solid var(--border-color);
    }
    .status--on { background: var(--success-bg); color: var(--success-color-dark); border-color: var(--success-border); }
    .notify-body { display: flex; flex-direction: column; gap: 0.9rem; padding: 0 1rem 1rem; }
    .notice {
      display: flex; align-items: flex-start; gap: 0.5rem; margin: 0; padding: 0.65rem 0.8rem; border-radius: var(--radius-md);
      background: var(--hover-bg); color: var(--text-primary); font-size: 0.86rem; line-height: 1.45;
    }
    .notice .material-icons { font-size: 1.1rem; color: var(--text-secondary); }
    .check { display: flex; align-items: flex-start; gap: 0.55rem; font-size: 0.92rem; color: var(--text-primary); cursor: pointer; }
    .check input { margin-top: 0.2rem; width: 1rem; height: 1rem; accent-color: var(--primary-600); }
    .check small, .mode small { display: block; color: var(--text-secondary); font-size: 0.8rem; line-height: 1.4; }
    .field { display: flex; flex-direction: column; gap: 0.35rem; }
    .field-label { font-weight: 700; font-size: 0.88rem; color: var(--text-primary); padding: 0; }
    textarea {
      width: 100%; min-height: 3rem; resize: vertical; border: 1px solid var(--border-color); border-radius: var(--radius-md);
      background: var(--card-bg); color: var(--text-primary); font: inherit; font-size: 0.9rem; line-height: 1.45; padding: 0.55rem 0.7rem;
    }
    textarea:focus { border-color: var(--primary-500); box-shadow: 0 0 0 3px rgba(200, 16, 46, 0.14); outline: none; }
    textarea[aria-invalid='true'] { border-color: var(--error-color, #b3261e); }
    .hint { color: var(--text-secondary); font-size: 0.8rem; }
    .hint--error { color: var(--error-color, #b3261e); }
    .modes { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 0.5rem; margin: 0; padding: 0; border: 0; min-width: 0; }
    .modes legend { margin-bottom: 0.35rem; }
    .mode {
      display: flex; align-items: flex-start; gap: 0.55rem; padding: 0.65rem 0.75rem; cursor: pointer;
      border: 1px solid var(--border-color); border-radius: var(--radius-md); background: var(--card-bg); font-size: 0.9rem;
    }
    .mode input { margin-top: 0.2rem; accent-color: var(--primary-600); }
    .mode--selected { border-color: var(--primary-500); background: var(--hover-bg); }
    .actions { display: flex; justify-content: flex-end; }
    .btn {
      display: inline-flex; align-items: center; gap: 0.4rem; min-height: 40px; padding: 0.6rem 1rem; border-radius: var(--radius-lg);
      font: inherit; font-weight: 700; cursor: pointer; border: 1px solid transparent;
    }
    .btn .material-icons { font-size: 1.1rem; }
    .btn:disabled { cursor: not-allowed; opacity: 0.55; }
    .btn-primary { background: var(--primary-600); color: #fff; }
    .btn-primary:hover:not(:disabled) { background: var(--primary-700); }
    .muted { margin: 0; color: var(--text-secondary); }
    @media (max-width: 640px) {
      .actions .btn { flex: 1 1 100%; justify-content: center; }
    }
  `,
})
export class ResponseNotificationsComponent {
  readonly target = input.required<ResponseNotificationTarget>();
  readonly targetId = input.required<string>();
  /** Abierto al cargar (en la pestaña del proyecto); en el editor empieza plegado si está apagado. */
  readonly startExpanded = input(false);

  private readonly service = inject(ResponseNotificationService);
  private readonly notify = inject(NotificationService);
  private readonly i18n = inject(TranslateService);

  private static nextId = 0;
  readonly ids = (() => {
    const n = ResponseNotificationsComponent.nextId++;
    return { title: `notify-title-${n}`, body: `notify-body-${n}`, emailsHint: `notify-emails-${n}`, mode: `notify-mode-${n}` };
  })();
  readonly maxEmails = MAX_NOTIFICATION_EMAILS;
  readonly modes: ResponseNotificationMode[] = ['instant', 'daily'];

  readonly expanded = signal(false);
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly saved = signal<ResponseNotificationSettings | null>(null);
  readonly enabled = signal(false);
  readonly emailsText = signal('');
  readonly mode = signal<ResponseNotificationMode>('instant');
  readonly includeAnswers = signal(false);

  readonly parsed = computed(() => parseEmails(this.emailsText()));
  readonly emailError = computed(() => {
    const { valid, invalid } = this.parsed();
    return invalid.length > 0 || valid.length > this.maxEmails || (this.enabled() && valid.length === 0);
  });
  readonly dirty = computed(() => {
    const saved = this.saved();
    if (!saved) return false;
    return saved.enabled !== this.enabled()
      || saved.mode !== this.mode()
      || saved.include_answers !== (this.mode() === 'instant' && this.includeAnswers())
      || saved.emails.join(',') !== this.parsed().valid.join(',');
  });
  readonly canSave = computed(() => !this.busy() && this.dirty() && !this.emailError());

  constructor() {
    // Se vuelve a cargar si cambia el formulario o el proyecto (p. ej. al elegir otro proyecto con la pestaña abierta).
    effect(() => {
      const target = this.target();
      const id = this.targetId();
      untracked(() => this.load(target, id));
    });
  }

  private load(target: ResponseNotificationTarget, id: string): void {
    this.loading.set(true);
    this.saved.set(null);
    this.service.get(target, id).subscribe({
      next: (settings) => {
        if (this.targetId() !== id) return;
        this.apply(settings);
        this.expanded.set(this.startExpanded() || settings.enabled);
        this.loading.set(false);
      },
      error: () => {
        if (this.targetId() === id) this.loading.set(false);
      },
    });
  }

  save(): void {
    if (!this.canSave()) return;
    const payload: ResponseNotificationSettings = {
      enabled: this.enabled(),
      emails: this.parsed().valid,
      mode: this.mode(),
      include_answers: this.mode() === 'instant' && this.includeAnswers(),
    };
    this.busy.set(true);
    this.service.save(this.target(), this.targetId(), payload).subscribe({
      next: (settings) => {
        this.apply(settings);
        this.busy.set(false);
        this.notify.success(this.i18n.instant(settings.enabled ? 'responseNotifications.savedOn' : 'responseNotifications.savedOff'));
      },
      error: (error) => {
        this.busy.set(false);
        this.notify.error(error?.error?.message || this.i18n.instant('responseNotifications.saveFailed'));
      },
    });
  }

  private apply(settings: ResponseNotificationSettings): void {
    this.saved.set(settings);
    this.enabled.set(settings.enabled);
    this.emailsText.set(settings.emails.join(', '));
    this.mode.set(settings.mode);
    this.includeAnswers.set(settings.include_answers);
  }
}
