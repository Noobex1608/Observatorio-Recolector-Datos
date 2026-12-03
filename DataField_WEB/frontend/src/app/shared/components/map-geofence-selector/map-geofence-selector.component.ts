import {
  Component,
  ElementRef,
  OnDestroy,
  AfterViewInit,
  input,
  output,
  signal,
  effect,
  computed,
  untracked,
  viewChild,
  inject,
  PLATFORM_ID,
  ChangeDetectionStrategy,
} from '@angular/core';
import { CommonModule, isPlatformBrowser } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { GisService, GisSelection, DpaCanton, DpaParroquia } from '@core/services/gis.service';
import { NotificationService } from '@core/services/notification.service';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LanguageService } from '@core/services/language.service';
import { loadLeaflet } from '@core/utils/load-leaflet';

export interface GeofenceSelectionEvent {
  zone_name: string;
  target_lat: number | null;
  target_lng: number | null;
  radius_meters: number;
  hierarchy?: {
    provincia?: string;
    canton?: string;
    parroquia?: string;
    zona?: string;
    localidad?: string;
    sector?: string;
    /** Primera manzana elegida (compatibilidad con zonas de una sola manzana). */
    manzana?: string;
    /** Todas las manzanas que forman la zona, en el orden en que se eligieron. */
    manzanas?: string[];
  };
  properties?: Record<string, any>;
}

export interface SelectOption {
  code: string;
  name: string;
}

export interface NominatimSearchResult {
  display_name: string;
  lat: string;
  lon: string;
  type?: string;
  addresstype?: string;
}

/** Sugerencia de la barra de búsqueda: coordenadas pegadas, capas locales INEC u OpenStreetMap. */
export interface LocationSuggestion {
  kind: 'coords' | 'parroquia' | 'localidad' | 'osm';
  label: string;
  detail: string;
  lat?: number;
  lng?: number;
  code?: string;
  icon?: string;
  /** Mayor = más relevante (barrios y calles antes que comercios). */
  rank?: number;
}

/** Resultado GeoJSON de Photon (OpenStreetMap), el buscador de komoot pensado para autocompletar. */
interface PhotonFeature {
  geometry: { coordinates: [number, number] };
  properties: {
    name?: string; street?: string; housenumber?: string; osm_key?: string; osm_value?: string;
    district?: string; locality?: string; city?: string; county?: string; state?: string; countrycode?: string;
  };
}

/** Tipo OSM → [etiqueta en español, ícono, relevancia]. */
const OSM_PLACE_TYPES: Record<string, [string, string, number]> = {
  neighbourhood: ['Barrio', 'holiday_village', 5], suburb: ['Barrio', 'holiday_village', 5],
  quarter: ['Sector', 'holiday_village', 5], residential: ['Urbanización', 'cottage', 4],
  city_block: ['Manzana', 'grid_view', 4], locality: ['Localidad', 'location_city', 4],
  city: ['Ciudad', 'location_city', 4], town: ['Ciudad', 'location_city', 4],
  village: ['Poblado', 'location_city', 4], hamlet: ['Caserío', 'location_city', 4],
  isolated_dwelling: ['Caserío', 'location_city', 3], square: ['Plaza', 'park', 3], park: ['Parque', 'park', 3],
  school: ['Escuela', 'school', 2], university: ['Universidad', 'school', 2], college: ['Colegio', 'school', 2],
  hospital: ['Hospital', 'local_hospital', 2], clinic: ['Clínica', 'local_hospital', 2],
  place_of_worship: ['Iglesia', 'church', 2], marketplace: ['Mercado', 'storefront', 2],
  pharmacy: ['Farmacia', 'local_pharmacy', 1],
};

/** Palabras genéricas que la gente antepone al nombre ("barrio Altamira") y que OSM no guarda en el nombre. */
const GENERIC_PLACE_WORDS =
  /\b(barrio|bº|b°|bo\.|ciudadela|cdla\.?|cda\.?|urbanizaci[oó]n|urb\.?|lotizaci[oó]n|lot\.?|sector|cooperativa|coop\.?|recinto|comunidad|sitio|parroquia|cant[oó]n)\s+/gi;

/** Intervalo mínimo entre peticiones a Nominatim (política de uso: máximo 1 por segundo). */
const NOMINATIM_MIN_INTERVAL_MS = 1100;

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** Lee coordenadas pegadas como "-0.95, -80.74" (latitud, longitud) o en orden inverso si no cabe otra lectura. */
export function parseCoordinates(text: string): { lat: number; lng: number } | null {
  const match = /^\s*\(?\s*(-?\d{1,3}(?:[.]\d+)?)\s*[,;\s]\s*(-?\d{1,3}(?:[.]\d+)?)\s*\)?\s*$/.exec(text);
  if (!match) return null;
  let lat = Number(match[1]);
  let lng = Number(match[2]);
  if (Math.abs(lat) > 90 && Math.abs(lng) <= 90) [lat, lng] = [lng, lat];
  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
}

@Component({
  selector: 'app-map-geofence-selector',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule],
  templateUrl: './map-geofence-selector.component.html',
  styleUrl: './map-geofence-selector.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MapGeofenceSelectorComponent implements AfterViewInit, OnDestroy {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly http = inject(HttpClient);
  private readonly notify = inject(NotificationService);
  private readonly i18n = inject(TranslateService);
  private readonly language = inject(LanguageService);
  readonly gisService = inject(GisService);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  // Inputs
  zoneName = input<string>('');
  targetLat = input<number | null>(null);
  targetLng = input<number | null>(null);
  radiusMeters = input<number>(500);
  disabled = input<boolean>(false);
  /** Códigos de manzana de una zona ya guardada, para volver a marcarlos al editarla. */
  initialManzanas = input<string[]>([]);

  // Output
  geofenceChange = output<GeofenceSelectionEvent>();

  // Element reference to map container
  mapContainer = viewChild<ElementRef<HTMLDivElement>>('mapContainer');

  // Reactive State Signals
  readonly localZoneName = signal<string>('');
  readonly localLat = signal<number | null>(null);
  readonly localLng = signal<number | null>(null);
  readonly localRadius = signal<number>(500);

  // Search State
  readonly searchQuery = signal<string>('');
  readonly isSearching = signal<boolean>(false);
  readonly searchResults = signal<LocationSuggestion[]>([]);
  readonly searchError = signal<string | null>(null);
  /** Texto de avance mientras se consulta OpenStreetMap (puede haber varios intentos). */
  readonly searchStatus = signal<string>('');
  /** Sugerencia resaltada con las flechas del teclado (-1 = ninguna). */
  readonly activeSuggestion = signal<number>(-1);
  /** Texto del último lugar elegido: mientras no cambie, no se muestra la pista de "sin sugerencias". */
  readonly pickedLabel = signal<string | null>(null);
  private suggestTimer: ReturnType<typeof setTimeout> | null = null;
  private searchSeq = 0;
  private lastNominatimAt = 0;
  private readonly nominatimCache = new Map<string, NominatimSearchResult[]>();
  private readonly photonCache = new Map<string, LocationSuggestion[]>();

  // Cascade Dropdown Lists
  readonly provinciasList = signal<SelectOption[]>([]);
  readonly cantonesList = signal<SelectOption[]>([]);
  readonly parroquiasList = signal<SelectOption[]>([]);
  readonly zonasList = signal<SelectOption[]>([]);
  readonly localidadesList = signal<string[]>([]);
  readonly sectoresList = signal<SelectOption[]>([]);
  readonly manzanasList = signal<SelectOption[]>([]);

  // Selected Codes
  readonly selectedProvincia = signal<string>('');
  readonly selectedCanton = signal<string>('');
  readonly selectedParroquia = signal<string>('');
  readonly selectedZona = signal<string>('');
  readonly selectedLocalidad = signal<string>('');
  readonly selectedSector = signal<string>('');
  /** Manzanas que forman la geocerca (modo polígono). Clic en una manzana la agrega o la quita. */
  readonly selectedManzanas = signal<string[]>([]);
  /** Feature GeoJSON de cada manzana elegida: se conserva aunque se vuelvan a dibujar las capas. */
  private readonly selectedManzanaFeatures = new Map<string, any>();
  private pendingRestoreManzanas: string[] = [];
  private restoredManzanasKey = '';

  // Computados de Estado de Geocerca (Única Fuente de Verdad)
  readonly isManzanaGeofence = computed(() => this.selectedManzanas().length > 0);
  readonly isRuralZone = computed(() => {
    const z = this.selectedZona();
    const p = this.selectedParroquia();
    if (z && (z === '999' || z.endsWith('999'))) return true;
    if (p && p.length >= 6) {
      const parrNum = Number.parseInt(p.substring(4, 6), 10);
      if (!Number.isNaN(parrNum) && parrNum >= 51) return true;
    }
    return false;
  });

  // Banner status text 100% en vivo según DPA oficial 2026 (Estado y Serialización Limpia)
  readonly bannerStatusText = computed(() => {
    this.language.loadedLang(); // recalcula el texto al cambiar de idioma
    if (this.isManzanaGeofence()) {
      const codes = this.selectedManzanas();
      const parCode = this.selectedParroquia();
      const parName = this.gisService.getParroquiaName(parCode);
      const secCode = this.selectedSector();
      const locName = parName || (secCode ? this.i18n.instant('geofence.msg.sector', { code: secCode }) : this.i18n.instant('geofence.msg.sectorInec'));
      const label = codes.length === 1
        ? this.i18n.instant('geofence.msg.blockOne', { code: codes[0] })
        : this.i18n.instant(codes.length > 3 ? 'geofence.msg.blocksMore' : 'geofence.msg.blocksMany', { count: codes.length, codes: codes.slice(0, 3).join(', '), more: codes.length - 3 });
      return `${label} | ${locName}`;
    } else {
      const r = this.localRadius();
      const lat = this.localLat() !== null ? this.localLat() : '0';
      const lng = this.localLng() !== null ? this.localLng() : '0';
      const parCode = this.selectedParroquia();
      const parName = this.gisService.getParroquiaName(parCode);
      const cantCode = this.selectedCanton();
      const cantObj = this.allCantones.find((c) => c.code === cantCode);
      const cantName = cantObj ? cantObj.name : cantCode;
      const parStr = parName || this.i18n.instant('geofence.msg.parish');
      const cantStr = cantName || this.i18n.instant('geofence.msg.canton');
      return this.i18n.instant('geofence.msg.circleBanner', { radius: r, lat, lng, parish: parStr, canton: cantStr });
    }
  });

  // DPA Cache
  private allCantones: DpaCanton[] = [];
  private allParroquias: DpaParroquia[] = [];
  private allParroquiasOptions: SelectOption[] = [];

  // Selected Feature Details
  readonly selectedInecInfo = signal<GisSelection | null>(null);
  readonly currentZoom = signal<number>(13);

  // Leaflet references
  private map: any = null;
  private mapResizeObserver: ResizeObserver | null = null;
  private marker: any = null;
  private geofenceCircle: any = null;
  private LInstance: typeof import('leaflet') | null = null;

  // Layer Groups for Leaflet
  private parroquiasGroup: any = null;
  private sectoresGroup: any = null;
  private manzanasGroup: any = null;
  private highlightGroup: any = null;

  // Layer objects dictionary for fast lookup by code
  private parroquiaLayersMap = new Map<string, any>();
  private sectorLayersMap = new Map<string, any>();
  private manzanaLayersMap = new Map<string, any>();

  // Default initial coordinates (ULEAM / Manta - Ecuador)
  private readonly DEFAULT_LAT = -0.95382;
  private readonly DEFAULT_LNG = -80.74561;

  constructor() {
    effect(() => {
      this.localZoneName.set(this.zoneName() || '');
      this.localLat.set(this.targetLat());
      this.localLng.set(this.targetLng());
      this.localRadius.set(this.radiusMeters() || 500);

      if (this.map && this.LInstance) {
        this.updateMarkerAndCircle(false);
      }
    });

    // Al editar una zona de manzanas, volver a marcarlas cuando su capa esté dibujada.
    effect(() => {
      const codes = this.initialManzanas() ?? [];
      const key = codes.join(',');
      if (key === this.restoredManzanasKey) return;
      this.restoredManzanasKey = key;
      this.pendingRestoreManzanas = [...codes];
      untracked(() => this.applyPendingManzanaRestore());
    });
  }

  ngAfterViewInit(): void {
    void this.prepararMapa();
  }

  private async prepararMapa(): Promise<void> {
    if (!this.isBrowser) return;

    try {
      this.LInstance = await loadLeaflet();
      this.initMap();
    } catch (err) {
      console.error('[MapGeofenceSelector] Error al cargar Leaflet:', err);
    }
  }

  ngOnDestroy(): void {
    this.mapResizeObserver?.disconnect();
    this.mapResizeObserver = null;
    if (this.map) {
      this.map.off();
      this.map.remove();
      this.map = null;
    }
  }

  private initMap(): void {
    const container = this.mapContainer()?.nativeElement;
    if (!container || !this.LInstance) return;

    const lat = this.localLat() ?? this.DEFAULT_LAT;
    const lng = this.localLng() ?? this.DEFAULT_LNG;

    if (this.localLat() === null || this.localLng() === null) {
      this.setPosition(lat, lng, false);
    }

    // Inicializar mapa con preferCanvas para alto rendimiento
    this.map = this.LInstance.map(container, {
      center: [lat, lng],
      zoom: 13,
      preferCanvas: true,
      zoomControl: true,
    });

    if (typeof ResizeObserver !== 'undefined') {
      this.mapResizeObserver = new ResizeObserver(() => this.map?.invalidateSize({ animate: false }));
      this.mapResizeObserver.observe(container);
    }

    // Capa base OpenStreetMap: usar el host oficial y pedir teselas al terminar el movimiento.
    this.LInstance.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      updateWhenIdle: true,
      updateWhenZooming: false,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> | &copy; INEC Ecuador',
    }).addTo(this.map);

    // Grupos de Capas Leaflet
    this.parroquiasGroup = this.LInstance.layerGroup().addTo(this.map);
    this.sectoresGroup = this.LInstance.layerGroup().addTo(this.map);
    this.manzanasGroup = this.LInstance.layerGroup().addTo(this.map);
    this.highlightGroup = this.LInstance.layerGroup().addTo(this.map);

    // Marcador y Círculo Geofence
    const customIcon = this.createCustomIcon();
    this.marker = this.LInstance.marker([lat, lng], {
      draggable: !this.disabled(),
      icon: customIcon,
    }).addTo(this.map);

    this.geofenceCircle = this.LInstance.circle([lat, lng], {
      radius: this.localRadius(),
      color: '#10b981',
      fillColor: '#10b981',
      fillOpacity: 0.15,
      weight: 2,
      interactive: false,
    }).addTo(this.map);

    // Eventos de arrastre e interactividad
    this.marker.on('dragend', (e: any) => {
      if (this.disabled()) return;
      const pos = e.target.getLatLng();
      this.clearManzanaSelection();
      this.setPosition(pos.lat, pos.lng, true);
    });

    this.map.on('click', (e: any) => {
      if (this.disabled()) return;
      // Con manzanas elegidas, un clic fuera de ellas no borra la selección (sería fácil perderla
      // al apuntar entre dos manzanas). Para volver al radio se usa el botón "Usar Radio Circular".
      if (this.isManzanaGeofence()) return;
      this.clearManzanaSelection();
      this.setPosition(e.latlng.lat, e.latlng.lng, true);
    });

    this.map.on('zoomend', () => {
      if (this.map) {
        this.currentZoom.set(this.map.getZoom());
      }
    });

    // Carga inicial DPA y Parroquias Oficiales 2026
    this.loadParroquiasIniciales();

    setTimeout(() => {
      this.map?.invalidateSize();
    }, 250);
  }

  /**
   * Carga inicial DPA Oficial 2026 (Provincias/Cantones/Parroquias Oficiales de 6 dígitos)
   */
  private loadParroquiasIniciales(): void {
    this.gisService.getDpa().subscribe((dpa) => {
      const provOptions = (dpa.provincias || []).map((p) => ({
        code: p.code,
        name: `${p.code} - ${p.name}`,
      }));
      this.provinciasList.set(provOptions);
      this.allCantones = dpa.cantones || [];
      this.allParroquias = dpa.parroquias || [];
      // Garantía DPA 2026: Únicamente parroquias oficiales de 6 dígitos
      this.allParroquiasOptions = this.allParroquias
        .map((p) => ({
          code: p.code,
          name: `${p.code} - ${p.name}`,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      this.parroquiasList.set(this.allParroquiasOptions);
    });

    this.gisService.getParroquias().subscribe((fc) => {
      this.renderParroquias(fc);
      const lat = this.localLat() ?? this.DEFAULT_LAT;
      const lng = this.localLng() ?? this.DEFAULT_LNG;
      const currentParr = this.selectedParroquia() || '130850';
      this.resolveParroquiaFromCoordinates(lat, lng, true);

      if (this.manzanaLayersMap.size === 0 && currentParr) {
        const layer = this.parroquiaLayersMap.get(currentParr);
        this.onParroquiaClick(currentParr, layer, false);
      }
    });
  }

  /**
   * Renderiza la capa espacial de Parroquias sin alterar el catálogo de opciones DPA oficial
   */
  private renderParroquias(fc: any): void {
    if (!this.LInstance || !this.parroquiasGroup) return;

    this.parroquiasGroup.clearLayers();
    this.parroquiaLayersMap.clear();

    const layer = this.LInstance.geoJSON(fc, {
      interactive: false,
      style: {
        color: '#10b981',
        weight: 2.5,
        fillColor: '#10b981',
        fillOpacity: 0.05,
      },
      onEachFeature: (feature: any, l: any) => {
        const props = feature.properties || {};
        const code = (props.cod_parroquia || props.parroq || '').toString();
        const name = props.nombre || `Parroquia ${code}`;

        if (code) {
          this.parroquiaLayersMap.set(code, l);
        }

        l.bindTooltip(`<b>${this.i18n.instant('geofence.msg.tipParish')}</b> ${name}`, { sticky: true });
      },
    });

    this.parroquiasGroup.addLayer(layer);
  }

  /**
   * Evento 1. Selección de Provincia
   */
  onProvinciaChange(code: string): void {
    this.selectedProvincia.set(code);
    this.selectedCanton.set('');
    this.selectedParroquia.set('');
    this.selectedZona.set('');
    this.selectedLocalidad.set('');
    this.selectedSector.set('');
    this.resetSelectedManzanas();

    this.clearManzanaSelection();
    this.sectoresGroup?.clearLayers();
    this.manzanasGroup?.clearLayers();
    this.sectoresList.set([]);
    this.manzanasList.set([]);

    if (!code) {
      this.cantonesList.set([]);
      this.parroquiasList.set(this.allParroquiasOptions);
      return;
    }

    const filteredCantons = this.allCantones
      .filter((c) => c.provCode === code)
      .map((c) => ({ code: c.code, name: `${c.code} - ${c.name}` }))
      .sort((a, b) => a.name.localeCompare(b.name));
    this.cantonesList.set(filteredCantons);

    const filteredParroquias = this.allParroquiasOptions.filter((p) => p.code.startsWith(code));
    this.parroquiasList.set(filteredParroquias);

    this.fitMapToBoundsForPrefix(code);
  }

  /**
   * Evento 2. Selección de Cantón
   */
  onCantonChange(code: string): void {
    this.selectedCanton.set(code);
    this.selectedParroquia.set('');
    this.selectedZona.set('');
    this.selectedLocalidad.set('');
    this.selectedSector.set('');
    this.resetSelectedManzanas();

    this.clearManzanaSelection();
    this.sectoresGroup?.clearLayers();
    this.manzanasGroup?.clearLayers();
    this.sectoresList.set([]);
    this.manzanasList.set([]);

    if (!code) {
      const provCode = this.selectedProvincia();
      if (provCode) {
        const filteredParroquias = this.allParroquiasOptions.filter((p) => p.code.startsWith(provCode));
        this.parroquiasList.set(filteredParroquias);
      } else {
        this.parroquiasList.set(this.allParroquiasOptions);
      }
      return;
    }

    const filteredParroquias = this.allParroquiasOptions.filter((p) => p.code.startsWith(code));
    this.parroquiasList.set(filteredParroquias);

    this.fitMapToBoundsForPrefix(code);
  }

  /**
   * Evento 3. Selección de Parroquia
   */
  onParroquiaChange(code: string): void {
    if (!code) {
      this.selectedParroquia.set('');
      this.selectedSector.set('');
      this.resetSelectedManzanas();
      this.clearManzanaSelection();
      this.sectoresGroup?.clearLayers();
      this.manzanasGroup?.clearLayers();
      this.sectoresList.set([]);
      this.manzanasList.set([]);
      return;
    }

    const layer = this.parroquiaLayersMap.get(code);
    this.onParroquiaClick(code, layer, true);
  }

  private onParroquiaClick(code: string, layer?: any, fitBounds = false): void {
    this.selectedParroquia.set(code);
    this.selectedZona.set('');
    this.selectedLocalidad.set('');
    this.selectedSector.set('');
    this.resetSelectedManzanas();

    this.clearManzanaSelection();

    if (code.length >= 4) {
      const provCode = code.substring(0, 2);
      const cantCode = code.substring(0, 4);

      if (this.selectedProvincia() !== provCode) {
        this.selectedProvincia.set(provCode);
        const filteredCantons = this.allCantones
          .filter((c) => c.provCode === provCode)
          .map((c) => ({ code: c.code, name: `${c.code} - ${c.name}` }));
        this.cantonesList.set(filteredCantons);
      }

      if (this.selectedCanton() !== cantCode) {
        this.selectedCanton.set(cantCode);
      }
    }

    if (fitBounds && layer && layer.getBounds && this.map) {
      this.map.fitBounds(layer.getBounds(), { padding: [20, 20] });
    }

    this.sectoresGroup?.clearLayers();
    this.manzanasGroup?.clearLayers();
    this.zonasList.set([]);
    this.localidadesList.set([]);
    this.sectoresList.set([]);
    this.manzanasList.set([]);

    this.gisService.getZonasByParroquia(code).subscribe((zonas) => {
      this.zonasList.set(zonas);
    });

    this.gisService.getSectoresByParroquia(code).subscribe((fc) => {
      const locSet = new Set<string>();
      (fc.features || []).forEach((f: any) => {
        const loc = f.properties?.localidad;
        if (loc && loc.trim()) locSet.add(loc.trim());
      });

      this.localidadesList.set(Array.from(locSet).sort((a, b) => a.localeCompare(b)));
      this.renderSectores(fc);
    });

    // Cargar Manzanas de la Parroquia directamente para interacción Map-First
    this.gisService.getManzanasByParroquia(code).subscribe((fc) => {
      this.renderManzanas(fc);
    });
  }

  /**
   * Evento Selección de Zona Censal INEC
   */
  onZonaChange(code: string): void {
    this.selectedZona.set(code);
    this.selectedSector.set('');
    this.resetSelectedManzanas();

    this.clearManzanaSelection();
    this.sectoresGroup?.clearLayers();
    this.manzanasGroup?.clearLayers();
    this.sectoresList.set([]);
    this.manzanasList.set([]);

    const parCode = this.selectedParroquia();
    if (parCode) {
      this.gisService.getSectoresByParroquia(parCode).subscribe((fc) => {
        this.renderSectores(fc);
      });
    }
  }

  /**
   * Evento Selección de Localidad / Barrio
   */
  onLocalidadChange(localidad: string): void {
    this.selectedLocalidad.set(localidad);
    this.selectedSector.set('');
    this.resetSelectedManzanas();
    this.clearManzanaSelection();
    this.sectoresGroup?.clearLayers();
    this.manzanasGroup?.clearLayers();

    const code = this.selectedParroquia();
    if (code) {
      this.gisService.getSectoresByParroquia(code).subscribe((fc) => {
        this.renderSectores(fc);
      });
    }
  }

  private renderSectores(fc: any): void {
    if (!this.LInstance || !this.sectoresGroup) return;

    this.sectoresGroup.clearLayers();
    this.sectorLayersMap.clear();

    const options: SelectOption[] = [];
    const filterZona = this.selectedZona();
    const filterLoc = this.selectedLocalidad();

    let filteredFeatures = (fc.features || []).filter((f: any) => {
      const p = f.properties || {};
      if (filterZona) {
        const codZona = (p.cod_zona || p.zona || '').toString();
        const matchesZona = codZona === filterZona || codZona.endsWith(filterZona) || filterZona.endsWith(codZona);
        if (!matchesZona) return false;
      }
      if (filterLoc) {
        const matchesLoc = p.localidad === filterLoc || (p.localidad && p.localidad.includes(filterLoc));
        if (!matchesLoc) return false;
      }
      return true;
    });

    if (filteredFeatures.length === 0 && !filterZona && filterLoc) {
      filteredFeatures = fc.features || [];
    }

    const filteredCollection = { ...fc, features: filteredFeatures };

    const layer = this.LInstance.geoJSON(filteredCollection, {
      interactive: false,
      style: {
        color: '#3b82f6',
        weight: 2,
        fillColor: '#3b82f6',
        fillOpacity: 0.1,
        dashArray: '4, 4',
      },
      onEachFeature: (feature: any, l: any) => {
        const props = feature.properties || {};
        const code = (props.cod_sector || props.sec || '').toString();
        const name = props.nombre || `Sector ${code}`;

        if (code) {
          options.push({ code, name });
          this.sectorLayersMap.set(code, l);
        }

        l.bindTooltip(`<b>${this.i18n.instant('geofence.msg.tipSector')}</b> ${name}`, { sticky: true });
      },
    });

    this.sectoresGroup.addLayer(layer);
    this.sectoresList.set(options.sort((a, b) => a.name.localeCompare(b.name)));
  }

  /**
   * Evento 4. Selección de Sector
   */
  onSectorChange(code: string): void {
    if (!code) {
      this.selectedSector.set('');
      this.resetSelectedManzanas();
      this.clearManzanaSelection();
      this.manzanasGroup?.clearLayers();
      this.manzanasList.set([]);
      return;
    }

    const layer = this.sectorLayersMap.get(code);
    this.onSectorClick(code, layer);
  }

  private onSectorClick(code: string, layer?: any): void {
    if (code && code.length === 12) {
      const provCode = code.substring(0, 2);
      const cantCode = code.substring(0, 4);
      const parrCode = code.substring(0, 6);
      const zonaCode = code.substring(0, 9);

      if (this.selectedProvincia() !== provCode) this.selectedProvincia.set(provCode);
      if (this.selectedCanton() !== cantCode) this.selectedCanton.set(cantCode);
      if (this.selectedParroquia() !== parrCode) this.selectedParroquia.set(parrCode);
      if (this.selectedZona() !== zonaCode) this.selectedZona.set(zonaCode);
    }

    this.selectedSector.set(code);
    this.clearManzanaSelection();

    if (layer && layer.getBounds && this.map) {
      this.map.fitBounds(layer.getBounds(), { padding: [30, 30] });
    }

    this.manzanasGroup?.clearLayers();
    this.manzanasList.set([]);

    this.gisService.getManzanasBySector(code).subscribe((fc) => {
      this.renderManzanas(fc);
    });
  }

  private renderManzanas(fc: any): void {
    if (!this.LInstance || !this.manzanasGroup) return;

    this.manzanasGroup.clearLayers();
    this.manzanaLayersMap.clear();

    const options: SelectOption[] = [];

    const layer = this.LInstance.geoJSON(fc, {
      style: {
        color: '#f97316',
        weight: 2,
        fillColor: '#fdba74',
        fillOpacity: 0.25,
      },
      onEachFeature: (feature: any, l: any) => {
        const props = feature.properties || {};
        const code = (props.cod_manzana || props.man || '').toString();
        const name = props.nombre || `Manzana ${code}`;

        if (code) {
          options.push({ code, name });
          this.manzanaLayersMap.set(code, l);
        }

        l.bindTooltip(`<b>${this.i18n.instant('geofence.msg.tipBlock')}</b> ${name}<br><small>${this.i18n.instant('geofence.msg.tipCode')} ${code}</small>`, { sticky: true });
        l.on('click', (e: any) => {
          if (this.LInstance?.DomEvent) {
            this.LInstance.DomEvent.stopPropagation(e);
            this.LInstance.DomEvent.preventDefault(e);
          }
          if (e.originalEvent) {
            e.originalEvent.stopPropagation();
            e.originalEvent.preventDefault();
          }
          this.onManzanaClick(code, feature, l);
        });
      },
    });

    this.manzanasGroup.addLayer(layer);
    if (layer.bringToFront) {
      layer.bringToFront();
    }
    this.manzanasList.set(options.sort((a, b) => a.name.localeCompare(b.name)));
    this.applyPendingManzanaRestore();
  }

  /** Marca las manzanas de la zona guardada que ya estén dibujadas, sin emitir cambios. */
  private applyPendingManzanaRestore(): void {
    if (!this.pendingRestoreManzanas.length || !this.manzanaLayersMap.size) return;
    const ready = this.pendingRestoreManzanas.filter((code) => this.manzanaLayersMap.has(code));
    if (!ready.length) return;
    this.pendingRestoreManzanas = this.pendingRestoreManzanas.filter((code) => !this.manzanaLayersMap.has(code));
    for (const code of ready) {
      if (this.selectedManzanaFeatures.has(code)) continue;
      const layer = this.manzanaLayersMap.get(code);
      if (layer?.feature) this.onManzanaClick(code, layer.feature, layer, true);
    }
  }

  /**
   * Evento 5. Selección de Manzana (Conmutación a MODO A: MANZANA CENSAL)
   */
  onManzanaChange(code: string): void {
    if (!code) {
      this.clearManzanaSelection();
      return;
    }
    const layer = this.manzanaLayersMap.get(code);
    if (layer && layer.feature) {
      this.onManzanaClick(code, layer.feature, layer);
    }
  }

  /**
   * Clic en una manzana: la agrega a la geocerca, o la quita si ya estaba elegida.
   * `restoring` = se está reconstruyendo una zona guardada: no conmuta ni emite cambios.
   */
  private onManzanaClick(code: string, feature: any, layer: any, restoring = false): void {
    if (this.disabled() && !restoring) return;
    if (!code) return;

    // Si la zona es rural, prohibir manzana y forzar Modo B Circular
    if (this.isRuralZone()) {
      this.clearManzanaSelection();
      return;
    }

    // Sincronización exacta de jerarquía DPA de 15 dígitos
    if (code && code.length === 15) {
      const provCode = code.substring(0, 2);
      const cantCode = code.substring(0, 4);
      const parrCode = code.substring(0, 6);
      const zonaCode = code.substring(0, 9);
      const secCode = code.substring(0, 12);

      if (this.selectedProvincia() !== provCode) this.selectedProvincia.set(provCode);
      if (this.selectedCanton() !== cantCode) this.selectedCanton.set(cantCode);

      // Preservar la parroquia urbana seleccionada actualmente si pertenece al mismo cantón
      const currentParroquia = this.selectedParroquia();
      if (!currentParroquia || !currentParroquia.startsWith(cantCode)) {
        this.selectedParroquia.set(parrCode);
      }

      this.selectedZona.set(zonaCode);
      this.selectedSector.set(secCode);
    }

    if (this.selectedManzanaFeatures.has(code)) {
      if (restoring) return;
      // Segundo clic sobre una manzana elegida: quitarla de la geocerca.
      this.selectedManzanaFeatures.delete(code);
      this.selectedManzanas.set(this.selectedManzanas().filter((c) => c !== code));
      if (!this.isManzanaGeofence()) {
        this.highlightGroup?.clearLayers();
        if (this.selectedInecInfo()?.level === 'manzana') {
          this.selectedInecInfo.set(null);
        }
        this.updateMarkerAndCircle(false);
        this.emitGeofenceChange();
        return;
      }
    } else {
      this.selectedManzanaFeatures.set(code, feature);
      this.selectedManzanas.set([...this.selectedManzanas(), code]);
    }

    const codes = this.selectedManzanas();
    const entries = codes
      .map((c) => ({ code: c, feature: this.selectedManzanaFeatures.get(c) }))
      .filter((entry) => !!entry.feature);
    this.highlightManzanas(entries);

    let centerLat = this.localLat() ?? 0;
    let centerLng = this.localLng() ?? 0;

    // Centro del conjunto de manzanas (o de la única elegida).
    if (this.LInstance && entries.length) {
      const bounds = this.LInstance.geoJSON({
        type: 'FeatureCollection',
        features: entries.map((entry) => entry.feature),
      } as any).getBounds();
      if (bounds.isValid()) {
        const center = bounds.getCenter();
        centerLat = Number(center.lat.toFixed(6));
        centerLng = Number(center.lng.toFixed(6));
      }
    }

    const lastCode = codes[codes.length - 1];
    const props = this.selectedManzanaFeatures.get(lastCode)?.properties || {};
    const name = codes.length === 1 ? props.nombre || `Manzana ${lastCode}` : `${codes.length} manzanas`;

    const gisSelection: GisSelection = {
      code: lastCode,
      name,
      level: 'manzana',
      lat: centerLat,
      lng: centerLng,
      radius: 0,
      codProvincia: this.selectedProvincia(),
      codCanton: this.selectedCanton(),
      codParroquia: this.selectedParroquia(),
      codSector: this.selectedSector(),
      codManzana: lastCode,
      geometry: this.mergedManzanaGeometry(),
      properties: props,
    };

    this.selectedInecInfo.set(gisSelection);
    this.gisService.setSelection(gisSelection);

    this.localLat.set(centerLat);
    this.localLng.set(centerLng);

    // Garantizar que el círculo quede completamente removido en Modo Manzana
    if (this.geofenceCircle) {
      this.geofenceCircle.setRadius(0);
      if (this.map && this.map.hasLayer(this.geofenceCircle)) {
        this.map.removeLayer(this.geofenceCircle);
      }
    }
    if (this.marker) {
      this.marker.setLatLng([centerLat, centerLng]);
    }

    if (restoring) return;
    this.updateZoneName(name);
    this.emitGeofenceChange();
  }

  /** Une las manzanas elegidas en una sola geometría: Polygon si es una, MultiPolygon si son varias. */
  private mergedManzanaGeometry(): any {
    const polygons: any[] = [];
    for (const code of this.selectedManzanas()) {
      const geometry = this.selectedManzanaFeatures.get(code)?.geometry;
      if (geometry?.type === 'Polygon') {
        polygons.push(geometry.coordinates);
      } else if (geometry?.type === 'MultiPolygon') {
        polygons.push(...geometry.coordinates);
      }
    }
    if (!polygons.length) return undefined;
    return polygons.length === 1
      ? { type: 'Polygon', coordinates: polygons[0] }
      : { type: 'MultiPolygon', coordinates: polygons };
  }

  private resetSelectedManzanas(): void {
    this.selectedManzanas.set([]);
    this.selectedManzanaFeatures.clear();
    this.highlightGroup?.clearLayers();
  }

  private fitMapToBoundsForPrefix(prefixCode: string): void {
    if (!this.LInstance || !this.map) return;
    const matchingLayers: any[] = [];
    this.parroquiaLayersMap.forEach((layer, code) => {
      if (code.startsWith(prefixCode)) {
        matchingLayers.push(layer);
      }
    });

    if (matchingLayers.length > 0) {
      const group = this.LInstance.featureGroup(matchingLayers);
      this.map.fitBounds(group.getBounds(), { padding: [25, 25] });
    }
  }

  /**
   * Dibuja en verde las manzanas elegidas. La capa resaltada queda encima de la capa naranja,
   * así que es ella la que recibe el clic para quitar una manzana de la selección.
   */
  private highlightManzanas(entries: Array<{ code: string; feature: any }>): void {
    if (!this.LInstance || !this.highlightGroup) return;

    this.highlightGroup.clearLayers();

    for (const { code, feature } of entries) {
      const name = feature?.properties?.nombre || `Manzana ${code}`;
      const highlight = this.LInstance.geoJSON(feature, {
        style: {
          weight: 4,
          color: '#10b981', // Verde esmeralda para las manzanas elegidas
          fillColor: '#10b981',
          fillOpacity: 0.35,
        },
        onEachFeature: (_f: any, l: any) => {
          l.bindTooltip(`<b>${this.i18n.instant('geofence.msg.tipBlock')}</b> ${name}<br><small>${this.i18n.instant('geofence.msg.tipCode')} ${code}</small><br><small>${this.i18n.instant('geofence.msg.tipRemove')}</small>`, { sticky: true });
          l.on('click', (e: any) => {
            if (this.LInstance?.DomEvent) {
              this.LInstance.DomEvent.stopPropagation(e);
              this.LInstance.DomEvent.preventDefault(e);
            }
            if (e.originalEvent) {
              e.originalEvent.stopPropagation();
              e.originalEvent.preventDefault();
            }
            this.onManzanaClick(code, feature, l);
          });
        },
      });
      this.highlightGroup.addLayer(highlight);
    }
  }

  /**
   * Conmuta forzadamente de MODO A (Polígono) a MODO B (Radio Circular)
   */
  clearManzanaSelection(): void {
    if (this.isManzanaGeofence()) {
      this.resetSelectedManzanas();
      if (this.selectedInecInfo()?.level === 'manzana') {
        this.selectedInecInfo.set(null);
      }
      this.updateMarkerAndCircle(false);
      this.emitGeofenceChange();
    }
  }

  /**
   * Resuelve la parroquia automáticamente según coordenadas
   */
  private resolveParroquiaFromCoordinates(lat: number, lng: number, forceLoad = false): void {
    if (!this.parroquiaLayersMap.size || this.isManzanaGeofence()) return;

    const latLng = this.LInstance ? this.LInstance.latLng(lat, lng) : [lat, lng];

    for (const [parrCode, layer] of this.parroquiaLayersMap.entries()) {
      if (layer && layer.getBounds && layer.getBounds().contains(latLng)) {
        if (this.selectedParroquia() !== parrCode || this.manzanaLayersMap.size === 0 || forceLoad) {
          this.onParroquiaClick(parrCode, layer, false);
        }
        break;
      }
    }
  }

  private setPosition(lat: number, lng: number, emit = true): void {
    const fixedLat = Number(lat.toFixed(6));
    const fixedLng = Number(lng.toFixed(6));

    this.localLat.set(fixedLat);
    this.localLng.set(fixedLng);

    this.updateMarkerAndCircle(false);

    if (emit) {
      this.resolveParroquiaFromCoordinates(fixedLat, fixedLng);
      this.emitGeofenceChange();
    }
  }

  updateZoneName(name: string): void {
    this.localZoneName.set(name);
    this.emitGeofenceChange();
  }

  updateRadius(radius: number): void {
    const r = Number(radius) || 500;
    this.localRadius.set(r);

    // Exclusión mutua: Si había manzana seleccionada, se limpia para pasar a Geocerca Circular
    if (this.isManzanaGeofence()) {
      this.clearManzanaSelection();
    }

    if (this.geofenceCircle) {
      this.geofenceCircle.setRadius(r);
    }
    this.emitGeofenceChange();
  }

  useCurrentLocation(): void {
    if (!this.isBrowser || !('geolocation' in navigator)) {
      this.notify.error(this.i18n.instant('geofence.msg.noGeolocation'));
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        this.clearManzanaSelection();
        this.setPosition(lat, lng, true);
        this.resolveParroquiaFromCoordinates(lat, lng);
        if (this.map) {
          this.map.flyTo([lat, lng], 16);
        }
      },
      (err) => {
        this.notify.error(this.i18n.instant('geofence.msg.locationFailed', { reason: err.message }));
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }

  // Búsqueda de lugares: coordenadas pegadas, capas locales INEC y OpenStreetMap (Nominatim).

  /**
   * Al escribir solo se sugieren coordenadas y nombres de las capas INEC ya cargadas (sin red).
   * La política de Nominatim prohíbe el autocompletado contra su API: OSM se consulta con Enter o la lupa.
   */
  onSearchInput(value: string): void {
    this.searchQuery.set(value);
    this.searchError.set(null);
    this.searchStatus.set('');
    if (this.suggestTimer) clearTimeout(this.suggestTimer);
    const seq = ++this.searchSeq;
    this.isSearching.set(false);
    const local = this.localSuggestions(value);
    this.searchResults.set(local);
    this.activeSuggestion.set(-1);
    if (parseCoordinates(value) || this.cleanQuery(value).length < 3) return;

    // Sugerencias de OpenStreetMap vía Photon (admite autocompletado; Nominatim no lo permite).
    this.suggestTimer = setTimeout(async () => {
      try {
        const osm = await this.queryPhoton(value);
        if (seq !== this.searchSeq) return;
        this.searchResults.set(this.mergeSuggestions(local, osm));
      } catch {
        // Sin red o Photon no disponible: quedan las sugerencias INEC y la búsqueda con Enter.
      }
    }, 350);
  }

  private cleanQuery(query: string): string {
    return query.replace(GENERIC_PLACE_WORDS, '').replace(/\s+/g, ' ').trim();
  }

  /**
   * Orden final: coordenadas, lugares OSM dentro del área elegida, capas INEC, y lo demás de OSM.
   * Dentro de cada grupo, barrios/calles antes que comercios.
   */
  private mergeSuggestions(local: LocationSuggestion[], osm: LocationSuggestion[]): LocationSuggestion[] {
    const area = this.searchViewbox();
    const inside = (s: LocationSuggestion) =>
      s.lat !== undefined && this.isInsideViewbox({ lat: String(s.lat), lon: String(s.lng), display_name: '' }, area);
    const byRank = (a: LocationSuggestion, b: LocationSuggestion) => (b.rank ?? 0) - (a.rank ?? 0);
    // Distancia aproximada (grados) al centro del área: lo cercano va antes que lo lejano.
    const [west, north, east, south] = (area ?? '').split(',').map(Number);
    const centerLat = (north + south) / 2;
    const centerLng = (west + east) / 2;
    const distance = (s: LocationSuggestion) =>
      area && s.lat !== undefined && s.lng !== undefined ? Math.hypot(s.lat - centerLat, s.lng - centerLng) : 0;
    // ~15 km: el mismo cantón aunque el lugar caiga fuera del polígono de la parroquia elegida.
    const isNear = (s: LocationSuggestion) => inside(s) || (!!area && distance(s) < 0.135);
    const coords = local.filter((s) => s.kind === 'coords');
    const inec = local.filter((s) => s.kind !== 'coords');
    const near = osm.filter(isNear).sort((a, b) => Number(inside(b)) - Number(inside(a)) || byRank(a, b) || distance(a) - distance(b));
    const far = osm.filter((s) => !isNear(s)).sort((a, b) => distance(a) - distance(b) || byRank(a, b));
    return [...coords, ...near, ...inec, ...far].slice(0, 10);
  }

  /** Photon, sesgado al centro del área elegida y limitado a Ecuador. */
  private async queryPhoton(query: string): Promise<LocationSuggestion[]> {
    const q = this.cleanQuery(query) || query.trim();
    const params = new URLSearchParams({ q, limit: '15' });
    const viewbox = this.searchViewbox();
    if (viewbox) {
      const [west, north, east, south] = viewbox.split(',').map(Number);
      params.set('lat', ((north + south) / 2).toFixed(5));
      params.set('lon', ((west + east) / 2).toFixed(5));
    } else {
      // Ecuador continental.
      params.set('bbox', '-81.2,-5.1,-75.1,1.7');
    }
    const url = `https://photon.komoot.io/api/?${params.toString()}`;
    const cached = this.photonCache.get(url);
    if (cached) return cached;

    const response = await firstValueFrom(this.http.get<{ features?: PhotonFeature[] }>(url));
    const seen = new Set<string>();
    const suggestions: LocationSuggestion[] = [];
    for (const feature of response?.features ?? []) {
      const p = feature.properties ?? {};
      if (p.countrycode && p.countrycode.toUpperCase() !== 'EC') continue;
      const label = p.name || [p.street, p.housenumber].filter(Boolean).join(' ');
      if (!label) continue;
      const [type, icon, rank] = p.osm_key === 'highway'
        ? ['Calle', 'signpost', 4] as [string, string, number]
        : OSM_PLACE_TYPES[p.osm_value ?? ''] ?? ['Lugar', 'place', 1];
      const area = [p.district || p.locality, p.city || p.county, p.state]
        .filter((part, i, all): part is string => !!part && all.indexOf(part) === i && part !== label);
      const key = normalizeText(`${label}|${type}|${area[0] ?? ''}`);
      if (seen.has(key)) continue;
      seen.add(key);
      const [lng, lat] = feature.geometry.coordinates;
      suggestions.push({ kind: 'osm', label, detail: [type, ...area].join(' · '), lat, lng, icon, rank });
    }
    this.photonCache.set(url, suggestions);
    return suggestions;
  }

  onSearchKeydown(event: KeyboardEvent): void {
    const total = this.searchResults().length;
    switch (event.key) {
      case 'ArrowDown':
        if (!total) return;
        event.preventDefault();
        this.activeSuggestion.update((i) => (i + 1) % total);
        break;
      case 'ArrowUp':
        if (!total) return;
        event.preventDefault();
        this.activeSuggestion.update((i) => (i <= 0 ? total - 1 : i - 1));
        break;
      case 'Enter': {
        event.preventDefault();
        const active = this.searchResults()[this.activeSuggestion()];
        if (active) this.selectSuggestion(active);
        else void this.searchLocation();
        break;
      }
      case 'Escape':
        this.searchResults.set([]);
        this.activeSuggestion.set(-1);
        break;
    }
  }

  async searchLocation(): Promise<void> {
    const query = this.searchQuery().trim();
    if (!query) {
      this.clearSearch();
      return;
    }
    if (this.suggestTimer) clearTimeout(this.suggestTimer);

    const coords = parseCoordinates(query);
    if (coords) {
      this.selectSuggestion(this.coordinateSuggestion(coords));
      return;
    }

    const seq = ++this.searchSeq;
    const local = this.localSuggestions(query);
    this.isSearching.set(true);
    this.searchError.set(null);
    this.searchResults.set(local);
    this.activeSuggestion.set(-1);

    try {
      const area = this.searchViewbox();
      // Photon primero (tolera palabras incompletas); si ya hay algo dentro del área, basta.
      this.searchStatus.set(this.i18n.instant('geofence.msg.searchingPlaces'));
      const photon = await this.queryPhoton(query).catch(() => [] as LocationSuggestion[]);
      if (seq !== this.searchSeq) return;
      const photonNear = photon.some((s) =>
        this.isInsideViewbox({ lat: String(s.lat), lon: String(s.lng), display_name: '' }, area));
      if (photonNear || (!area && photon.length)) {
        this.searchResults.set(this.mergeSuggestions(local, photon));
        return;
      }

      const attempts = this.nominatimAttempts(query);
      const insideArea = (r: NominatimSearchResult) => this.isInsideViewbox(r, area);
      const found = new Map<string, NominatimSearchResult>();
      for (const [index, attempt] of attempts.entries()) {
        if (seq !== this.searchSeq) return;
        this.searchStatus.set(index > 0
          ? this.i18n.instant('geofence.msg.searchingOsmAttempt', { attempt: index + 1, total: attempts.length })
          : this.i18n.instant('geofence.msg.searchingOsm'));
        for (const result of await this.queryNominatim(attempt)) {
          found.set(`${result.lat},${result.lon}`, result);
        }
        // "viewbox" solo prioriza: un resultado fuera del área (ej. otro "Altamira" en Guayas) no detiene la búsqueda.
        if (!area ? found.size > 0 : [...found.values()].some(insideArea)) break;
      }
      if (seq !== this.searchSeq) return;

      const ranked = [...found.values()].sort((a, b) => Number(insideArea(b)) - Number(insideArea(a))).slice(0, 8);
      const osm = ranked.map((result): LocationSuggestion => {
        const [label, ...rest] = result.display_name.split(',');
        return {
          kind: 'osm', label: label.trim(), detail: rest.join(',').trim(),
          lat: Number.parseFloat(result.lat), lng: Number.parseFloat(result.lon), rank: 3,
        };
      });
      const merged = this.mergeSuggestions(local, [...osm, ...photon]);
      this.searchResults.set(merged);
      if (!merged.length) {
        this.searchError.set(this.i18n.instant('geofence.msg.noResults'));
      }
    } catch (error) {
      if (seq !== this.searchSeq) return;
      const status = (error as { status?: number })?.status;
      this.searchError.set(status === 429
        ? this.i18n.instant('geofence.msg.osmRateLimited')
        : status === 0 || !navigator.onLine
          ? this.i18n.instant('geofence.msg.osmOffline')
          : this.i18n.instant('geofence.msg.osmFailed'));
    } finally {
      if (seq === this.searchSeq) {
        this.isSearching.set(false);
        this.searchStatus.set('');
      }
    }
  }

  selectSuggestion(suggestion: LocationSuggestion): void {
    this.searchResults.set([]);
    this.activeSuggestion.set(-1);
    this.searchError.set(null);
    this.searchQuery.set(suggestion.label);
    this.pickedLabel.set(suggestion.label);
    if (suggestion.kind === 'parroquia' && suggestion.code) {
      this.onParroquiaChange(suggestion.code);
      return;
    }
    if (suggestion.kind === 'localidad') {
      this.onLocalidadChange(suggestion.label);
      return;
    }
    if (suggestion.lat !== undefined && suggestion.lng !== undefined) {
      this.selectSearchResult({ lat: String(suggestion.lat), lon: String(suggestion.lng), display_name: suggestion.label });
    }
  }

  private coordinateSuggestion(coords: { lat: number; lng: number }): LocationSuggestion {
    return {
      kind: 'coords', label: `${coords.lat.toFixed(6)}, ${coords.lng.toFixed(6)}`,
      detail: this.i18n.instant('geofence.msg.coordinates'), lat: coords.lat, lng: coords.lng,
    };
  }

  /** Coincidencias en coordenadas, parroquias DPA y localidades INEC de la parroquia elegida. */
  private localSuggestions(text: string): LocationSuggestion[] {
    const coords = parseCoordinates(text);
    if (coords) return [this.coordinateSuggestion(coords)];
    const needle = normalizeText(text.replace(GENERIC_PLACE_WORDS, ''));
    if (needle.length < 3) return [];

    // Solo parroquias de la provincia elegida (si hay), las del cantón primero.
    const canton = this.selectedCanton();
    const provincia = this.selectedProvincia();
    const outsideCanton = (code: string) => Number(!!canton && !code.startsWith(canton));
    const parroquias = this.allParroquias
      .filter((p) => (!provincia || p.code.startsWith(provincia)) && normalizeText(p.name).includes(needle))
      .sort((a, b) => outsideCanton(a.code) - outsideCanton(b.code))
      .slice(0, 3)
      .map((p): LocationSuggestion => ({
        kind: 'parroquia', label: p.name, code: p.code,
        detail: `Parroquia INEC ${p.code} · ${this.cantonName(p.code.substring(0, 4))}`,
      }));
    const parroquiaName = this.gisService.getParroquiaName(this.selectedParroquia());
    const localidades = this.localidadesList()
      .filter((name) => normalizeText(name).includes(needle))
      .slice(0, 4)
      .map((name): LocationSuggestion => ({
        kind: 'localidad', label: name, detail: `Localidad INEC${parroquiaName ? ` · ${parroquiaName}` : ''}`,
      }));
    return [...localidades, ...parroquias];
  }

  private cantonName(code: string): string {
    const canton = this.allCantones.find((c) => c.code === code);
    return canton ? canton.name.replace(/^\d+\s*-\s*/, '').trim() : '';
  }

  private provinciaName(code: string): string {
    const provincia = this.provinciasList().find((p) => p.code === code);
    return provincia ? provincia.name.replace(/^\d+\s*-\s*/, '').trim() : '';
  }

  /**
   * Intentos en orden: el texto tal cual priorizando el área elegida (viewbox sin "bounded"), sin palabras
   * genéricas, con cantón y provincia añadidos, y por último en todo Ecuador sin contexto.
   */
  private nominatimAttempts(query: string): Array<{ q: string; viewbox: string | null }> {
    const viewbox = this.searchViewbox();
    const cleaned = query.replace(GENERIC_PLACE_WORDS, '').replace(/\s+/g, ' ').trim() || query;
    const canton = this.cantonName(this.selectedCanton());
    const provincia = this.provinciaName(this.selectedProvincia());
    const context = [canton, provincia].filter((part) => part && !normalizeText(cleaned).includes(normalizeText(part)));
    const attempts = [
      { q: query, viewbox },
      { q: cleaned, viewbox },
      { q: context.length ? `${cleaned}, ${context.join(', ')}` : cleaned, viewbox: null },
      { q: cleaned, viewbox: null },
    ];
    const seen = new Set<string>();
    return attempts.filter((a) => {
      const key = `${normalizeText(a.q)}|${a.viewbox ?? ''}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  /** Recuadro de la parroquia elegida, o del cantón, o del mapa visible (left,top,right,bottom). */
  private searchViewbox(): string | null {
    const L = this.LInstance;
    let bounds: any = null;
    const parroquia = this.parroquiaLayersMap.get(this.selectedParroquia());
    if (parroquia?.getBounds) {
      bounds = parroquia.getBounds();
    } else if (L && this.selectedCanton()) {
      for (const [code, layer] of this.parroquiaLayersMap.entries()) {
        if (!code.startsWith(this.selectedCanton()) || !layer?.getBounds) continue;
        bounds = bounds ? bounds.extend(layer.getBounds()) : L.latLngBounds(layer.getBounds().getSouthWest(), layer.getBounds().getNorthEast());
      }
    }
    if (!bounds && this.map) bounds = this.map.getBounds();
    if (!bounds) return null;
    // Margen para no dejar fuera barrios en el borde del polígono.
    const padded = bounds.pad ? bounds.pad(0.2) : bounds;
    return [padded.getWest(), padded.getNorth(), padded.getEast(), padded.getSouth()].map((n: number) => n.toFixed(5)).join(',');
  }

  private isInsideViewbox(result: NominatimSearchResult, viewbox: string | null): boolean {
    if (!viewbox) return false;
    const [west, north, east, south] = viewbox.split(',').map(Number);
    const lat = Number.parseFloat(result.lat);
    const lng = Number.parseFloat(result.lon);
    return lat <= north && lat >= south && lng >= west && lng <= east;
  }

  /** Una consulta a Nominatim respetando el máximo de 1 petición por segundo, con caché por URL. */
  private async queryNominatim(attempt: { q: string; viewbox: string | null }): Promise<NominatimSearchResult[]> {
    const params = new URLSearchParams({
      format: 'jsonv2', q: attempt.q, countrycodes: 'ec', limit: '8', addressdetails: '0', 'accept-language': 'es',
    });
    if (attempt.viewbox) params.set('viewbox', attempt.viewbox);
    const url = `https://nominatim.openstreetmap.org/search?${params.toString()}`;
    const cached = this.nominatimCache.get(url);
    if (cached) return cached;

    const wait = this.lastNominatimAt + NOMINATIM_MIN_INTERVAL_MS - Date.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    this.lastNominatimAt = Date.now();
    // El navegador no permite fijar User-Agent; Nominatim identifica a las apps web por el Referer que envía el navegador.
    const results = (await firstValueFrom(this.http.get<NominatimSearchResult[]>(url))) ?? [];
    this.nominatimCache.set(url, results);
    return results;
  }

  selectSearchResult(result: NominatimSearchResult): void {
    const lat = Number.parseFloat(result.lat);
    const lng = Number.parseFloat(result.lon);

    if (Number.isNaN(lat) || Number.isNaN(lng)) return;

    this.searchResults.set([]);
    this.searchQuery.set(result.display_name.split(',')[0]);

    this.clearManzanaSelection();
    this.setPosition(lat, lng, true);

    const isRural = this.isRuralZone();
    const targetZoom = isRural ? 15 : 17;

    if (this.map) {
      this.map.flyTo([lat, lng], targetZoom);
    }

    // Si es zona urbana (zoom 17), asegurar precarga y visibilidad de manzanas en el lienzo
    if (!isRural) {
      const parCode = this.selectedParroquia();
      if (parCode) {
        this.gisService.getManzanasByParroquia(parCode).subscribe((fc: any) => {
          this.renderManzanas(fc);
        });
      }
    }
  }

  clearSearch(): void {
    this.searchSeq++;
    if (this.suggestTimer) clearTimeout(this.suggestTimer);
    this.searchQuery.set('');
    this.searchResults.set([]);
    this.searchError.set(null);
    this.searchStatus.set('');
    this.isSearching.set(false);
    this.activeSuggestion.set(-1);
  }

  private updateMarkerAndCircle(recenter = false): void {
    const lat = this.localLat();
    const lng = this.localLng();
    const radius = this.localRadius();

    if (lat === null || lng === null || !this.map) return;

    const latLng = [lat, lng] as [number, number];

    if (this.marker) {
      this.marker.setLatLng(latLng);
    }

    if (this.geofenceCircle) {
      if (this.isManzanaGeofence()) {
        // En Modo Manzana: Desactivar radio y remover el círculo del mapa
        this.geofenceCircle.setRadius(0);
        if (this.map.hasLayer(this.geofenceCircle)) {
          this.map.removeLayer(this.geofenceCircle);
        }
      } else {
        // En Modo Circular: Asegurar que el círculo esté en el mapa con su radio correspondiente
        if (!this.map.hasLayer(this.geofenceCircle)) {
          this.map.addLayer(this.geofenceCircle);
        }
        this.geofenceCircle.setLatLng(latLng);
        this.geofenceCircle.setRadius(radius);
      }
    }

    if (recenter && this.map) {
      this.map.panTo(latLng);
    }
  }

  private createCustomIcon(): any {
    if (!this.LInstance) return undefined;

    return this.LInstance.divIcon({
      className: 'custom-geofence-pin',
      html: `
        <div style="
          width: 32px;
          height: 32px;
          background: #10b981;
          border-radius: 50% 50% 50% 0;
          transform: rotate(-45deg);
          display: flex;
          align-items: center;
          justify-content: center;
          box-shadow: 0 4px 12px rgba(16, 185, 129, 0.4);
          border: 2px solid #ffffff;
        ">
          <div style="
            width: 10px;
            height: 10px;
            background: #ffffff;
            border-radius: 50%;
          "></div>
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 32],
    });
  }

  private emitGeofenceChange(): void {
    const name = this.localZoneName();
    const lat = this.localLat();
    const lng = this.localLng();
    const radius = this.localRadius();
    const inec = this.selectedInecInfo();
    const isManzanaGeofence = this.isManzanaGeofence();
    const manzanas = this.selectedManzanas();

    this.geofenceChange.emit({
      zone_name: name,
      target_lat: lat,
      target_lng: lng,
      radius_meters: isManzanaGeofence ? 0 : radius,
      hierarchy: {
        provincia: this.selectedProvincia() || undefined,
        canton: this.selectedCanton() || undefined,
        parroquia: this.selectedParroquia() || undefined,
        zona: this.selectedZona() || inec?.properties?.['cod_zona'] || undefined,
        localidad: this.selectedLocalidad() || inec?.properties?.['localidad'] || undefined,
        sector: this.selectedSector() || undefined,
        manzana: isManzanaGeofence ? manzanas[0] : undefined,
        manzanas: isManzanaGeofence ? [...manzanas] : undefined,
      },
      properties: {
        ...inec?.properties,
        geofence_type: isManzanaGeofence ? 'manzana_polygon' : 'circular_radius',
        polygon_geometry: isManzanaGeofence ? this.mergedManzanaGeometry() : undefined,
        manzanas_count: isManzanaGeofence ? manzanas.length : 0,
      },
    });
  }
}


