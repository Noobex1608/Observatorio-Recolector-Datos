import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { vi } from 'vitest';
import { NotificationService } from '@core/services/notification.service';
import {
  parseEmails,
  ResponseNotificationService,
  ResponseNotificationSettings,
} from '@core/services/response-notification.service';
import { provideSpanishTranslations } from '../../../testing/spanish-translations';
import { ResponseNotificationsComponent } from './response-notifications.component';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const off: ResponseNotificationSettings = { enabled: false, emails: [], mode: 'instant', include_answers: false };

function setup(initial: ResponseNotificationSettings, target: 'form' | 'project' = 'project') {
  const service = {
    get: vi.fn(() => of(initial)),
    save: vi.fn((_t: string, _id: string, settings: ResponseNotificationSettings) => of(settings)),
  };
  const notify = { success: vi.fn(), error: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      ...provideSpanishTranslations(),
      { provide: ResponseNotificationService, useValue: service },
      { provide: NotificationService, useValue: notify },
    ],
  });
  const fixture = TestBed.createComponent(ResponseNotificationsComponent);
  fixture.componentRef.setInput('target', target);
  fixture.componentRef.setInput('targetId', 'p1');
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, service, notify, el: fixture.nativeElement as HTMLElement };
}

describe('parseEmails', () => {
  it('separa por comas, espacios o líneas, pasa a minúsculas y no repite', () => {
    expect(parseEmails('Ana@Uleam.edu.ec, luis@correo.com\nana@uleam.edu.ec;  ')).toEqual({
      valid: ['ana@uleam.edu.ec', 'luis@correo.com'],
      invalid: [],
    });
    expect(parseEmails('bien@correo.com, mal-correo, otro@')).toEqual({ valid: ['bien@correo.com'], invalid: ['mal-correo', 'otro@'] });
  });
});

describe('Avisos de respuestas por correo', () => {
  it('guarda los correos escritos con el modo y sin respuestas en el resumen diario', async () => {
    const { component, service, notify } = setup(off);
    await flush();
    expect(component.canSave()).toBe(false);

    component.enabled.set(true);
    component.emailsText.set('Lider@Uleam.edu.ec');
    component.mode.set('daily');
    component.includeAnswers.set(true);
    expect(component.canSave()).toBe(true);
    component.save();

    expect(service.save).toHaveBeenCalledWith('project', 'p1', {
      enabled: true, emails: ['lider@uleam.edu.ec'], mode: 'daily', include_answers: false,
    });
    expect(notify.success).toHaveBeenCalledWith('Avisos por correo guardados.');
    expect(component.dirty()).toBe(false);
  });

  it('no deja guardar con correos inválidos o activado sin correos, y lo dice', async () => {
    const { component, fixture, el } = setup(off);
    await flush();
    component.expanded.set(true);

    component.enabled.set(true);
    fixture.detectChanges();
    expect(component.canSave()).toBe(false);
    expect(el.textContent).toContain('Escriba al menos un correo para activar los avisos.');

    component.emailsText.set('persona@correo.com, sin-arroba');
    fixture.detectChanges();
    expect(component.canSave()).toBe(false);
    expect(el.textContent).toContain('Revise estos correos: sin-arroba');
  });

  it('muestra lo guardado, abierto si está activo, y avisa que el encuestado no lo ve', async () => {
    const { fixture, el, component } = setup({ enabled: true, emails: ['a@correo.com', 'b@correo.com'], mode: 'instant', include_answers: true }, 'form');
    await flush();
    fixture.detectChanges();

    expect(component.expanded()).toBe(true);
    expect(component.emailsText()).toBe('a@correo.com, b@correo.com');
    expect(el.textContent).toContain('Activo');
    expect(el.textContent).toContain('Quien responde la encuesta nunca ve estos correos.');
    expect(el.textContent).toContain('Solo el superadministrador');
  });

  it('vuelve a cargar al cambiar de proyecto', async () => {
    const { fixture, service } = setup(off);
    await flush();
    fixture.componentRef.setInput('targetId', 'p2');
    fixture.detectChanges();
    await flush();

    expect(service.get).toHaveBeenLastCalledWith('project', 'p2');
    expect(service.get).toHaveBeenCalledTimes(2);
  });
});
