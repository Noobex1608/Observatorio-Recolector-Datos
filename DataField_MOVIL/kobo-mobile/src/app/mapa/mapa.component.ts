import { AfterViewInit, Component, ElementRef, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import type * as Leaflet from 'leaflet';
import { ApiService, MapCollector, MapZone, ProjectMap, ProjectSummary } from '../api.service';
import { AuthService } from '../auth.service';
import { DbService } from '../db.service';
import { ThemeService } from '../theme.service';
import { TranslatePipe } from '../translate.pipe';
import { loadLeaflet } from '../utils/load-leaflet';

const VACIO: ProjectMap = { zones: [], supervisors: [], collectors: [] };
/** Mismos colores que el recorrido de la web. */
const COLOR = { zona: '#2563eb', dentro: '#16805c', fuera: '#bc1421', sinVerificar: '#4e6277' };

/**
 * Mapa de campo. El encuestador ve sus zonas (de los formularios descargados, sin señal también);
 * el líder y el supervisor ven zonas y la última ubicación que cada encuestador registró en una encuesta.
 */
@Component({
  selector: 'app-mapa',
  imports: [TranslatePipe],
  templateUrl: './mapa.component.html',
  styleUrls: ['../estilos/pantalla-lista.css', './mapa.component.css'],
})
export class MapaComponent implements AfterViewInit, OnDestroy {
  private api = inject(ApiService);
  private auth = inject(AuthService);
  private db = inject(DbService);
  private router = inject(Router);
  theme = inject(ThemeService);

  readonly esEquipo = !this.auth.esModoDemo()
    && ['SUPER_ADMIN', 'ADMIN', 'PROJECT', 'SUPERVISOR'].includes(this.auth.obtenerRol() ?? '');
  readonly proyectos = signal<ProjectSummary[]>([]);
  readonly proyectoId = signal('');
  readonly datos = signal<ProjectMap>(VACIO);
  readonly cargando = signal(true);
  readonly error = signal('');
  readonly sinCalles = signal(false);
  readonly seleccion = signal('');
  readonly vacio = computed(() => !this.cargando() && !this.error() && this.datos().zones.length === 0);

  private readonly lienzo = viewChild.required<ElementRef<HTMLDivElement>>('lienzo');
  private leaflet?: typeof Leaflet;
  private mapa?: Leaflet.Map;
  private capa?: Leaflet.FeatureGroup;
  private readonly capasZona = new Map<string, Leaflet.Layer & { getBounds(): Leaflet.LatLngBounds }>();
  private destruido = false;

  async ngAfterViewInit(): Promise<void> {
    await Promise.all([this.iniciarMapa(), this.cargar()]);
  }

  ngOnDestroy(): void {
    this.destruido = true;
    this.mapa?.remove();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set('');
    try {
      if (!this.esEquipo) {
        const formularios = await this.db.forms.toArray();
        this.mostrar({ ...VACIO, zones: formularios.flatMap(f => (f.project_zones ?? []).map(z => ({ ...z, form_title: f.title }))) });
        return;
      }
      const servidor = this.auth.obtenerUrlServidor() ?? '';
      if (this.proyectos().length === 0) this.proyectos.set(await this.api.fetchProjects(servidor));
      const id = this.proyectoId() || this.proyectos()[0]?.id || '';
      this.proyectoId.set(id);
      const datos = id ? await this.api.fetchProjectMap(servidor, id) : VACIO;
      if (id === this.proyectoId()) this.mostrar(datos); // se pudo cambiar de proyecto mientras cargaba
    } catch (e: any) {
      if (e?.status === 401) {
        this.auth.logout();
        void this.router.navigate(['/login']);
        return;
      }
      this.error.set(e?.status ? (e.error?.message || this.theme.t('map_error')) : this.theme.t('map_offline'));
    } finally {
      this.cargando.set(false);
    }
  }

  cambiarProyecto(id: string): void {
    this.proyectoId.set(id);
    this.mostrar(VACIO);
    void this.cargar();
  }

  zonasDe(ids: string[]): string {
    return this.datos().zones.filter(z => ids.includes(z.id)).map(z => z.name).join(', ');
  }

  encuestadoresDe(zoneIds: string[]): number {
    return this.datos().collectors.filter(c => c.zone_ids.some(id => zoneIds.includes(id))).length;
  }

  estado(c: MapCollector): string {
    const inside = c.last_location?.inside;
    return !c.last_location ? 'map_no_location' : inside === true ? 'map_inside' : inside === false ? 'map_outside' : 'map_unverified';
  }

  hora(iso: string): string {
    return new Date(iso).toLocaleString(this.theme.lang() === 'en' ? 'en-US' : 'es-EC', { dateStyle: 'medium', timeStyle: 'short' });
  }

  /** Lleva el mapa a la última ubicación del encuestador o, si no tiene, a sus zonas. */
  irAEncuestador(c: MapCollector): void {
    if (c.last_location) {
      this.seleccion.set(`c${c.id}`);
      this.mapa?.setView([c.last_location.lat, c.last_location.lng], 17);
      this.subirAlMapa();
    } else {
      this.irAZonas(`c${c.id}`, c.zone_ids);
    }
  }

  irAZonas(clave: string, ids: string[]): void {
    this.seleccion.set(clave);
    const capas = ids.map(id => this.capasZona.get(id)).filter(capa => !!capa);
    if (!capas.length || !this.leaflet) return;
    const limites = capas.slice(1).reduce((total, capa) => total.extend(capa.getBounds()), this.leaflet.latLngBounds(
      capas[0].getBounds().getSouthWest(), capas[0].getBounds().getNorthEast()));
    this.mapa?.fitBounds(limites, { padding: [24, 24], maxZoom: 17 });
    this.subirAlMapa();
  }

  volver(): void {
    void this.router.navigate(['/']);
  }

  private subirAlMapa(): void {
    this.lienzo().nativeElement.scrollIntoView({ block: 'center' });
  }

  private mostrar(datos: ProjectMap): void {
    this.datos.set(datos);
    this.seleccion.set('');
    this.pintar();
  }

  private async iniciarMapa(): Promise<void> {
    const L = await loadLeaflet();
    if (this.destruido) return;
    this.leaflet = L;
    this.mapa = L.map(this.lienzo().nativeElement).setView([-1.4, -78.9], 7);
    const calles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(this.mapa);
    calles.on('tileerror', () => this.sinCalles.set(true));
    calles.on('tileload', () => this.sinCalles.set(false));
    this.capa = L.featureGroup().addTo(this.mapa);
    this.pintar();
  }

  private pintar(): void {
    const L = this.leaflet;
    if (!L || !this.capa || !this.mapa) return;
    this.capa.clearLayers();
    this.capasZona.clear();
    for (const zona of this.datos().zones) {
      const capa = this.capaDeZona(L, zona);
      if (!capa) continue;
      capa.bindTooltip(this.texto(zona.name)).addTo(this.capa);
      this.capasZona.set(zona.id, capa);
    }
    for (const c of this.datos().collectors) {
      if (!c.last_location) continue;
      const inside = c.last_location.inside;
      const punto = L.circleMarker([c.last_location.lat, c.last_location.lng], {
        radius: 9, color: '#ffffff', weight: 2, fillOpacity: 1,
        fillColor: inside === true ? COLOR.dentro : inside === false ? COLOR.fuera : COLOR.sinVerificar,
      });
      punto.bindTooltip(this.texto(c.name), { permanent: true, direction: 'top', offset: [0, -8] }).addTo(this.capa);
      punto.on('click', () => this.seleccion.set(`c${c.id}`));
    }
    const limites = this.capa.getBounds();
    if (limites.isValid()) this.mapa.fitBounds(limites, { padding: [24, 24], maxZoom: 17 });
  }

  private capaDeZona(L: typeof Leaflet, zona: MapZone) {
    const estilo = { color: COLOR.zona, weight: 2, fillOpacity: 0.12 };
    if (zona.geofence_type !== 'radius' && zona.geometry_json) {
      const capa = L.geoJSON(zona.geometry_json, { style: () => estilo });
      return capa.getBounds().isValid() ? capa : null;
    }
    return zona.target_lat != null && zona.target_lng != null
      ? L.circle([zona.target_lat, zona.target_lng], { ...estilo, radius: zona.radius_meters || 100 }) : null;
  }

  /** Leaflet interpreta los textos como HTML: los nombres se pasan como nodo de texto. */
  private texto(valor: string): HTMLElement {
    const nodo = document.createElement('span');
    nodo.textContent = valor;
    return nodo;
  }
}
