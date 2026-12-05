import {
  Component,
  ChangeDetectionStrategy,
  input,
  output,
  signal,
  computed,
  effect,
  inject
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FormQuestion } from '../../db.service';
import { LocationService, GpsAnswerPayload } from '../../services/location.service';
import { LatLngPoint, MapPickerComponent, toLatLng } from './map-picker/map-picker.component';

export type GpsStatus = 'idle' | 'locating' | 'success' | 'error' | 'manual' | 'map';

@Component({
  selector: 'app-question-gps',
  standalone: true,
  imports: [CommonModule, FormsModule, MapPickerComponent],
  templateUrl: './question-gps.component.html',
  styleUrls: ['./question-gps.component.css'],
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class QuestionGpsComponent {
  private locationService = inject(LocationService);

  // Signal Inputs
  question = input.required<FormQuestion>();
  value = input<GpsAnswerPayload | null>(null);
  disabled = input<boolean>(false);

  // Signal Output
  valueChange = output<GpsAnswerPayload | null>();

  // Reactive State Signals
  readonly status = signal<GpsStatus>('idle');
  readonly errorMessage = signal<string | null>(null);
  readonly currentLocation = signal<GpsAnswerPayload | null>(null);
  readonly observationNotes = signal<string>('');

  // Manual input fields
  manualLat = signal<number | null>(null);
  manualLng = signal<number | null>(null);

  /** Cómo se registra la ubicación; las preguntas anteriores a esta opción muestran GPS y mapa. */
  readonly locationMode = computed<'both' | 'gps' | 'map'>(() => {
    const mode = this.question().properties?.location_mode;
    return mode === 'gps' || mode === 'map' ? mode : 'both';
  });
  readonly allowsGps = computed(() => this.locationMode() !== 'map');
  readonly allowsMap = computed(() => this.locationMode() !== 'gps');

  /** El punto no lo midió el GPS (elegido en el mapa o escrito): no se muestra precisión. */
  readonly isPlacedPoint = computed(() => {
    const source = this.currentLocation()?.source;
    return source === 'map' || source === 'manual';
  });

  /** Dónde abre el mapa si no hay punto: la ubicación GPS ya tomada o el centro de la zona asignada. */
  readonly mapReference = computed<LatLngPoint | null>(() =>
    toLatLng(this.currentLocation()?.latitude, this.currentLocation()?.longitude)
      ?? toLatLng(this.targetLat(), this.targetLng()));

  // Designated Zone / Geofencing Computed Signals
  readonly geofenceConfig = computed(() => {
    const props = this.question().properties;
    const gf = props?.['geofencing'] || props?.geofencing;
    if (gf && typeof gf === 'object') {
      return {
        name: gf.name || props?.zone_name || 'Zona Asignada',
        lat: gf.lat ?? props?.target_lat ?? null,
        lng: gf.lng ?? props?.target_lng ?? null,
        radius: gf.radius ?? props?.radius_meters ?? 500,
      };
    }
    if (
      props?.target_lat !== undefined &&
      props?.target_lat !== null &&
      props?.target_lng !== undefined &&
      props?.target_lng !== null
    ) {
      return {
        name: props.zone_name || 'Zona Asignada',
        lat: props.target_lat,
        lng: props.target_lng,
        radius: props.radius_meters || 500,
      };
    }
    return null;
  });

  readonly hasDesignatedZone = computed<boolean>(() => {
    return this.geofenceConfig() !== null;
  });

  readonly zoneName = computed<string>(() => {
    return this.geofenceConfig()?.name || 'Zona Asignada';
  });

  readonly targetLat = computed<number | null>(() => {
    return this.geofenceConfig()?.lat ?? null;
  });

  readonly targetLng = computed<number | null>(() => {
    return this.geofenceConfig()?.lng ?? null;
  });

  readonly targetRadius = computed<number>(() => {
    return this.geofenceConfig()?.radius ?? 500;
  });

  readonly distanceToZone = computed<number | null>(() => {
    const loc = this.currentLocation();
    const lat2 = this.targetLat();
    const lng2 = this.targetLng();
    if (!loc || lat2 === null || lng2 === null) return null;
    return this.calculateDistanceMeters(loc.latitude, loc.longitude, lat2, lng2);
  });

  readonly isWithinZone = computed<boolean | null>(() => {
    const dist = this.distanceToZone();
    const radius = this.targetRadius();
    if (dist === null) return null;
    return dist <= radius;
  });

  readonly formattedZoneDistance = computed<string | null>(() => {
    const dist = this.distanceToZone();
    if (dist === null) return null;
    if (dist < 1000) return `${dist} m`;
    return `${(dist / 1000).toFixed(2)} km`;
  });

  // Accuracy computed signals
  readonly accuracyClass = computed(() => {
    const loc = this.currentLocation();
    if (!loc || loc.accuracy === null) return 'accuracy-unknown';
    if (loc.accuracy <= 10) return 'accuracy-high';
    if (loc.accuracy <= 30) return 'accuracy-medium';
    return 'accuracy-low';
  });

  readonly accuracyLevel = computed<'high' | 'medium' | 'low' | 'unknown'>(() => {
    const loc = this.currentLocation();
    if (!loc || loc.accuracy === null) return 'unknown';
    if (loc.accuracy <= 10) return 'high';
    if (loc.accuracy <= 30) return 'medium';
    return 'low';
  });

  readonly formattedTime = computed(() => {
    const loc = this.currentLocation();
    if (!loc?.timestamp) return null;
    try {
      const date = new Date(loc.timestamp);
      if (Number.isNaN(date.getTime())) return null;
      return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch {
      return null;
    }
  });

  readonly googleMapsUrl = computed(() => {
    const loc = this.currentLocation();
    if (!loc) return null;
    const tLat = this.targetLat();
    const tLng = this.targetLng();

    if (tLat !== null && tLng !== null) {
      return `https://www.google.com/maps/dir/${loc.latitude},${loc.longitude}/${tLat},${tLng}`;
    }

    return `https://www.google.com/maps?q=${loc.latitude},${loc.longitude}`;
  });

  readonly isPermissionDenied = computed(() => {
    return this.locationService.permissionStatus() === 'denied';
  });

  constructor() {
    effect(() => {
      const val = this.value();
      if (val) {
        this.currentLocation.set(val);
        if (val.notes) {
          this.observationNotes.set(val.notes);
        }
        this.status.set('success');
      }
    });
  }

  calculateDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000; // Earth radius in meters
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * (Math.PI / 180)) *
        Math.cos(lat2 * (Math.PI / 180)) *
        Math.sin(dLon / 2) *
        Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(R * c);
  }

  // Alias for backward compatibility
  calculateDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
    return this.calculateDistanceMeters(lat1, lon1, lat2, lon2);
  }

  async captureLocation(): Promise<void> {
    if (this.disabled()) return;

    this.status.set('locating');
    this.errorMessage.set(null);

    try {
      // Si el satélite no responde a tiempo, el servicio reintenta solo con la ubicación de red.
      const location = await this.locationService.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 15000
      });

      const payload = this.enrichPayload({ ...location, source: 'gps' });
      this.currentLocation.set(payload);
      this.status.set('success');
      this.valueChange.emit(payload);
    } catch (err: any) {
      this.status.set('error');
      this.errorMessage.set(err?.message || 'No se pudo obtener la ubicación GPS.');
    }
  }

  enableManualEntry(): void {
    if (this.disabled()) return;
    this.status.set('manual');
    if (this.currentLocation()) {
      this.manualLat.set(this.currentLocation()?.latitude ?? null);
      this.manualLng.set(this.currentLocation()?.longitude ?? null);
    }
  }

  saveManualLocation(): void {
    const lat = this.manualLat();
    const lng = this.manualLng();

    if (lat === null || lng === null || Number.isNaN(lat) || Number.isNaN(lng)) {
      this.errorMessage.set('Por favor, ingrese coordenadas de latitud y longitud válidas.');
      return;
    }

    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      this.errorMessage.set('La latitud debe estar entre -90 y 90, y la longitud entre -180 y 180.');
      return;
    }

    const basePayload: GpsAnswerPayload = {
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      altitude: null,
      accuracy: null,
      timestamp: new Date().toISOString(),
      formatted: `${lat.toFixed(6)}, ${lng.toFixed(6)} (Ingreso Manual)`,
      source: 'manual',
    };

    const manualPayload = this.enrichPayload(basePayload);
    this.currentLocation.set(manualPayload);
    this.status.set('success');
    this.errorMessage.set(null);
    this.valueChange.emit(manualPayload);
  }

  openMap(): void {
    if (this.disabled()) return;
    this.errorMessage.set(null);
    this.status.set('map');
  }

  closeMap(): void {
    this.status.set(this.currentLocation() ? 'success' : 'idle');
  }

  pickOnMap(point: LatLngPoint): void {
    const payload = this.enrichPayload({
      latitude: point.latitude,
      longitude: point.longitude,
      altitude: null,
      accuracy: null,
      timestamp: new Date().toISOString(),
      formatted: `${point.latitude.toFixed(6)}, ${point.longitude.toFixed(6)} (Elegido en el mapa)`,
      source: 'map',
    });
    this.currentLocation.set(payload);
    this.status.set('success');
    this.errorMessage.set(null);
    this.valueChange.emit(payload);
  }

  onNotesChange(notesText: string): void {
    this.observationNotes.set(notesText);
    const loc = this.currentLocation();
    if (loc) {
      const updatedPayload = { ...loc, notes: notesText };
      this.currentLocation.set(updatedPayload);
      this.valueChange.emit(updatedPayload);
    }
  }

  private enrichPayload(base: GpsAnswerPayload): GpsAnswerPayload {
    const config = this.geofenceConfig();
    let geofenceData: GpsAnswerPayload['geofence'] = null;
    let dist: number | undefined = undefined;
    let isWithin: boolean | undefined = undefined;

    if (config && config.lat !== null && config.lng !== null) {
      dist = this.calculateDistanceMeters(base.latitude, base.longitude, config.lat, config.lng);
      isWithin = dist <= config.radius;
      geofenceData = {
        zone_name: config.name,
        is_inside: isWithin,
        distance_meters: dist,
        allowed_radius_meters: config.radius
      };
    }

    return {
      ...base,
      lat: base.latitude,
      lng: base.longitude,
      notes: this.observationNotes() || undefined,
      is_within_zone: isWithin,
      distance_to_zone_center_meters: dist,
      zone_name: config?.name,
      geofence: geofenceData
    };
  }

  clearLocation(): void {
    if (this.disabled()) return;
    this.currentLocation.set(null);
    this.status.set('idle');
    this.errorMessage.set(null);
    this.manualLat.set(null);
    this.manualLng.set(null);
    this.observationNotes.set('');
    this.valueChange.emit(null);
  }
}
