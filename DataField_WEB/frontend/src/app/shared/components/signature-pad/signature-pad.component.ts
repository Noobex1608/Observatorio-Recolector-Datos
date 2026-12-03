import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  effect,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

const CANVAS_HEIGHT = 180;

/** Color #rrggbb válido o el de respaldo (las propiedades vienen del editor y pueden faltar). */
export function signatureColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value.trim()) ? value.trim() : fallback;
}

/**
 * Recuadro para firmar con el dedo, lápiz o mouse. Usa el color de pluma y de lienzo de la pregunta
 * y entrega la firma como imagen PNG (data URL), el mismo formato que se enviaba al adjuntar una imagen.
 */
@Component({
  selector: 'app-signature-pad',
  standalone: true,
  imports: [TranslateModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="signature-pad">
      <div class="signature-pad__canvas" [style.background]="canvasColor()">
        <canvas
          #canvas
          role="img"
          [attr.aria-label]="label() + ': ' + ('forms.collect.page.signature.area' | translate)"
          (pointerdown)="start($event)"
          (pointermove)="move($event)"
          (pointerup)="end($event)"
          (pointercancel)="end($event)"
        ></canvas>
        @if (!signed()) {
          <span class="signature-pad__placeholder" aria-hidden="true">{{ 'forms.collect.page.signature.placeholder' | translate }}</span>
        }
      </div>
      <div class="signature-pad__actions">
        <button type="button" class="signature-pad__clear" (click)="clear()" [disabled]="disabled() || !signed()">
          {{ 'forms.collect.page.signature.clear' | translate }}
        </button>
        @if (signed()) {
          <span class="signature-pad__status" role="status">{{ 'forms.collect.page.signature.done' | translate }}</span>
        }
      </div>
    </div>
  `,
  styles: [`
    .signature-pad { display: flex; flex-direction: column; gap: 0.5rem; }
    .signature-pad__canvas {
      position: relative;
      height: ${CANVAS_HEIGHT}px;
      border: 2px dashed var(--border-color, #cbd5e1);
      border-radius: 12px;
      overflow: hidden;
    }
    canvas { display: block; width: 100%; height: 100%; touch-action: none; cursor: crosshair; }
    .signature-pad__placeholder {
      position: absolute; inset: 0; display: grid; place-items: center;
      color: #94a3b8; font-size: 0.9rem; pointer-events: none;
    }
    .signature-pad__actions { display: flex; align-items: center; gap: 0.75rem; }
    .signature-pad__clear {
      padding: 0.35rem 0.85rem; border: 1px solid var(--border-color, #cbd5e1); border-radius: 8px;
      background: transparent; color: inherit; font: inherit; font-size: 0.85rem; cursor: pointer;
    }
    .signature-pad__clear:disabled { opacity: 0.5; cursor: default; }
    .signature-pad__status { color: #15803d; font-size: 0.85rem; font-weight: 600; }
  `],
})
export class SignaturePadComponent implements AfterViewInit, OnDestroy {
  readonly label = input('');
  readonly penColor = input<unknown>('#000000');
  readonly backgroundColor = input<unknown>('#ffffff');
  readonly value = input<unknown>(null);
  readonly disabled = input(false);
  readonly valueChange = output<string | null>();

  readonly signed = signal(false);

  canvasColor(): string {
    return signatureColor(this.backgroundColor(), '#ffffff');
  }

  private readonly canvasRef = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private ctx: CanvasRenderingContext2D | null = null;
  private drawing = false;
  private lastEmitted: string | null = null;
  private resizeObserver: ResizeObserver | null = null;

  constructor() {
    // Una respuesta que llega de fuera (borrador restaurado o limpieza del formulario) se dibuja.
    effect(() => {
      const value = this.value();
      if (!this.ctx || value === this.lastEmitted) return;
      this.paint(typeof value === 'string' && value.startsWith('data:image/') ? value : null);
    });
  }

  ngAfterViewInit(): void {
    this.ctx = this.canvasRef().nativeElement.getContext('2d');
    this.resize();
    const value = this.value();
    this.paint(typeof value === 'string' && value.startsWith('data:image/') ? value : null);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        const current = this.signed() ? this.canvasRef().nativeElement.toDataURL('image/png') : null;
        this.resize();
        this.paint(current);
      });
      this.resizeObserver.observe(this.canvasRef().nativeElement.parentElement!);
    }
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
  }

  start(event: PointerEvent): void {
    if (this.disabled() || !this.ctx) return;
    event.preventDefault();
    this.canvasRef().nativeElement.setPointerCapture?.(event.pointerId);
    this.drawing = true;
    const { x, y } = this.point(event);
    this.ctx.strokeStyle = signatureColor(this.penColor(), '#000000');
    this.ctx.beginPath();
    this.ctx.moveTo(x, y);
    // Un toque sin arrastrar también deja marca.
    this.ctx.lineTo(x + 0.01, y + 0.01);
    this.ctx.stroke();
  }

  move(event: PointerEvent): void {
    if (!this.drawing || !this.ctx) return;
    event.preventDefault();
    const { x, y } = this.point(event);
    this.ctx.lineTo(x, y);
    this.ctx.stroke();
  }

  end(event: PointerEvent): void {
    if (!this.drawing) return;
    this.drawing = false;
    this.canvasRef().nativeElement.releasePointerCapture?.(event.pointerId);
    this.signed.set(true);
    this.emit(this.canvasRef().nativeElement.toDataURL('image/png'));
  }

  clear(): void {
    if (this.disabled()) return;
    this.paint(null);
    this.emit(null);
  }

  private emit(value: string | null): void {
    this.lastEmitted = value;
    this.valueChange.emit(value);
  }

  private resize(): void {
    const canvas = this.canvasRef().nativeElement;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.getBoundingClientRect().width || canvas.parentElement?.clientWidth || 300;
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(CANVAS_HEIGHT * ratio);
    if (!this.ctx) return;
    this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    this.ctx.lineWidth = 2.5;
    this.ctx.lineCap = 'round';
    this.ctx.lineJoin = 'round';
  }

  /** Pinta el lienzo con su color (así la imagen guardada lo incluye) y, si hay, la firma previa. */
  private paint(image: string | null): void {
    this.signed.set(Boolean(image));
    const ctx = this.ctx;
    if (!ctx) return;
    const canvas = this.canvasRef().nativeElement;
    const ratio = window.devicePixelRatio || 1;
    const width = canvas.width / ratio;
    ctx.fillStyle = this.canvasColor();
    ctx.fillRect(0, 0, width, CANVAS_HEIGHT);
    if (!image) return;
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, width, CANVAS_HEIGHT);
    img.src = image;
  }

  private point(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvasRef().nativeElement.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }
}
