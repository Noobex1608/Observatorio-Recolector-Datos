import {
  AfterViewInit,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  OnDestroy,
  ViewEncapsulation,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import type * as Leaflet from 'leaflet';
import { loadLeaflet } from '../../../utils/load-leaflet';

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

/** Vista de todo Ecuador cuando no hay ningún punto de referencia. */
const COUNTRY_VIEW = { center: { latitude: -1.4, longitude: -78.9 }, zoom: 7 };

/** Coordenada válida o null (llegan de respuestas guardadas, de la zona asignada o de lo escrito). */
export function toLatLng(lat: unknown, lng: unknown): LatLngPoint | null {
  const latitude = typeof lat === 'string' && lat.trim() !== '' ? Number(lat) : lat;
  const longitude = typeof lng === 'string' && lng.trim() !== '' ? Number(lng) : lng;
  return typeof latitude === 'number' && typeof longitude === 'number'
    && Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
    ? { latitude, longitude }
    : null;
}

/** Dónde abre el mapa: el punto ya elegido, si no la referencia (GPS o zona asignada), si no Ecuador. */
export function initialMapView(value: LatLngPoint | null, reference: LatLngPoint | null): { center: LatLngPoint; zoom: number } {
  if (value) return { center: value, zoom: 17 };
  if (reference) return { center: reference, zoom: 15 };
  return COUNTRY_VIEW;
}

/** 7 decimales (~1 cm), igual que la captura GPS. */
function round(value: number): number {
  return Number(value.toFixed(7));
}

/**
 * Mapa a pantalla completa para elegir un punto: se toca el mapa, se arrastra el marcador o se
 * escriben las coordenadas. Sirve cuando la persona encuestada no está en el lugar a registrar.
 */
@Component({
  selector: 'app-map-picker',
  standalone: true,
  imports: [FormsModule],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="map-picker" role="dialog" aria-modal="true" aria-labelledby="map-picker-title">
      <header class="map-picker__header">
        <h3 id="map-picker-title">Elegir en el mapa</h3>
        <button type="button" class="map-picker__close" (click)="cancelled.emit()" aria-label="Cerrar el mapa">✕</button>
      </header>
      <p class="map-picker__hint">Toque el mapa o arrastre el marcador hasta el lugar.</p>
      <div #mapCanvas class="map-picker__map" role="application" aria-label="Mapa para elegir la ubicación"></div>
      @if (offline()) {
        <p class="map-picker__offline" role="status">Sin conexión no se ven las calles del mapa. Puede escribir las coordenadas o usar el GPS.</p>
      }
      <footer class="map-picker__footer">
        <div class="map-picker__coords">
          <label>
            <span>Latitud</span>
            <input type="number" step="any" min="-90" max="90" inputmode="decimal"
              [ngModel]="latitude()" (ngModelChange)="typed('latitude', $event)" />
          </label>
          <label>
            <span>Longitud</span>
            <input type="number" step="any" min="-180" max="180" inputmode="decimal"
              [ngModel]="longitude()" (ngModelChange)="typed('longitude', $event)" />
          </label>
        </div>
        <button type="button" class="map-picker__use" [disabled]="!point()" (click)="confirm()">Usar este punto</button>
      </footer>
    </div>
  `,
  styles: [`
    .map-picker {
      position: fixed; inset: 0; z-index: 2000; display: flex; flex-direction: column;
      background: var(--bg-app, #fff); color: var(--text, #1a1f26);
    }
    .map-picker__header {
      display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;
      padding: 0.75rem 1rem; border-bottom: 1px solid var(--border, #d5e1ec);
    }
    .map-picker__header h3 { margin: 0; font-size: 1.05rem; }
    .map-picker__close {
      min-width: 44px; min-height: 44px; border: none; border-radius: 10px; font-size: 1.1rem;
      background: transparent; color: inherit; cursor: pointer;
    }
    .map-picker__hint, .map-picker__offline { margin: 0; padding: 0.5rem 1rem; font-size: 0.85rem; color: var(--text-secondary, #4e6277); }
    .map-picker__offline { color: #b45309; }
    .map-picker__map { flex: 1; min-height: 200px; background: var(--bg, #f1f6fb); }
    .map-picker__footer {
      display: flex; flex-direction: column; gap: 0.6rem; padding: 0.75rem 1rem calc(0.75rem + env(safe-area-inset-bottom));
      border-top: 1px solid var(--border, #d5e1ec);
    }
    .map-picker__coords { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.6rem; }
    .map-picker__coords label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.8rem; color: var(--text-secondary, #4e6277); }
    .map-picker__coords input {
      box-sizing: border-box; width: 100%; min-width: 0;
      min-height: 44px; padding: 0.4rem 0.6rem; border: 1px solid var(--border, #d5e1ec); border-radius: 10px;
      font: inherit; font-size: 1rem; background: var(--bg-input, #fff); color: var(--text, #1a1f26);
    }
    .map-picker__use {
      min-height: 48px; border: none; border-radius: 10px; font: inherit; font-weight: 600;
      background: var(--primary, #0059a8); color: #fff; cursor: pointer;
    }
    .map-picker__use:disabled { opacity: 0.5; cursor: default; }
    .map-picker-pin {
      width: 24px; height: 24px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg);
      background: #0059a8; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    }
  `],
})
export class MapPickerComponent implements AfterViewInit, OnDestroy {
  /** Punto ya elegido (al volver a abrir el mapa). */
  readonly value = input<LatLngPoint | null>(null);
  /** Dónde centrar si aún no hay punto: la ubicación GPS o el centro de la zona asignada. */
  readonly reference = input<LatLngPoint | null>(null);
  readonly picked = output<LatLngPoint>();
  readonly cancelled = output<void>();

  readonly latitude = signal<number | null>(null);
  readonly longitude = signal<number | null>(null);
  readonly offline = signal(typeof navigator !== 'undefined' && navigator.onLine === false);

  private readonly mapCanvas = viewChild.required<ElementRef<HTMLDivElement>>('mapCanvas');
  private leaflet?: typeof Leaflet;
  private map?: Leaflet.Map;
  private marker?: Leaflet.Marker;
  private destroyed = false;

  point(): LatLngPoint | null {
    return toLatLng(this.latitude(), this.longitude());
  }

  async ngAfterViewInit(): Promise<void> {
    const start = this.value();
    if (start) this.setPoint(start, false);
    const view = initialMapView(start, this.reference());

    const L = await loadLeaflet();
    if (this.destroyed) return;
    this.leaflet = L;
    this.map = L.map(this.mapCanvas().nativeElement).setView([view.center.latitude, view.center.longitude], view.zoom);
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.map);
    tiles.on('tileerror', () => this.offline.set(true));
    tiles.on('tileload', () => this.offline.set(false));
    this.map.on('click', (event: Leaflet.LeafletMouseEvent) =>
      this.setPoint({ latitude: event.latlng.lat, longitude: event.latlng.lng }, true));
    this.placeMarker();
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.map?.remove();
  }

  typed(field: 'latitude' | 'longitude', value: unknown): void {
    const number = value === null || value === '' ? null : Number(value);
    (field === 'latitude' ? this.latitude : this.longitude).set(number !== null && Number.isFinite(number) ? number : null);
    const point = this.point();
    if (point) {
      this.placeMarker();
      this.map?.panTo([point.latitude, point.longitude]);
    }
  }

  confirm(): void {
    const point = this.point();
    if (point) this.picked.emit({ latitude: round(point.latitude), longitude: round(point.longitude) });
  }

  private setPoint(point: LatLngPoint, moveMarker: boolean): void {
    this.latitude.set(round(point.latitude));
    this.longitude.set(round(point.longitude));
    if (moveMarker) this.placeMarker();
  }

  private placeMarker(): void {
    const point = this.point();
    const L = this.leaflet;
    if (!point || !L || !this.map) return;
    if (this.marker) {
      this.marker.setLatLng([point.latitude, point.longitude]);
      return;
    }
    this.marker = L.marker([point.latitude, point.longitude], {
      draggable: true,
      keyboard: true,
      icon: L.divIcon({ className: '', html: '<div class="map-picker-pin"></div>', iconSize: [24, 24], iconAnchor: [12, 28] }),
    }).addTo(this.map);
    this.marker.on('dragend', () => {
      const { lat, lng } = this.marker!.getLatLng();
      this.setPoint({ latitude: lat, longitude: lng }, false);
    });
  }
}
