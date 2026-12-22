import { Type } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { vi } from 'vitest';
import { ApiService } from './api.service';
import { AuthService } from './auth.service';
import { BorradoresComponent } from './borradores/borradores.component';
import { DbService } from './db.service';
import { EnviadosComponent } from './enviados/enviados.component';
import { InicioComponent } from './inicio/inicio.component';
import { ListaEncuestasComponent } from './lista-encuestas/lista-encuestas.component';
import { ListoParaEnviarComponent } from './listo-para-enviar/listo-para-enviar.component';
import { LlenarEncuestaComponent } from './llenar-encuesta/llenar-encuesta.component';
import { MapaComponent } from './mapa/mapa.component';
import { LocationService } from './services/location.service';
import { StorageService } from './storage.service';
import { SyncService } from './sync.service';
import { ThemeService } from './theme.service';
import { ToastService } from './toast.service';

/** Espera a que terminen las promesas encadenadas de ngOnInit. */
const flush = async (times = 5) => {
  for (let i = 0; i < times; i++) await new Promise(resolve => setTimeout(resolve, 0));
};

/** Tabla de Dexie simulada: devuelve `rows` en cualquier consulta. */
function fakeTable(rows: any[] = []) {
  const query = {
    equals: () => query,
    reverse: () => query,
    toArray: async () => rows,
    count: async () => rows.length,
    first: async () => rows[0],
    delete: async () => undefined,
  };
  return {
    where: () => query,
    toArray: async () => rows,
    count: async () => rows.length,
    get: async (id: string) => rows.find(row => row.id === id),
    add: vi.fn(async () => 1),
    update: vi.fn(async () => 1),
    delete: vi.fn(async () => undefined),
    bulkDelete: vi.fn(async () => undefined),
  };
}

function fakeDb(forms: any[] = [], responses: any[] = []) {
  return {
    forms: fakeTable(forms),
    responses: fakeTable(responses),
    mediaBlobs: fakeTable([]),
    transaction: vi.fn(async (...args: any[]) => args[args.length - 1]()),
  };
}

function setup<T>(component: Type<T>, providers: any[] = []) {
  const router = { navigate: vi.fn().mockResolvedValue(true) };
  const toast = { show: vi.fn() };
  TestBed.overrideComponent(component, { set: { template: '', imports: [] } });
  TestBed.configureTestingModule({
    providers: [
      { provide: Router, useValue: router },
      { provide: ToastService, useValue: toast },
      { provide: ThemeService, useValue: { t: (key: string) => key, isDark: () => false } },
      ...providers,
    ],
  });
  const fixture = TestBed.createComponent(component);
  return { fixture, instance: fixture.componentInstance as any, router, toast };
}

describe('Pantallas de la app: carga inicial y navegación', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('Borradores carga los borradores y navega', async () => {
    const draft = { id: 4, formId: 'f1', estado: 'borrador' };
    const { instance, router } = setup(BorradoresComponent, [{ provide: DbService, useValue: fakeDb([], [draft]) }]);

    instance.ngOnInit();
    await flush();
    expect(instance.borradores).toEqual([draft]);

    instance.continuar(draft);
    instance.volver();
    expect(router.navigate).toHaveBeenCalledWith(['/llenar', 'f1'], { queryParams: { continue: 'true' } });
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('Enviados carga las respuestas enviadas y vuelve al inicio', async () => {
    const sent = { id: 1, formId: 'f1', estado: 'enviado' };
    const { instance, router } = setup(EnviadosComponent, [{ provide: DbService, useValue: fakeDb([], [sent]) }]);

    instance.ngOnInit();
    await flush();
    expect(instance.enviados).toEqual([sent]);
    // El detalle muestra el texto de cada pregunta y respuestas legibles, sin metadatos.
    const questions = [
      { id: 'a', type: 'NUMBER', label: 'Edad', order: 0, required: false },
      { id: 'n', type: 'NOTE', label: 'Gracias', order: 1, required: false },
      { id: 'm', type: 'MULTIPLE_CHOICE', label: 'Medios', order: 2, required: false },
      { id: 'g', type: 'GPS', label: 'Ubicación', order: 3, required: false },
      { id: 'f', type: 'MULTIMEDIA', label: 'Foto', order: 4, required: false },
      { id: 'v', type: 'TEXT', label: 'Comentario', order: 5, required: false },
    ];
    const answers = { a: 31, m: ['Radio', 'TV'], g: { latitude: -0.95, longitude: -80.72, accuracy: 8.4 }, f: { blobId: 'b1', mediaType: 'IMAGE' }, _location_trace: { points: [] } };
    expect(instance.respuestasLegibles(answers, questions as any).map((r: any) => [r.label, r.valor])).toEqual([
      ['Edad', '31'], ['Medios', 'Radio, TV'], ['Ubicación', '-0.95000, -80.72000 (±8 m)'],
      ['Foto', 'Archivo adjunto (image)'], ['Comentario', 'Sin respuesta'],
    ]);
    expect(instance.respuestasLegibles({ a: 1, _location_trace: {} }, []).map((r: any) => r.valor)).toEqual(['1']);

    instance.volver();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('Listo para enviar filtra los pendientes y vuelve al inicio', async () => {
    const storage = { obtenerFormularios: vi.fn(async () => [
      { id: 1, estado: 'listo-para-enviar' }, { id: 2, estado: 'borrador' },
    ]) };
    const { instance, router } = setup(ListoParaEnviarComponent, [
      { provide: StorageService, useValue: storage },
      { provide: SyncService, useValue: {} },
      { provide: AuthService, useValue: { esModoDemo: () => false } },
    ]);

    instance.ngOnInit();
    await flush();
    expect(instance.formularios.map((f: any) => f.id)).toEqual([1]);
    // Sin selección, el botón envía todas.
    expect(instance.textoEnviar).toBe('Enviar encuesta');

    instance.volver();
    expect(router.navigate).toHaveBeenCalledWith(['/']);
  });

  it('Lista de encuestas actualiza el avance con conexión y abre solo las habilitadas', async () => {
    const sync = { actualizarAvance: vi.fn(async () => ({ quitados: [], conPendientes: [] })) };
    const { instance, router, toast } = setup(ListaEncuestasComponent, [
      { provide: DbService, useValue: fakeDb([{ id: 'f1', title: 'Hogares', questions: [] }]) },
      { provide: SyncService, useValue: sync },
      { provide: AuthService, useValue: { obtenerRol: () => 'RECOLECTOR' } },
    ]);

    instance.ngOnInit();
    await flush();
    expect(sync.actualizarAvance).toHaveBeenCalled();

    // Bloqueada: no navega, pero explica por qué (antes el toque no hacía nada).
    const base = { id: 'f1', start_date: '2026-12-29', end_date: '2026-12-30', completado: false, expirado: false, noIniciado: false };
    instance.irALlenar({ ...base, noIniciado: true });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringContaining('se habilita el 2026-12-29'), 'info');
    instance.irALlenar({ ...base, expirado: true });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringContaining('terminó el 2026-12-30'), 'info');
    instance.irALlenar({ ...base, completado: true });
    expect(toast.show).toHaveBeenLastCalledWith(expect.stringContaining('meta de respuestas'), 'info');
    expect(router.navigate).not.toHaveBeenCalled();

    instance.irALlenar(base);
    expect(router.navigate).toHaveBeenCalledWith(['/llenar', 'f1']);
  });

  describe('Inicio', () => {
    function inicio(syncOverrides: Record<string, unknown> = {}) {
      const auth = {
        obtenerUrlServidor: () => 'https://api.uleam.test',
        obtenerUsuario: () => 'Ana',
        esModoDemo: () => false,
        logout: vi.fn(),
      };
      const api = { logout: vi.fn(async () => undefined) };
      const sync = { cantidadPendientes: vi.fn(async () => 0), ...syncOverrides };
      const ctx = setup(InicioComponent, [
        { provide: DbService, useValue: fakeDb() },
        { provide: AuthService, useValue: auth },
        { provide: ApiService, useValue: api },
        { provide: SyncService, useValue: sync },
      ]);
      return { ...ctx, auth, api };
    }

    it('carga contadores y navega a cada sección', async () => {
      const { instance, router, toast } = inicio();
      instance.ngOnInit();
      await flush();
      expect(instance.nombreUsuario).toBe('Ana');

      instance.abrirSeccion('Listo para enviar');
      instance.abrirSeccion('Borradores');
      instance.abrirSeccion('Enviado');
      instance.abrirSeccion('Borrar formulario');
      instance.irAjustes();
      instance.irPerfil();
      await flush();

      for (const route of ['/listo-para-enviar', '/borradores', '/enviados', '/ajustes', '/perfil']) {
        expect(router.navigate).toHaveBeenCalledWith([route]);
      }
      expect(toast.show).toHaveBeenCalledWith('No hay formularios descargados para borrar.', 'info');
      instance.ngOnDestroy();
    });

    it('vuelve al login cuando el servidor responde 401', async () => {
      const unauthorized = async () => { throw { status: 401 }; };
      const { instance, router, auth } = inicio({
        obtenerFormulariosDisponibles: unauthorized,
        sincronizarFormularios: unauthorized,
        enviarPendientes: unauthorized,
        cantidadPendientes: vi.fn(async () => 2),
      });
      instance.isOnline = true;

      await instance.iniciarDescarga();
      instance.seleccionDescarga.add('f1');
      await instance.confirmarDescarga();
      await instance.enviarFormulariosAlServidor();

      expect(auth.logout).toHaveBeenCalledTimes(3);
      expect(router.navigate).toHaveBeenCalledWith(['/login']);
    });

    it('cierra sesión revocando el token en el servidor', async () => {
      const { instance, router, auth, api } = inicio();
      Object.defineProperty(navigator, 'onLine', { value: true, configurable: true });

      await instance.cerrarSesion();

      expect(api.logout).toHaveBeenCalledWith('https://api.uleam.test');
      expect(auth.logout).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/login']);
    });
  });

  describe('Llenar encuesta', () => {
    const form = {
      id: 'f1', title: 'Hogares', link_uuid: 'l1', step_by_step: true,
      project_zones: [{ id: 'z1', name: 'Centro', geofence_type: 'radius', target_lat: -0.95, target_lng: -80.72, radius_meters: 500 }],
      questions: [
        { id: 'a', type: 'NUMBER', label: 'A', order: 0, required: false },
        { id: 'b', type: 'TEXT', label: 'B', order: 1, required: false },
        { id: 'c', type: 'NUMBER', label: 'C', order: 2, required: false },
        { id: 'total', type: 'CALCULATE', label: 'Total', order: 3, required: false, calculation_expression: '${a} + ${b} + ${c}' },
      ],
    };

    function llenar(params: Record<string, string> = { id: 'f1' }) {
      const db = fakeDb([form], []);
      const location = {
        getCurrentPosition: vi.fn(async () => ({ latitude: -0.95, longitude: -80.72, accuracy: 5, timestamp: new Date().toISOString() })),
        permissionStatus: () => 'granted',
      };
      const route = { snapshot: { paramMap: convertToParamMap(params), queryParamMap: convertToParamMap({}) } };
      const ctx = setup(LlenarEncuestaComponent, [
        { provide: DbService, useValue: db },
        { provide: LocationService, useValue: location },
        { provide: ActivatedRoute, useValue: route },
      ]);
      return { ...ctx, db, location };
    }

    it('sin identificador muestra el error de carga', async () => {
      const { instance } = llenar({});
      instance.ngOnInit();
      await flush();
      expect(instance.errorCarga).toBe('ID de formulario no válido.');
    });

    it('verifica la zona al abrir y calcula expresiones con números y texto', async () => {
      const { instance, location } = llenar();
      instance.ngOnInit();
      await flush(10);
      expect(location.getCurrentPosition).toHaveBeenCalled();

      instance.respuestas['a'] = 2;
      instance.respuestas['b'] = ' 3 ';
      instance.respuestas['c'] = Number.NaN;
      instance.evaluarCalculosBackground();
      expect(instance.respuestas['total']).toBe(5);

      instance.respuestas['b'] = 'texto';
      instance.evaluarCalculosBackground();
      expect(instance.respuestas['total']).toBe(2);
    });

    it('guarda borrador y encuesta y vuelve al inicio', async () => {
      const { instance, router, db } = llenar();
      instance.ngOnInit();
      await flush(10);

      await instance.guardarBorrador();
      await instance.guardarFormulario();

      expect(db.responses.add).toHaveBeenCalled();
      expect(router.navigate).toHaveBeenCalledWith(['/']);
    });

    it('no deja avanzar ni enviar con una cédula inválida, aunque sea opcional', async () => {
      const { instance, toast } = llenar();
      instance.ngOnInit();
      await flush(10);
      const cedula = { id: 'ced', type: 'TEXT', label: 'Cédula', order: 0, required: false, properties: { text_format: 'cedula_ec' } };
      instance.formulario = { ...form, questions: [cedula] };
      instance.preguntaActualIndex = 0;

      instance.respuestas['ced'] = '1710034066';
      expect(instance.puedeAvanzar).toBe(false);
      expect(instance.formValido()).toBe(false);
      instance.avanzarPregunta();
      expect(toast.show).toHaveBeenCalledWith('La cédula no es válida: revise el último dígito.', 'error');
      expect(instance.camposTocados.has('ced')).toBe(true);

      instance.respuestas['ced'] = '171003406-5';
      expect(instance.puedeAvanzar).toBe(true);
      expect(instance.formValido()).toBe(true);
    });

    it('«Atrás» vuelve a la pregunta anterior real y salta subpreguntas ocultas', async () => {
      const { instance } = llenar();
      instance.ngOnInit();
      await flush(10);
      const provincia = { id: 'prov', type: 'SINGLE_CHOICE', label: 'Provincia', order: 0, required: true, options: ['Manabí', 'Otro'] };
      const otra = { id: 'otra', type: 'TEXT', label: 'Provincia (escriba)', order: 1, required: true, parent_question_id: 'prov', properties: { show_if: { options: ['Otro'] } } };
      const canton = { id: 'cant', type: 'SINGLE_CHOICE', label: 'Cantón', order: 2, required: true, options: ['Manta'] };
      instance.formulario = { ...form, step_by_step: true, questions: [provincia, otra, canton] };
      instance.preguntaActualIndex = 0;

      instance.respuestas['prov'] = 'Manabí';
      instance.avanzarPregunta();
      expect(instance.preguntaActualIndex).toBe(2); // salta «escriba el nombre»
      instance.retrocederPregunta();
      expect(instance.preguntaActualIndex).toBe(0); // antes volvía a la subpregunta oculta

      // Sin historial (borrador continuado en el cantón) también salta la oculta.
      instance.preguntaActualIndex = 2;
      instance.retrocederPregunta();
      expect(instance.preguntaActualIndex).toBe(0);
    });

    it('acepta o rechaza el consentimiento', async () => {
      const { instance, router } = llenar();
      instance.ngOnInit();
      await flush(10);

      instance.aceptarConsentimiento();
      await flush();
      expect(instance.respuestas['_consentimiento_aceptado']).toBe(true);
      // Aceptar guarda el borrador pero no saca de la encuesta.
      expect(instance.draftId).toBeDefined();
      expect(instance.mostrarConsentimiento).toBe(false);
      expect(router.navigate).not.toHaveBeenCalled();

      instance.draftId = 7;
      await instance.rechazarConsentimiento();
      expect(router.navigate).toHaveBeenCalledWith(['/lista']);
    });

    it('las opciones que continúan pasan por la pregunta que otras usan como destino', async () => {
      const { instance } = llenar();
      instance.ngOnInit();
      await flush(10);
      const cargo = { id: 'cargo', type: 'SINGLE_CHOICE', label: 'Cargo', order: 0, required: true, options: ['A', 'B', 'C'],
        branch_rules: [{ option_index: 2, action: 'GO_TO', next_question_id: 'escala' }] };
      const detalle = { id: 'detalle', type: 'TEXT', label: 'Detalle', order: 1, required: false };
      const escala = { id: 'escala', type: 'TEXT', label: 'Escala', order: 2, required: false };
      const fin = { id: 'fin', type: 'TEXT', label: 'Fin', order: 3, required: false };
      instance.formulario = { ...form, step_by_step: true, questions: [cargo, detalle, escala, fin] };

      const recorrido = (opcion: string) => {
        instance.preguntaActualIndex = 0;
        instance.respuestas['cargo'] = opcion;
        const indices = [];
        for (let i = 0; i < 3 && instance.preguntaActualIndex < 3; i++) { instance.avanzarPregunta(); indices.push(instance.preguntaActualIndex); }
        return indices;
      };
      expect(recorrido('A')).toEqual([1, 2, 3]);
      expect(recorrido('C')).toEqual([2, 3]);
    });
  });

  describe('Mapa', () => {
    const zona = { id: 'z1', name: 'Centro', geofence_type: 'radius', target_lat: -0.95, target_lng: -80.72, radius_meters: 500 };
    const equipo = {
      zones: [zona], supervisors: [{ id: 3, name: 'Sol', zone_ids: ['z1'] }],
      collectors: [
        { id: 1, name: '<b>Ana</b>', zone_ids: ['z1'], last_location: { lat: -0.95, lng: -80.72, accuracy: 8, at: '2026-12-21T15:00:00Z', inside: true } },
        { id: 2, name: 'Beto', zone_ids: ['z1'], last_location: null },
      ],
    };

    /** Con la plantilla real y Leaflet real: comprueba también lo que se dibuja. */
    async function mapa(rol: string, api: Record<string, unknown> = {}) {
      const router = { navigate: vi.fn().mockResolvedValue(true) };
      const auth = { obtenerRol: () => rol, esModoDemo: () => false, obtenerUrlServidor: () => 'https://api.uleam.test', logout: vi.fn() };
      TestBed.configureTestingModule({ providers: [
        { provide: Router, useValue: router },
        { provide: AuthService, useValue: auth },
        { provide: ApiService, useValue: api },
        { provide: DbService, useValue: fakeDb([{ id: 'f1', title: 'Hogares', project_zones: [zona] }, { id: 'f2', title: 'Sin zonas' }]) },
      ] });
      Element.prototype.scrollIntoView = vi.fn();
      const fixture = TestBed.createComponent(MapaComponent);
      fixture.detectChanges();
      await vi.waitFor(() => { if (fixture.componentInstance.cargando() || !(fixture.componentInstance as any).capa) throw new Error('cargando'); });
      fixture.detectChanges();
      return { fixture, texto: fixture.nativeElement.textContent as string, instance: fixture.componentInstance as any, auth, router };
    }

    it('el encuestador ve sus zonas descargadas sin pedir nada al servidor', async () => {
      const { instance, texto } = await mapa('RECOLECTOR');
      expect(texto).toContain('Centro');
      expect(texto).toContain('Hogares');
      expect(instance.capasZona.size).toBe(1);
    });

    it('el líder ve supervisores y encuestadores, y los nombres no se interpretan como HTML', async () => {
      const api = { fetchProjects: vi.fn(async () => [{ id: 'p1', name: 'Censo' }]), fetchProjectMap: vi.fn(async () => equipo) };
      const { fixture, instance, texto } = await mapa('PROJECT', api);
      expect(api.fetchProjectMap).toHaveBeenCalledWith('https://api.uleam.test', 'p1');
      for (const parte of ['Sol', 'Dentro de su zona', 'Sin ubicación']) expect(texto).toContain(parte);
      expect(fixture.nativeElement.querySelector('.leaflet-tooltip b')).toBeNull();

      instance.irAEncuestador(equipo.collectors[0]);
      expect(instance.mapa.getZoom()).toBe(17);
      expect(instance.mapa.getCenter().lat).toBeCloseTo(-0.95, 3);
      instance.irAEncuestador(equipo.collectors[1]);
      expect(instance.seleccion()).toBe('c2');
    });

    it('sin conexión lo explica y con la sesión vencida vuelve al ingreso', async () => {
      const sinRed = await mapa('SUPERVISOR', { fetchProjects: async () => { throw { status: 0 }; } });
      expect(sinRed.texto).toContain('Necesitas conexión');
      TestBed.resetTestingModule();
      const vencida = await mapa('SUPERVISOR', { fetchProjects: async () => { throw { status: 401 }; } });
      expect(vencida.auth.logout).toHaveBeenCalled();
      expect(vencida.router.navigate).toHaveBeenCalledWith(['/login']);
    });
  });
});
