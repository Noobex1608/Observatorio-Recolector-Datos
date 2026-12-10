import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { NotificationService } from '@core/services/notification.service';
import { ResponseNotificationService } from '@core/services/response-notification.service';
import { provideSpanishTranslations } from '../../../testing/spanish-translations';
import { RespondentCopyComponent } from './respondent-copy.component';

function setup(enabled: boolean, save = vi.fn((_id: string, value: boolean) => of({ enabled: value }))) {
  const service = { getRespondentCopy: vi.fn(() => of({ enabled })), saveRespondentCopy: save };
  const notify = { success: vi.fn(), error: vi.fn() };
  TestBed.configureTestingModule({
    providers: [
      ...provideSpanishTranslations(),
      { provide: ResponseNotificationService, useValue: service },
      { provide: NotificationService, useValue: notify },
    ],
  });
  const fixture = TestBed.createComponent(RespondentCopyComponent);
  fixture.componentRef.setInput('projectId', 'p1');
  fixture.detectChanges();
  TestBed.tick();
  fixture.detectChanges();
  return { fixture, component: fixture.componentInstance, service, notify };
}

describe('Copia de respuestas al encuestado (líder)', () => {
  it('muestra el estado guardado y lo cambia al marcar la casilla', () => {
    const { fixture, component, service, notify } = setup(false);
    const box = fixture.nativeElement.querySelector('input[type=checkbox]') as HTMLInputElement;
    expect(box.checked).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Copia de respuestas al encuestado');

    box.click();

    expect(service.saveRespondentCopy).toHaveBeenCalledWith('p1', true);
    expect(component.enabled()).toBe(true);
    expect(notify.success).toHaveBeenCalled();
  });

  it('si no se puede guardar, vuelve al valor anterior', () => {
    const save = vi.fn(() => throwError(() => ({ error: { message: 'Sin permiso' } })));
    const { component, notify } = setup(true, save);

    component.toggle(false);

    expect(component.enabled()).toBe(true);
    expect(notify.error).toHaveBeenCalledWith('Sin permiso');
  });
});
