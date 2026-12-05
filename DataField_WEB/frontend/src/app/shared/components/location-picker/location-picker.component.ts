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
import { MatButtonModule } from '@angular/material/button';
import { TranslateModule } from '@ngx-translate/core';
import type * as Leaflet from 'leaflet';
import { loadLeaflet } from '@core/utils/load-leaflet';

export interface LatLngPoint {
  latitude: number;
  longitude: number;
}

/** Vista de todo Ecuador cuando no hay ningún punto de referencia. */
const COUNTRY_VIEW = { center: { latitude: -1.4, longitude: -78.9 }, zoom: 7 };

/** Coordenada válida o null (llegan de respuestas guardadas y de la configuración de la pregunta). */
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

/** 7 decimales: ~1 cm, igual que la captura GPS. */
function round(value: number): number {
  return Number(value.toFixed(7));
}

/**
 * Mapa para elegir un punto tocando o arrastrando el marcador, o escribiendo las coordenadas.
 * Sirve cuando la persona encuestada no está en el lugar que se quiere registrar.
 */
@Component({
  selector: 'app-location-picker',
  standalone: true,
  imports: [FormsModule, MatButtonModule, TranslateModule],
  encapsulation: ViewEncapsulation.None,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="location-picker">
      <p class="location-picker__hint">{{ 'forms.collect.page.map.hint' | translate }}</p>
      <div #mapCanvas class="location-picker__map" role="application" [attr.aria-label]="'forms.collect.page.map.label' | translate"></div>
      @if (offline()) {
        <p class="location-picker__offline" role="status">{{ 'forms.collect.page.map.offline' | translate }}</p>
      }
      <div class="location-picker__coords">
        <label>
          <span>{{ 'forms.collect.page.map.latitude' | translate }}</span>
          <input type="number" step="any" min="-90" max="90" inputmode="decimal"
            [ngModel]="latitude()" (ngModelChange)="typed('latitude', $event)" />
        </label>
        <label>
          <span>{{ 'forms.collect.page.map.longitude' | translate }}</span>
          <input type="number" step="any" min="-180" max="180" inputmode="decimal"
            [ngModel]="longitude()" (ngModelChange)="typed('longitude', $event)" />
        </label>
      </div>
      <div class="location-picker__actions">
        <button mat-flat-button color="primary" type="button" [disabled]="!point()" (click)="confirm()">
          {{ 'forms.collect.page.map.use' | translate }}
        </button>
        <button mat-button type="button" (click)="cancelled.emit()">{{ 'forms.collect.page.map.cancel' | translate }}</button>
      </div>
    </div>
  `,
  styles: [`
    .location-picker { display: flex; flex-direction: column; gap: 0.6rem; margin-top: 0.5rem; }
    .location-picker__hint, .location-picker__offline { margin: 0; font-size: 0.85rem; color: var(--text-secondary, #475569); }
    .location-picker__offline { color: #b45309; }
    .location-picker__map {
      height: 320px; width: 100%; border-radius: 10px; overflow: hidden;
      border: 1px solid var(--border-color, #cbd5e1); background: var(--bg-secondary, #f1f5f9);
    }
    .location-picker__coords { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0.6rem; }
    .location-picker__coords label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.8rem; }
    .location-picker__coords input {
      box-sizing: border-box; width: 100%; min-width: 0;
      padding: 0.45rem 0.6rem; border: 1px solid var(--border-color, #cbd5e1); border-radius: 8px;
      font: inherit; background: var(--bg-primary, #fff); color: inherit;
    }
    .location-picker__actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
    .location-picker-pin {
      width: 22px; height: 22px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg);
      background: #0059a8; border: 2px solid #fff; box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
    }
  `],
})
export class LocationPickerComponent implements AfterViewInit, OnDestroy {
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
      icon: L.divIcon({ className: '', html: '<div class="location-picker-pin"></div>', iconSize: [22, 22], iconAnchor: [11, 26] }),
    }).addTo(this.map);
    this.marker.on('dragend', () => {
      const { lat, lng } = this.marker!.getLatLng();
      this.setPoint({ latitude: lat, longitude: lng }, false);
    });
  }
}
