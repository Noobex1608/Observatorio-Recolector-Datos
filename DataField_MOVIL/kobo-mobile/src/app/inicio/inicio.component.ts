import { APP_INFO } from '../app-info';
import { Component, OnInit, OnDestroy, inject, ChangeDetectorRef } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';
import { DbService } from '../db.service';
import { AuthService } from '../auth.service';
import { ApiService } from '../api.service';
import { SyncService, avisoRetirados, textoEspera } from '../sync.service';
import { ThemeService } from '../theme.service';
import { ToastService } from '../toast.service';
import { ROLES } from '../ajustes/ajustes.component';
import { TranslatePipe } from '../translate.pipe';
import { StoragePersistenceService } from '../services/storage-persistence.service';

@Component({
  selector: 'app-inicio',
  imports: [RouterLink, CommonModule, TranslatePipe],
  templateUrl: './inicio.component.html',
  styleUrls: ['./inicio.component.css']
})
export class InicioComponent implements OnInit, OnDestroy {
  private db = inject(DbService);
  private auth = inject(AuthService);
  private api = inject(ApiService);
  private sync = inject(SyncService);
  private router = inject(Router);
  private cdr = inject(ChangeDetectorRef);
  private toast = inject(ToastService);
  theme = inject(ThemeService);
  /** Si el navegador puede borrar lo que no se envió (se avisa en el inicio cuando hay pendientes). */
  readonly persistence = inject(StoragePersistenceService);

  cargando = false;
  enviando = false;
  cantidadListos = 0;
  cantidadBorradores = 0;
  cantidadDescargados = 0;
  cantidadEnviados = 0;
  isOnline = true;
  urlServidor: string | null = null;
  nombreUsuario: string | null = null;
  mostrarMenuPerfil = false;

  mostrarSelectorDescarga = false;
  formulariosDisponibles: { id: string; title: string }[] = [];
  seleccionDescarga = new Set<string>();
  descargandoSeleccion = false;

  mostrarSelectorBorrar = false;
  formulariosLocales: { id: string; title: string; downloadedAt: number }[] = [];
  seleccionBorrar = new Set<string>();
  borrandoSeleccion = false;
  /** Opcional al quitar formularios: borrar también el registro local de lo ya enviado. */
  borrarEnviadosAlQuitar = false;

  ngOnInit(): void {
    void this.inicializar();
  }

  private async inicializar(): Promise<void> {
    await this.cargarContadores();
    this.urlServidor = this.auth.obtenerUrlServidor();
    this.nombreUsuario = this.auth.obtenerUsuario();
    this.isOnline = navigator.onLine;
    await this.persistence.refresh();
    this.cdr.detectChanges();
    window.addEventListener('online', this.actualizarEstadoRed);
    window.addEventListener('offline', this.actualizarEstadoRed);
    void this.retirarFormulariosNoDisponibles();
  }

  /** Con conexión, quita los formularios archivados o retirados en el servidor (y su registro de enviados). */
  private async retirarFormulariosNoDisponibles(): Promise<void> {
    if (!navigator.onLine) return;
    try {
      const aviso = avisoRetirados(await this.sync.actualizarAvance());
      if (!aviso) return;
      await this.cargarContadores();
      this.toast.show(aviso, 'info');
      this.cdr.detectChanges();
    } catch {
      // Sin servidor se quedan los datos guardados; se reintenta en la próxima apertura.
    }
  }

  ngOnDestroy() {
    window.removeEventListener('online', this.actualizarEstadoRed);
    window.removeEventListener('offline', this.actualizarEstadoRed);
  }

  async cargarContadores() {
    this.cantidadListos = await this.sync.cantidadPendientes();
    this.cantidadBorradores = await this.db.responses.where('estado').equals('borrador').count();
    this.cantidadDescargados = await this.db.forms.count();
    this.cantidadEnviados = await this.db.responses.where('estado').equals('enviado').count();
  }

  /** «Tienes 1 encuesta por enviar» / «Tienes 3 encuestas por enviar». */
  get tituloPendientes(): string {
    return this.theme.t(this.cantidadListos === 1 ? 'pending_title_one' : 'pending_title_many').replace('{n}', String(this.cantidadListos));
  }

  /** «Jueves, 19 de noviembre» en el idioma de la app. */
  get fechaHoy(): string {
    const texto = new Date().toLocaleDateString(this.theme.lang() === 'en' ? 'en-US' : 'es-EC', { weekday: 'long', day: 'numeric', month: 'long' });
    return texto.charAt(0).toUpperCase() + texto.slice(1);
  }

  get saludo(): string {
    const nombre = (this.nombreUsuario ?? '').trim().split(/\s+/)[0];
    return nombre ? this.theme.t('greeting').replace('{name}', nombre) : this.theme.t('app_subtitle');
  }

  get detalleFormularios(): string {
    return this.theme.t(this.cantidadDescargados === 1 ? 'forms_on_phone_one' : 'forms_on_phone_many').replace('{n}', String(this.cantidadDescargados));
  }

  /** Riesgo real: hay algo sin enviar y el navegador no garantiza conservarlo. */
  get riesgoAlmacenamiento(): boolean {
    return this.persistence.state() === 'best-effort' && this.cantidadListos + this.cantidadBorradores > 0;
  }

  actualizarEstadoRed = () => {
    this.isOnline = navigator.onLine;
    this.cdr.detectChanges();
  };

  toggleMenuPerfil() {
    this.mostrarMenuPerfil = !this.mostrarMenuPerfil;
  }

  cerrarMenuPerfil() {
    this.mostrarMenuPerfil = false;
  }

  get rol(): string {
    return ROLES[this.auth.obtenerRol() ?? ''] ?? '';
  }

  /** El líder y el supervisor ven al equipo en el mapa; el encuestador, sus zonas. */
  get ayudaMapa(): string {
    return ['', ROLES['RECOLECTOR']].includes(this.rol) ? 'map_help_own' : 'map_help_team';
  }

  get inicialUsuario(): string {
    return this.nombreUsuario?.charAt(0).toUpperCase() ?? 'U';
  }

  abrirSeccion(nombre: string) {
    if (nombre === 'Listo para enviar') {
      void this.router.navigate(['/listo-para-enviar']);
    } else if (nombre === 'Borradores') {
      void this.router.navigate(['/borradores']);
    } else if (nombre === 'Enviado') {
      void this.router.navigate(['/enviados']);
    } else if (nombre === 'Borrar formulario') {
      void this.iniciarBorrar();
    }
  }

  async iniciarBorrar() {
    if (this.borrandoSeleccion) return;
    this.borrandoSeleccion = true;
    this.cdr.detectChanges();

    this.formulariosLocales = (await this.db.forms.toArray()).map(f => ({
      id: f.id,
      title: f.title,
      downloadedAt: f.downloadedAt
    }));

    this.borrandoSeleccion = false;
    this.borrarEnviadosAlQuitar = false;

    if (this.formulariosLocales.length === 0) {
      this.toast.show('No hay formularios descargados para borrar.', 'info');
      return;
    }

    this.mostrarSelectorBorrar = true;
    this.cdr.detectChanges();
  }

  toggleSeleccionBorrar(id: string) {
    if (this.seleccionBorrar.has(id)) {
      this.seleccionBorrar.delete(id);
    } else {
      this.seleccionBorrar.add(id);
    }
  }

  seleccionarTodosBorrar() {
    if (this.seleccionBorrar.size === this.formulariosLocales.length) {
      this.seleccionBorrar.clear();
    } else {
      this.formulariosLocales.forEach(f => this.seleccionBorrar.add(f.id));
    }
  }

  async confirmarBorrar() {
    if (this.seleccionBorrar.size === 0) {
      this.toast.show('Selecciona al menos un formulario para borrar.', 'info');
      return;
    }

    this.mostrarSelectorBorrar = false;
    this.borrandoSeleccion = true;
    this.cdr.detectChanges();

    const ids = Array.from(this.seleccionBorrar);
    let enviadosBorrados = 0;
    try {
      await Promise.all(ids.map(id => this.db.forms.delete(id)));
      // Solo lo ya enviado (sigue en el servidor); borradores y pendientes de envío se conservan.
      if (this.borrarEnviadosAlQuitar) enviadosBorrados = await this.sync.limpiarEnviados(ids);
    } finally {
      this.seleccionBorrar.clear();
      this.borrarEnviadosAlQuitar = false;
      this.borrandoSeleccion = false;
    }

    await this.cargarContadores();
    this.toast.show(enviadosBorrados > 0
      ? `Se quitaron ${ids.length} formulario(s) y el registro de ${enviadosBorrados} encuesta(s) enviada(s). Siguen guardadas en el servidor.`
      : `Se eliminaron ${ids.length} formulario(s) del dispositivo.`);
    this.cdr.detectChanges();
  }

  cancelarBorrar() {
    this.mostrarSelectorBorrar = false;
    this.seleccionBorrar.clear();
  }

  irAjustes() {
    void this.router.navigate(['/ajustes']);
  }

  irPerfil() {
    void this.router.navigate(['/perfil']);
  }

  /** "Acerca de" vive en Ajustes: información fija y completa, no un aviso pasajero. */
  verAcercaDe() {
    void this.router.navigate(['/ajustes'], { fragment: 'acerca-de' });
  }

  readonly appInfo = APP_INFO;

  async iniciarDescarga() {
    if (this.descargandoSeleccion) return;
    if (!this.isOnline) {
      this.toast.show('No puedes descargar sin conexión a internet.', 'error');
      return;
    }

    this.descargandoSeleccion = true;
    this.cdr.detectChanges();

    try {
      this.formulariosDisponibles = await this.sync.obtenerFormulariosDisponibles();
      this.descargandoSeleccion = false;

      if (this.formulariosDisponibles.length === 0) {
        this.toast.show('No hay formularios disponibles en el servidor.', 'info');
        return;
      }

      this.mostrarSelectorDescarga = true;
    } catch (err: any) {
      this.descargandoSeleccion = false;
      if (err?.status === 401) {
        this.toast.show('Sesión expirada o no autorizada. Redirigiendo al login...', 'error');
        this.auth.logout();
        void this.router.navigate(['/login']);
      } else {
        this.toast.show('Error al conectar con el servidor.', 'error');
      }
    }

    this.cdr.detectChanges();
  }

  toggleSeleccionDescarga(id: string) {
    if (this.seleccionDescarga.has(id)) {
      this.seleccionDescarga.delete(id);
    } else {
      this.seleccionDescarga.add(id);
    }
  }

  seleccionarTodosLosFormularios() {
    if (this.seleccionDescarga.size === this.formulariosDisponibles.length) {
      this.seleccionDescarga.clear();
    } else {
      this.formulariosDisponibles.forEach(f => this.seleccionDescarga.add(f.id));
    }
  }

  async confirmarDescarga() {
    if (this.seleccionDescarga.size === 0) {
      this.toast.show('Selecciona al menos un formulario.', 'info');
      return;
    }

    this.mostrarSelectorDescarga = false;
    this.descargandoSeleccion = true;
    this.cdr.detectChanges();

    try {
      const ids = Array.from(this.seleccionDescarga);
      const { descargados, errores } = await this.sync.sincronizarFormularios(ids);
      this.descargandoSeleccion = false;
      this.seleccionDescarga.clear();

      await this.cargarContadores();
      const msgs: string[] = [];
      if (descargados > 0) msgs.push(`${descargados} formulario(s) descargados.`);
      if (errores > 0) msgs.push(`${errores} con errores.`);
      this.toast.show(msgs.length > 0 ? msgs.join(' ') : 'No se descargó ningún formulario.');
    } catch (err: any) {
      this.descargandoSeleccion = false;
      if (err?.status === 401) {
        this.toast.show('Sesión expirada. Por favor vuelve a iniciar sesión.', 'error');
        this.auth.logout();
        void this.router.navigate(['/login']);
      } else {
        this.toast.show('Error al descargar formularios.', 'error');
      }
    }

    this.cdr.detectChanges();
  }

  cancelarDescarga() {
    this.mostrarSelectorDescarga = false;
    this.seleccionDescarga.clear();
  }

  async enviarFormulariosAlServidor() {
    this.cantidadListos = await this.sync.cantidadPendientes();
    if (this.cantidadListos === 0) return;

    if (!this.isOnline) {
      this.toast.show('Estás offline! Los datos se enviarán cuando recuperes conexión.', 'info');
      return;
    }

    this.enviando = true;
    this.cdr.detectChanges();

    try {
      const { enviados, fallos, ocupadoSegundos } = await this.sync.enviarPendientes();
      this.enviando = false;
      await this.cargarContadores();

      const msgs: string[] = [];
      if (enviados > 0) msgs.push(`${enviados} formulario(s) subidos.`);
      if (fallos > 0) msgs.push(`${fallos} fallaron.`);
      if (ocupadoSegundos !== undefined) {
        msgs.push(`Servidor ocupado: el resto se reintentará solo en ${textoEspera(ocupadoSegundos)}. Tus encuestas siguen guardadas.`);
      }
      this.toast.show(msgs.join(' '), ocupadoSegundos !== undefined ? 'warning' : undefined);
    } catch (err: any) {
      this.enviando = false;
      if (err?.status === 401) {
        this.toast.show('Sesión expirada. Por favor vuelve a iniciar sesión.', 'error');
        this.auth.logout();
        void this.router.navigate(['/login']);
      } else {
        this.toast.show('Error al enviar formularios.', 'error');
      }
    }

    this.cdr.detectChanges();
  }

  async cerrarSesion() {
    const servidor = this.auth.obtenerUrlServidor();
    if (servidor && navigator.onLine && !this.auth.esModoDemo()) {
      try {
        await this.api.logout(servidor);
      } catch {
        this.toast.show('No se pudo revocar la sesión en el servidor. Revisa la conexión.', 'error');
      }
    }
    this.auth.logout();
    void this.router.navigate(['/login']);
  }
}
