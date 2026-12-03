import { TestBed } from '@angular/core/testing';
import { SignaturePadComponent, signatureColor } from './signature-pad.component';
import { provideSpanishTranslations } from '../../../testing/spanish-translations';

describe('signatureColor', () => {
  it('acepta colores #rrggbb y usa el respaldo si falta o no es válido', () => {
    expect(signatureColor('#1A2b3C', '#000000')).toBe('#1A2b3C');
    expect(signatureColor(undefined, '#ffffff')).toBe('#ffffff');
    expect(signatureColor('red', '#000000')).toBe('#000000');
    expect(signatureColor('#fff', '#000000')).toBe('#000000');
  });
});

describe('SignaturePadComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: provideSpanishTranslations() }));

  it('muestra el recuadro para firmar (no un campo de archivo) y limpia la firma', () => {
    const fixture = TestBed.createComponent(SignaturePadComponent);
    fixture.componentRef.setInput('label', 'Firma');
    fixture.componentRef.setInput('backgroundColor', '#fef3c7');
    fixture.detectChanges();

    const host: HTMLElement = fixture.nativeElement;
    expect(host.querySelector('canvas')).not.toBeNull();
    expect(host.querySelector('input[type="file"]')).toBeNull();
    expect(host.textContent).toContain('Firme aquí dentro del recuadro');
    expect((host.querySelector('.signature-pad__canvas') as HTMLElement).style.background).toContain('254, 243, 199');

    const emitted: (string | null)[] = [];
    fixture.componentInstance.valueChange.subscribe((value) => emitted.push(value));
    fixture.componentInstance.signed.set(true);
    fixture.detectChanges();
    (host.querySelector('.signature-pad__clear') as HTMLButtonElement).click();

    expect(emitted).toEqual([null]);
    expect(fixture.componentInstance.signed()).toBe(false);
  });
});
