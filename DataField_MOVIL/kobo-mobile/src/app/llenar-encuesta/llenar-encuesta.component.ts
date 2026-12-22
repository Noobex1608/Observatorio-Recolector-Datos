import { Component, OnInit, OnDestroy, inject, ChangeDetectorRef } from '@angular/core';
import { RouterLink, Router, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { DbService, FormDefinition, FormQuestion, ProjectZoneInfo } from '../db.service';
import { LocationService } from '../services/location.service';
import { ThemeService } from '../theme.service';
import { ToastService } from '../toast.service';
import { QuestionSignatureComponent } from '../questions/question-signature/question-signature.component';
import { QuestionGpsComponent } from '../questions/question-gps/question-gps.component';
import { QuestionMultimediaComponent } from '../questions/question-multimedia/question-multimedia.component';
import { QuestionDateTimeComponent } from '../questions/question-datetime/question-datetime.component';
import { QuestionNoteComponent } from '../questions/question-note/question-note.component';
import { QuestionRankingComponent } from '../questions/question-ranking/question-ranking.component';
import { QuestionRatingComponent } from '../questions/question-rating/question-rating.component';
import { QuestionBarcodeComponent } from '../questions/question-barcode/question-barcode.component';
import { QuestionLikertComponent } from '../questions/question-likert/question-likert.component';
import { evaluateArithmetic } from '../utils/arithmetic-expression';
import { pendientesPorZona, restantesZona } from '../utils/zone-progress';
import { TRACE_KEY, TraceEvent, TraceRecorder } from '../utils/trace-recorder';
import { textFormatError, textFormatInput, textFormatOf } from '../utils/text-format';
import { mediaBudgetError } from '../utils/media-limits';
import { StoragePersistenceService } from '../services/storage-persistence.service';
import { allowedOptions, choiceFilterOf, pruneCascadeAnswers, showIfMatches, showIfOf } from '../utils/choice-filter';
import { hoyLocal } from '../utils/fecha-local';
import { numerarPreguntas } from '../utils/question-numbers';
import { cleanLikertNotes, LIKERT_NOTES_KEY } from '../utils/likert-notes';

@Component({
  selector: 'app-llenar-encuesta',
  imports: [
    RouterLink,
    FormsModule,
    CommonModule,
    QuestionSignatureComponent,
    QuestionGpsComponent,
    QuestionMultimediaComponent,
    QuestionDateTimeComponent,
    QuestionNoteComponent,
    QuestionRankingComponent,
    QuestionRatingComponent,
    QuestionBarcodeComponent,
    QuestionLikertComponent
  ],
  templateUrl: './llenar-encuesta.component.html',
  styleUrls: ['./llenar-encuesta.component.css']
})
export class LlenarEncuestaComponent implements OnInit, OnDestroy {
  private db = inject(DbService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private cdr = inject(ChangeDetectorRef);
  private toast = inject(ToastService);
  private persistence = inject(StoragePersistenceService);
  theme = inject(ThemeService);

  formulario: FormDefinition | null = null;
  /** Número visible de cada pregunta (1.1, 1.2… por sección). */
  private numeros = new Map<string, string>();
  respuestas: Record<string, any> = {};
  cargando = true;
  errorCarga = '';
  draftId: number | null = null;
  /** Copia de sus respuestas al encuestado (si el proyecto la ofrece). El correo se borra al enviarse. */
  copiaPedida = false;
  copiaCorreo = '';
  copiaError = '';
  targetAlcanzado = false;
  flujoFinalizado = false;
  preguntaActualIndex = 0;
  /** Preguntas por las que se pasó (paso a paso), para que «Atrás» vuelva a la anterior real y no a una oculta o saltada. */
  private historialPreguntas: number[] = [];

  tiempoInicio: Date = new Date();
  tiempoInicioFormato = '';
  duracionSegundos = 0;
  duracionTexto = '00:00';
  timerInterval: any = null;
  likertRespondidos: Record<string, boolean> = {};
  guardando = false;
  private guardadoAlSalir = false;
  /** Recorrido GPS tomado mientras se llena la encuesta (viaja dentro de la respuesta). */
  private traza: TraceRecorder | null = null;
  puntosTrazado = 0;

  // Validación de Delimitación Zonal del Proyecto
  private locationService = inject(LocationService);
  mostrarValidacionZonal = false;
  estadoValidacion: 'inactivo' | 'verificando' | 'valido' | 'fuera_zona' | 'error' = 'inactivo';
  errorValidacionTexto = '';
  zonaValidada: ProjectZoneInfo | null = null;
  /** Encuestas que le faltan a la zona detectada (null = la zona no tiene meta). */
  restantesZonaActiva: number | null = null;
  distanciaAZonaMetros: number | null = null;
  distanciaFormateada = '';
  coordenadasActuales: { lat: number; lng: number; precision: number } | null = null;
  justificacionFueraZona = '';
  mostrarModalJustificacion = false;

  // Consentimiento Informado Previo
  mostrarConsentimiento = false;

  get requiereConsentimiento(): boolean {
    return true;
  }

  get textoConsentimiento(): string {
    return this.formulario?.consent_text?.trim() ||
      'Buenos días/tardes. Somos de la Universidad Laica Eloy Alfaro de Manabí (ULEAM). Estamos realizando una investigación académica y comunitaria. Su participación es completamente voluntaria y sus respuestas serán tratadas de manera anónima y confidencial. ¿Acepta participar en esta encuesta?';
  }

  ngOnInit(): void {
    void this.inicializar();
  }

  private async inicializar(): Promise<void> {
    try {
      const formId = this.route.snapshot.paramMap.get('id');
      if (!formId) {
        this.errorCarga = 'ID de formulario no válido.';
        this.cargando = false;
        return;
      }

      const form = await this.db.forms.get(formId);
      if (!form) {
        this.errorCarga = 'Formulario no encontrado. Descárgalo primero desde el inicio.';
        this.cargando = false;
        return;
      }
      form.step_by_step = true;
      this.formulario = form;
      this.numeros = numerarPreguntas(form.questions ?? []);

      const today = hoyLocal();
      if (form.start_date && today < form.start_date) {
        this.errorCarga = `Esta encuesta aún no está disponible. Su fecha de inicio es ${form.start_date}.`;
        this.cargando = false;
        this.cdr.detectChanges();
        return;
      }
      if (form.end_date && today > form.end_date) {
        this.errorCarga = `Esta encuesta ha finalizado y se encuentra archivada desde el ${form.end_date}. No se permiten más respuestas.`;
        this.cargando = false;
        this.cdr.detectChanges();
        return;
      }

      if (form.target_responses != null && form.target_responses > 0) {
        const serverCount = form.responses_count ?? 0;
        const pendingLocal = await this.db.responses
          .where({ formId: formId, estado: 'listo-para-enviar' })
          .count();
        if (serverCount + pendingLocal >= form.target_responses) {
          this.targetAlcanzado = true;
          this.cargando = false;
          this.cdr.detectChanges();
          return;
        }
      }

      // Solo cargar borrador si viene de "Continuar" (?continue=true)
      const continuar = this.route.snapshot.queryParamMap.get('continue');
      if (continuar === 'true') {
        const draft = await this.db.responses
          .where({ formId: formId, estado: 'borrador' })
          .first();
        if (draft && draft.answers) {
          this.respuestas = draft.answers;
          this.draftId = draft.id ?? null;
          this.copiaCorreo = draft.copiaCorreo ?? '';
          this.copiaPedida = !!draft.copiaCorreo;
          if (draft.answers['_project_geofence']) {
            const geo = draft.answers['_project_geofence'];
            this.zonaValidada = this.zonasProyecto.find(z => z.id === geo.zone_id) || null;
            this.estadoValidacion = geo.valido ? 'valido' : 'fuera_zona';
            this.mostrarValidacionZonal = false;
          }
        } else {
          this.inicializarRespuestas();
        }
      } else {
        this.inicializarRespuestas();
      }

      this.iniciarTrazado();

      if (this.tieneDelimitacionZonal && !this.respuestas['_project_geofence']) {
        this.mostrarValidacionZonal = true;
        void this.verificarUbicacionZonal();
      } else if (this.requiereConsentimiento && !this.respuestas['_consentimiento_aceptado']) {
        this.mostrarConsentimiento = true;
      }
    } catch {
      this.errorCarga = 'Error al cargar el formulario.';
    }

    const ahora = new Date();
    const horas = String(ahora.getHours()).padStart(2, '0');
    const minutos = String(ahora.getMinutes()).padStart(2, '0');
    const dia = String(ahora.getDate()).padStart(2, '0');
    const mes = String(ahora.getMonth() + 1).padStart(2, '0');
    const anio = ahora.getFullYear();
    this.tiempoInicioFormato = `${horas}:${minutos} - ${dia}/${mes}/${anio}`;

    this.cargando = false;
    this.cdr.detectChanges();

    this.timerInterval = setInterval(() => {
      this.duracionSegundos += 1;
      this.duracionTexto = this.formatTime(this.duracionSegundos);
    }, 1000);
  }

  get preguntaActual(): FormQuestion | null {
    if (!this.formulario?.step_by_step) {
      return null;
    }
    return this.formulario.questions[this.preguntaActualIndex] ?? null;
  }

  get pasoActualTexto(): string {
    if (!this.formulario?.step_by_step) {
      return '';
    }
    return `Pregunta ${this.preguntaActualIndex + 1} de ${this.formulario.questions.length}`;
  }

  get porcentajeProgreso(): number {
    if (!this.formulario?.questions?.length) return 0;
    if (this.flujoFinalizado) return 100;
    const total = this.formulario.questions.length;
    const actual = Math.min(this.preguntaActualIndex + 1, total);
    return Math.round((actual / total) * 100);
  }

  readonly textFormatOf = textFormatOf;
  readonly textFormatInput = textFormatInput;
  /** Preguntas en las que el encuestador ya salió del campo: solo ahí se muestra el error de formato. */
  camposTocados = new Set<string>();

  /** Error de formato (correo, cédula, teléfono) de una pregunta de texto; null si es válida o está vacía. */
  errorFormato(pregunta: FormQuestion | null | undefined): string | null {
    if (pregunta?.type !== 'TEXT') return null;
    return textFormatError(textFormatOf(pregunta.properties), this.respuestas[pregunta.id]);
  }

  get puedeAvanzar(): boolean {
    const pregunta = this.preguntaActual;
    if (!pregunta) {
      return true;
    }

    if (this.errorFormato(pregunta)) {
      return false;
    }

    const respuesta = this.respuestas[pregunta.id];
    if (!pregunta.required) {
      return true;
    }

    if (pregunta.type === 'NOTE' || pregunta.type === 'CALCULATE') {
      return true;
    }

    if (pregunta.type === 'MULTIPLE_CHOICE') {
      return Array.isArray(respuesta) && respuesta.length > 0;
    }

    if (pregunta.type === 'LIKERT') {
      return pregunta.likert_rows?.every((row: string) => respuesta && respuesta[row]) ?? false;
    }

    if (pregunta.type === 'SIGNATURE') {
      return !!respuesta && (typeof respuesta === 'string' || !!respuesta.dataUrl || !!respuesta.blobId);
    }

    if (pregunta.type === 'GPS') {
      return !!respuesta && typeof respuesta.latitude === 'number' && typeof respuesta.longitude === 'number';
    }

    if (pregunta.type === 'MULTIMEDIA') {
      return !!respuesta && (!!respuesta.blobId || !!respuesta.objectUrl);
    }

    if (pregunta.type === 'RANKING') {
      return Array.isArray(respuesta) && respuesta.length > 0;
    }

    if (pregunta.type === 'RATING') {
      return typeof respuesta === 'number' && respuesta > 0;
    }

    if (pregunta.type === 'BARCODE') {
      return typeof respuesta === 'string' && respuesta.trim() !== '';
    }

    return respuesta !== undefined && respuesta !== null && String(respuesta).trim() !== '';
  }

  get hasStepByStep(): boolean {
    return !!this.formulario?.step_by_step;
  }

  get siguienteTexto(): string {
    const pregunta = this.preguntaActual;
    if (!pregunta) {
      return 'Siguiente';
    }

    const selectedIndex = this.selectedOptionIndex(pregunta, this.respuestas[pregunta.id]);
    const decision = this.branchDecisionForQuestion(pregunta, selectedIndex);
    if (decision.action === 'END_FORM') {
      return 'Finalizar';
    }

    return this.preguntaActualIndex + 1 === this.formulario?.questions.length ? 'Finalizar' : 'Siguiente';
  }

  private isEndFormAction(question: FormQuestion, answer: any): boolean {
    const selectedIndex = this.selectedOptionIndex(question, answer);
    const decision = this.branchDecisionForQuestion(question, selectedIndex);
    return decision.action === 'END_FORM';
  }

  private nextQuestionIndex(currentIndex: number): number {
    if (!this.formulario) {
      return currentIndex + 1;
    }

    const questions = this.formulario.questions;
    const conditionalTargetIds = this.conditionalTargetIds(questions);
    let nextIndex = currentIndex + 1;

    while (nextIndex < questions.length) {
      const candidate = questions[nextIndex];
      // Se saltan los destinos de saltos y las subpreguntas que no corresponden a lo respondido.
      if (!candidate || (!conditionalTargetIds[candidate.id] && this.subpreguntaVisible(candidate))) {
        break;
      }
      nextIndex++;
    }

    return nextIndex;
  }

  private selectedOptionIndex(question: FormQuestion, answer: any): number | null {
    if (!Array.isArray(question.options)) {
      return null;
    }

    const options = question.options.filter((option: any) => option !== null && option !== undefined);
    const value = typeof answer === 'string' || typeof answer === 'number' ? String(answer).trim() : '';
    if (value === '') {
      return null;
    }

    return options.findIndex((option: any) => String(option) === value);
  }

  private branchDecisionForQuestion(question: FormQuestion, selectedIndex: number | null): { action: string; target: string | null } {
    if (selectedIndex === null || !Array.isArray(question.branch_rules)) {
      return { action: 'CONTINUE', target: null };
    }

    for (const rule of question.branch_rules) {
      if (!rule || typeof rule !== 'object') {
        continue;
      }
      const optionIndex = typeof rule.option_index === 'number' ? rule.option_index : null;
      if (optionIndex !== selectedIndex) {
        continue;
      }

      const action = typeof rule.action === 'string' && ['CONTINUE', 'GO_TO', 'END_FORM'].includes(rule.action) ? rule.action : 'CONTINUE';
      const target = typeof rule.next_question_id === 'string' && rule.next_question_id !== '' ? rule.next_question_id : null;
      return { action, target: action === 'GO_TO' ? target : null };
    }

    return { action: 'CONTINUE', target: null };
  }

  private conditionalTargetIds(questions: FormQuestion[]): Record<string, boolean> {
    const targets: Record<string, boolean> = {};
    for (const question of questions) {
      if (question.type !== 'SINGLE_CHOICE' || !Array.isArray(question.branch_rules)) {
        continue;
      }
      let salidas = 0;
      const destinos: string[] = [];
      for (const rule of question.branch_rules) {
        if (!rule || typeof rule !== 'object') {
          continue;
        }
        const action = typeof rule.action === 'string' ? rule.action : (rule.next_question_id ? 'GO_TO' : 'CONTINUE');
        const target = typeof rule.next_question_id === 'string' && rule.next_question_id !== '' ? rule.next_question_id : null;
        if (action === 'GO_TO' && target) {
          destinos.push(target);
          salidas++;
        } else if (action === 'END_FORM') {
          salidas++;
        }
      }
      // Solo es un camino exclusivo si ninguna opción sigue con la pregunta siguiente; si alguna
      // continúa, el destino es un punto común al que también se llega en orden (igual en FormFlowEngine).
      if (salidas >= (Array.isArray(question.options) ? question.options.length : 0)) {
        destinos.forEach(id => { targets[id] = true; });
      }
    }
    return targets;
  }

  avanzarPregunta() {
    const pregunta = this.preguntaActual;
    if (!pregunta) {
      return;
    }

    if (!this.puedeAvanzar) {
      this.camposTocados.add(pregunta.id);
      this.toast.show(this.errorFormato(pregunta) ?? 'Debes responder la pregunta antes de avanzar.', 'error');
      return;
    }

    const selectedIndex = this.selectedOptionIndex(pregunta, this.respuestas[pregunta.id]);
    const branchDecision = this.branchDecisionForQuestion(pregunta, selectedIndex);
    if (branchDecision.action === 'END_FORM') {
      this.flujoFinalizado = true;
      return;
    }

    const questionIndexes = Object.fromEntries(this.formulario!.questions.map((q, index) => [q.id, index]));

    let nextIndex = this.nextQuestionIndex(this.preguntaActualIndex);
    if (branchDecision.action === 'GO_TO' && branchDecision.target && questionIndexes[branchDecision.target] !== undefined) {
      const targetIndex = questionIndexes[branchDecision.target];
      if (targetIndex > this.preguntaActualIndex) {
        const target = this.formulario!.questions[targetIndex];
        nextIndex = this.subpreguntaVisible(target) ? targetIndex : this.nextQuestionIndex(targetIndex);
      }
    }

    if (nextIndex >= this.formulario!.questions.length) {
      this.flujoFinalizado = true;
      return;
    }

    this.historialPreguntas.push(this.preguntaActualIndex);
    this.preguntaActualIndex = nextIndex;
  }

  /**
   * Vuelve a la pregunta desde la que se llegó. Sin historial (p. ej. al continuar un borrador)
   * retrocede a la anterior que esté visible, saltando subpreguntas que no corresponden.
   */
  retrocederPregunta() {
    if (!this.formulario?.step_by_step) {
      return;
    }
    // Al volver desde el final, la última pregunta respondida es la actual.
    if (this.flujoFinalizado) {
      this.flujoFinalizado = false;
      return;
    }
    if (this.preguntaActualIndex <= 0) {
      return;
    }
    const preguntas = this.formulario.questions;
    let anterior = this.historialPreguntas.pop();
    // Lo respondido pudo cambiar después de pasar por esa pregunta: se descartan las que ya no se muestran.
    while (anterior !== undefined && !this.subpreguntaVisible(preguntas[anterior])) {
      anterior = this.historialPreguntas.pop();
    }
    if (anterior === undefined) {
      anterior = this.preguntaActualIndex - 1;
      while (anterior > 0 && !this.subpreguntaVisible(preguntas[anterior])) {
        anterior--;
      }
    }
    this.preguntaActualIndex = Math.max(0, anterior);
  }

  private inicializarRespuestas() {
    if (!this.formulario) return;
    for (const q of this.formulario.questions) {
      if (q.type === 'MULTIPLE_CHOICE') {
        this.respuestas[q.id] = [];
      } else if (q.type === 'LIKERT') {
        this.respuestas[q.id] = {};
        if (q.likert_rows) {
          for (const row of q.likert_rows) {
            this.respuestas[q.id][row] = '';
          }
        }
      } else {
        this.respuestas[q.id] = '';
      }
    }
    this.preguntaActualIndex = 0;
    this.historialPreguntas = [];
    this.flujoFinalizado = false;
  }

  ngOnDestroy() {
    if (this.timerInterval) {
      clearInterval(this.timerInterval);
    }
    this.autoGuardarBorrador();
  }

  /** Un punto GPS al iniciar la encuesta o al retomar su borrador. */
  private iniciarTrazado(): void {
    const previo = this.respuestas[TRACE_KEY];
    delete this.respuestas[TRACE_KEY];
    this.traza = new TraceRecorder(previo);
    this.puntosTrazado = this.traza.points;
    void this.registrarPunto(previo ? 'reanudar' : 'inicio');
  }

  private async registrarPunto(evento: TraceEvent, timeoutMs?: number): Promise<void> {
    if (!this.traza) return;
    await this.traza.capture(evento, timeoutMs);
    this.puntosTrazado = this.traza.points;
    this.cdr.markForCheck();
  }

  private autoGuardarBorrador() {
    if (!this.formulario || this.guardando || this.guardadoAlSalir) return;
    const tieneRespuestas = Object.values(this.respuestas).some(v => {
      if (Array.isArray(v)) return v.length > 0;
      if (typeof v === 'object' && v !== null) return Object.values(v).some(sub => !!sub);
      return !!v && v !== '';
    });
    if (!tieneRespuestas) return;

    void this.guardarConEstado('borrador').catch(() => {
      this.toast.show('No se pudo guardar automáticamente el borrador.', 'error');
    });
  }

  onCheckboxChange(qId: string, option: string, event: any) {
    const checked = event.target.checked;
    if (!Array.isArray(this.respuestas[qId])) {
      this.respuestas[qId] = [];
    }
    if (checked) {
      this.respuestas[qId].push(option);
    } else {
      this.respuestas[qId] = this.respuestas[qId].filter((o: string) => o !== option);
    }
    this.podarCascadas();
  }

  /** Opciones visibles: si dependen de una pregunta anterior (provincia → cantón), solo las que le corresponden. */
  opcionesDe(pregunta: FormQuestion): string[] {
    const opciones = pregunta.options ?? [];
    const filtro = pregunta.type === 'SINGLE_CHOICE' || pregunta.type === 'MULTIPLE_CHOICE' ? choiceFilterOf(pregunta.properties) : null;
    return filtro ? allowedOptions(opciones, filtro, this.respuestas[filtro.question_id]) : opciones;
  }

  /** Aviso cuando la pregunta de la que dependen las opciones todavía no habilita ninguna. */
  avisoCascada(pregunta: FormQuestion): string {
    const filtro = choiceFilterOf(pregunta.properties);
    if (!filtro || this.opcionesDe(pregunta).length > 0) return '';
    const origen = this.formulario?.questions.find(q => q.id === filtro.question_id);
    const respuesta = this.respuestas[filtro.question_id];
    const respondida = respuesta !== undefined && respuesta !== null && respuesta !== '' && !(Array.isArray(respuesta) && respuesta.length === 0);
    return respondida
      ? `No hay opciones para lo elegido en «${origen?.label ?? 'la pregunta anterior'}».`
      : `Primero responde «${origen?.label ?? 'la pregunta anterior'}» para ver las opciones.`;
  }

  /**
   * Quita las respuestas que dejaron de corresponder al cambiar una pregunta de la que dependen
   * (si cambia la provincia, se borra el cantón elegido). Se modifica el mismo objeto de respuestas.
   */
  podarCascadas(): void {
    const preguntas = this.formulario?.questions ?? [];
    const podadas = pruneCascadeAnswers(preguntas, this.respuestas);
    if (podadas === this.respuestas) return;
    for (const id of Object.keys(this.respuestas)) {
      if (!(id in podadas)) delete this.respuestas[id];
      else if (podadas[id] !== this.respuestas[id]) this.respuestas[id] = podadas[id];
    }
  }

  onSingleChoiceChange(qId: string, option: string) {
    // Se asigna aquí (no se espera a ngModel) para podar con el valor nuevo.
    this.respuestas[qId] = option;
    this.podarCascadas();
    const pregunta = this.formulario?.questions.find(q => q.id === qId);
    if (!pregunta) {
      return;
    }

    const selectedIndex = this.selectedOptionIndex(pregunta, option);
    const decision = this.branchDecisionForQuestion(pregunta, selectedIndex);
    if (decision.action === 'END_FORM') {
      this.flujoFinalizado = true;
    }
  }

  trackByQuestionId(_index: number, q: FormQuestion) {
    return q.id;
  }

  trackByRow(_index: number, row: string) {
    return row;
  }

  onSignatureChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onGpsChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
    // El punto se guarda en el borrador local (IndexedDB) al momento: no se pierde si la app se cierra sin red.
    if (payload) this.autoGuardarBorrador();
  }

  onMultimediaChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onDateTimeChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onRankingChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onRatingChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onBarcodeChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  onLikertChange(qId: string, payload: any) {
    this.respuestas[qId] = payload;
    this.evaluarCalculosBackground();
  }

  /** Texto de la columna de observaciones de una matriz Likert (va aparte de la escala). */
  notasLikert(qId: string): Record<string, string> | null {
    return (this.respuestas[LIKERT_NOTES_KEY] as Record<string, Record<string, string>> | undefined)?.[qId] ?? null;
  }

  onLikertNotesChange(qId: string, notas: Record<string, string>) {
    const actuales = (this.respuestas[LIKERT_NOTES_KEY] as Record<string, Record<string, string>> | undefined) ?? {};
    this.respuestas[LIKERT_NOTES_KEY] = { ...actuales, [qId]: notas };
  }

  evaluarCalculosBackground(): void {
    if (!this.formulario) return;
    for (const q of this.formulario.questions) {
      if (q.type === 'CALCULATE' && q.calculation_expression) {
        try {
          let expr = q.calculation_expression;
          expr = expr.replace(/\$\{([^}]+)\}/g, (_, qId) => {
            const val = this.respuestas[qId];
            if (val === undefined || val === null || val === '') return '0';
            if (typeof val === 'number') return Number.isNaN(val) ? '0' : String(val);
            if (typeof val === 'boolean') return val ? '1' : '0';
            if (typeof val === 'string') {
              const parsed = Number(val.trim());
              return Number.isNaN(parsed) ? '0' : String(parsed);
            }
            return '0';
          });

          const calculatedValue = evaluateArithmetic(expr);
          this.respuestas[q.id] = calculatedValue !== null
            ? Number(calculatedValue.toFixed(4)) : 0;
        } catch {
          this.respuestas[q.id] = 0;
        }
      }
    }
  }

  formValido(): boolean {
    if (!this.formulario) return false;
    this.evaluarCalculosBackground();
    for (const q of this.preguntasActivasParaEnvio()) {
      if (q.type === 'NOTE' || q.type === 'CALCULATE') continue;
      if (this.errorFormato(q)) return false;
      if (!q.required) continue;
      const val = this.respuestas[q.id];
      if (q.type === 'MULTIPLE_CHOICE' || q.type === 'RANKING') {
        if (!Array.isArray(val) || val.length === 0) return false;
      } else if (q.type === 'LIKERT') {
        if (q.likert_rows) {
          for (const row of q.likert_rows) {
            if (!val || !val[row]) return false;
          }
        }
      } else if (q.type === 'SIGNATURE') {
        if (!val || (!val.dataUrl && !val.blobId && typeof val !== 'string')) return false;
      } else if (q.type === 'GPS') {
        if (!val || typeof val.latitude !== 'number' || typeof val.longitude !== 'number') return false;
      } else if (q.type === 'MULTIMEDIA') {
        if (!val || (!val.blobId && !val.objectUrl)) return false;
      } else if (q.type === 'RATING') {
        if (typeof val !== 'number' || val <= 0) return false;
      } else if (q.type === 'BARCODE') {
        if (val === null || val === undefined || val === '' || (typeof val === 'string' && val.trim() === '')) return false;
      } else {
        if (!val || (typeof val === 'string' && val.trim() === '')) return false;
      }
    }
    return true;
  }

  /**
   * Una subpregunta se muestra si su padre está visible y tiene respuesta; con «mostrar solo si se
   * elige…», además, si entre lo elegido en el padre está alguna de esas opciones (ej. «Otro»).
   */
  numeroDe(pregunta: FormQuestion): string {
    return this.numeros.get(pregunta.id) ?? String(pregunta.order + 1);
  }

  subpreguntaVisible(pregunta: FormQuestion, profundidad = 0): boolean {
    const parentId = pregunta.parent_question_id;
    if (!parentId || profundidad > 20 || !this.formulario) return true;
    const padre = this.formulario.questions.find(q => q.id === parentId);
    if (!padre) return true;
    const respuesta = this.respuestas[parentId];
    if (!this.subpreguntaVisible(padre, profundidad + 1)
      || respuesta === null || respuesta === undefined || respuesta === '' || (Array.isArray(respuesta) && respuesta.length === 0)) {
      return false;
    }
    const opciones = showIfOf(pregunta.properties);
    return !opciones || showIfMatches(opciones, respuesta);
  }

  private preguntasActivasParaEnvio(): FormQuestion[] {
    if (!this.formulario) return [];
    const questions = this.formulario.questions;
    const active: FormQuestion[] = [];
    const positions = Object.fromEntries(questions.map((question, index) => [question.id, index]));
    const conditionalTargets = this.conditionalTargetIds(questions);
    for (let index = 0; index < questions.length;) {
      const question = questions[index];
      if (question.parent_question_id) {
        const parentActive = active.some(item => item.id === question.parent_question_id);
        const parentAnswer = this.respuestas[question.parent_question_id];
        if (!parentActive || parentAnswer === null || parentAnswer === undefined || parentAnswer === '' ||
          (Array.isArray(parentAnswer) && parentAnswer.length === 0)) {
          index++;
          continue;
        }
        const opciones = showIfOf(question.properties);
        if (opciones && !showIfMatches(opciones, parentAnswer)) {
          index++;
          continue;
        }
      }
      active.push(question);
      if (!this.formulario.step_by_step) {
        index++;
        continue;
      }
      const selected = this.selectedOptionIndex(question, this.respuestas[question.id]);
      const decision = this.branchDecisionForQuestion(question, selected);
      if (decision.action === 'END_FORM') break;
      if (decision.action === 'GO_TO' && decision.target && positions[decision.target] > index) {
        index = positions[decision.target];
      } else {
        index++;
        while (index < questions.length && conditionalTargets[questions[index].id]) index++;
      }
    }
    return active;
  }

  /**
   * Las observaciones solo viajan para matrices con esa columna que tienen respuesta (una pregunta
   * oculta pierde su respuesta y también su texto); lo vacío no se guarda.
   */
  private conNotasLimpias(answers: Record<string, any>): Record<string, any> {
    const preguntas = (this.formulario?.questions ?? []).filter(q =>
      q.type === 'LIKERT' && q.properties?.likert_observations === true && answers[q.id] != null);
    const notas = cleanLikertNotes(answers[LIKERT_NOTES_KEY], preguntas);
    const resultado = { ...answers };
    if (notas) resultado[LIKERT_NOTES_KEY] = notas;
    else delete resultado[LIKERT_NOTES_KEY];
    return resultado;
  }

  private async guardarConEstado(estado: 'borrador' | 'listo-para-enviar') {
    if (!this.formulario) return;
    this.guardando = true;

    const form = {
      formId: this.formulario.id,
      link_uuid: this.formulario.link_uuid,
      formTitle: this.formulario.title,
      answers: this.conNotasLimpias({
        ...this.respuestas,
        ...(this.traza ? { [TRACE_KEY]: this.traza.snapshot(estado === 'listo-para-enviar') } : {}),
      }),
      estado,
      createdAt: this.tiempoInicioFormato,
      duration: this.duracionTexto,
      // Sin pedirla queda vacía (así se borra si se desmarcó después de un borrador).
      copiaCorreo: this.ofreceCopia && this.copiaPedida ? this.copiaCorreo.trim().toLowerCase() || undefined : undefined,
    };

    try {
      const responseId = await this.db.transaction('rw', this.db.responses, this.db.mediaBlobs, async () => {
        const id = this.draftId ?? await this.db.responses.add(form as any);
        if (this.draftId) {
          await this.db.responses.update(id, form);
        }

        const blobIds = new Set(Object.values(form.answers)
          .filter((answer): answer is { blobId: string } => !!answer && typeof answer === 'object'
            && typeof (answer as { blobId?: unknown }).blobId === 'string')
          .map(answer => answer.blobId));
        const linked = await this.db.mediaBlobs.where('responseId').equals(id).toArray();
        for (const blob of linked) {
          if (!blobIds.has(blob.blobId)) {
            await this.db.mediaBlobs.delete(blob.id!);
          }
        }
        for (const blobId of blobIds) {
          const blob = await this.db.mediaBlobs.where('blobId').equals(blobId).first();
          if (!blob) {
            throw new Error('Falta un archivo de la encuesta. Captúralo de nuevo antes de guardar.');
          }
          await this.db.mediaBlobs.update(blob.id!, { responseId: id });
        }
        return id;
      });
      this.draftId = responseId;
    } finally {
      this.guardando = false;
    }
  }

  async guardarBorrador() {
    try {
      await this.guardarConEstado('borrador');
      this.guardadoAlSalir = true;
      this.toast.show('Borrador guardado.');
      void this.router.navigate(['/']);
    } catch (error) {
      this.toast.show(error instanceof Error ? error.message : 'No se pudo guardar el borrador. Comprueba el espacio disponible.', 'error');
    }
  }

  get ofreceCopia(): boolean {
    return this.formulario?.respondent_copy === true;
  }

  cambiarCopiaPedida(pedida: boolean) {
    this.copiaPedida = pedida;
    this.copiaError = '';
  }

  /** Revisa el correo de la copia antes de terminar; true si se puede seguir. */
  private copiaValida(): boolean {
    if (!this.ofreceCopia || !this.copiaPedida) return true;
    const correo = this.copiaCorreo.trim().toLowerCase();
    this.copiaError = !correo ? 'Escriba el correo al que enviaremos la copia.'
      : correo.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(correo) ? 'Revise el correo: no parece válido.' : '';
    return !this.copiaError;
  }

  async guardarFormulario() {
    if (!this.copiaValida()) {
      this.toast.show(this.copiaError, 'error');
      return;
    }
    try {
      this.guardando = true;
      // Punto de fin: se espera poco para no frenar al encuestador; sin señal se guarda igual.
      await this.registrarPunto('fin', 8000);
      // El servidor rechaza más de 35 MB (o 10 archivos) por encuesta: se avisa aquí, no al enviar.
      const budgetError = await this.errorPresupuestoArchivos();
      if (budgetError) {
        this.guardando = false;
        this.toast.show(budgetError, 'error');
        return;
      }
      await this.guardarConEstado('listo-para-enviar');
      void this.persistence.request();
      this.guardadoAlSalir = true;
      this.toast.show('Formulario guardado.');
      void this.router.navigate(['/']);
    } catch (error) {
      this.toast.show(error instanceof Error ? error.message : 'No se pudo guardar la encuesta. Comprueba el espacio disponible.', 'error');
    }
  }

  /** Tamaño de las fotos, audios y videos de esta encuesta contra el límite del servidor. */
  private async errorPresupuestoArchivos(): Promise<string | null> {
    const blobIds = Object.values(this.respuestas)
      .filter((answer): answer is { blobId: string } => !!answer && typeof answer === 'object'
        && typeof (answer as { blobId?: unknown }).blobId === 'string')
      .map(answer => answer.blobId);
    if (blobIds.length === 0) return null;
    const records = await this.db.mediaBlobs.where('blobId').anyOf(blobIds).toArray();
    return mediaBudgetError(records.map(record => record.blob?.size ?? 0));
  }

  private formatTime(segundos: number): string {
    const mins = Math.floor(segundos / 60);
    const secs = segundos % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  get tieneDelimitacionZonal(): boolean {
    return !!(this.formulario?.project_zones && this.formulario.project_zones.length > 0);
  }

  get zonasProyecto(): ProjectZoneInfo[] {
    return this.formulario?.project_zones || [];
  }

  get nombreZonaActiva(): string {
    if (this.zonaValidada) {
      return this.zonaValidada.name;
    }
    if (this.zonasProyecto.length > 0) {
      return this.zonasProyecto[0].name;
    }
    return 'Zona del Proyecto';
  }

  get googleMapsUrlZona(): string {
    const targetLat = this.zonaValidada?.target_lat ?? this.zonasProyecto[0]?.target_lat;
    const targetLng = this.zonaValidada?.target_lng ?? this.zonasProyecto[0]?.target_lng;
    const user = this.coordenadasActuales;
    if (user && targetLat !== null && targetLat !== undefined && targetLng !== null && targetLng !== undefined) {
      return `https://www.google.com/maps/dir/${user.lat},${user.lng}/${targetLat},${targetLng}`;
    }
    if (targetLat !== null && targetLat !== undefined && targetLng !== null && targetLng !== undefined) {
      return `https://www.google.com/maps?q=${targetLat},${targetLng}`;
    }
    return '';
  }

  async verificarUbicacionZonal(): Promise<void> {
    if (!this.tieneDelimitacionZonal) {
      this.mostrarValidacionZonal = false;
      this.estadoValidacion = 'inactivo';
      return;
    }

    this.estadoValidacion = 'verificando';
    this.errorValidacionTexto = '';
    this.cdr.detectChanges();

    try {
      const position = await this.locationService.getCurrentPosition({
        enableHighAccuracy: true,
        timeout: 12000
      });

      const userLat = position.latitude;
      const userLng = position.longitude;
      const accuracy = position.accuracy;
      this.coordenadasActuales = { lat: userLat, lng: userLng, precision: accuracy };

      let matchedZone: ProjectZoneInfo | null = null;
      let minDistance = Infinity;
      let closestZone: ProjectZoneInfo | null = null;

      for (const zone of this.zonasProyecto) {
        let inside = false;
        let dist = Infinity;

        // Evaluación por polígono cartográfico INEC
        if (zone.geofence_type === 'manzana_polygon' || zone.geofence_type === 'custom_polygon') {
          if (zone.geometry_json) {
            inside = this.puntoEnGeometria(userLat, userLng, zone.geometry_json);
          }
        }

        // Evaluación por distancia circular
        if (zone.target_lat !== null && zone.target_lat !== undefined &&
            zone.target_lng !== null && zone.target_lng !== undefined) {
          dist = this.calcularDistanciaMetros(userLat, userLng, zone.target_lat, zone.target_lng);
          if (dist < minDistance) {
            minDistance = dist;
            closestZone = zone;
          }

          const allowedRadius = zone.radius_meters || 500;
          if (!inside && dist <= allowedRadius) {
            inside = true;
          }
        }

        if (inside) {
          matchedZone = zone;
          minDistance = dist !== Infinity ? dist : 0;
          break;
        }
      }

      if (matchedZone) {
        this.estadoValidacion = 'valido';
        this.zonaValidada = matchedZone;
        this.distanciaAZonaMetros = minDistance;
        this.distanciaFormateada = this.formatearDistancia(minDistance);

        this.respuestas['_project_geofence'] = {
          valido: true,
          fuera_de_zona: false,
          zone_id: matchedZone.id,
          zone_name: matchedZone.name,
          tipo: matchedZone.geofence_type,
          latitud: userLat,
          longitud: userLng,
          precision: accuracy,
          distancia_metros: minDistance,
          timestamp: new Date().toISOString()
        };
      } else {
        this.estadoValidacion = 'fuera_zona';
        this.zonaValidada = closestZone || this.zonasProyecto[0];
        this.distanciaAZonaMetros = minDistance !== Infinity ? minDistance : null;
        this.distanciaFormateada = this.distanciaAZonaMetros !== null ? this.formatearDistancia(this.distanciaAZonaMetros) : 'Desconocida';
      }
      await this.calcularAvanceZona(this.zonaValidada);
    } catch (err: any) {
      this.estadoValidacion = 'error';
      this.errorValidacionTexto = err?.message || 'No se pudo obtener la ubicación GPS del dispositivo.';
    }

    this.cdr.detectChanges();
  }

  calcularDistanciaMetros(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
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

  formatearDistancia(metros: number): string {
    if (metros < 1000) {
      return `${metros} metros`;
    }
    return `${(metros / 1000).toFixed(2)} km`;
  }

  puntoEnGeometria(lat: number, lng: number, geometry: any): boolean {
    if (!geometry || !geometry.coordinates) return false;

    try {
      const type = geometry.type;
      const coords = geometry.coordinates;

      if (type === 'Polygon') {
        return this.puntoEnPoligono([lng, lat], coords[0]);
      } else if (type === 'MultiPolygon') {
        for (const poly of coords) {
          if (this.puntoEnPoligono([lng, lat], poly[0])) {
            return true;
          }
        }
      }
    } catch {
      return false;
    }

    return false;
  }

  puntoEnPoligono(point: [number, number], vs: [number, number][]): boolean {
    if (!Array.isArray(vs) || vs.length < 3) return false;
    const x = point[0], y = point[1];
    let inside = false;
    for (let i = 0, j = vs.length - 1; i < vs.length; j = i++) {
      const xi = vs[i][0], yi = vs[i][1];
      const xj = vs[j][0], yj = vs[j][1];
      const intersect = ((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  get zonaActivaCompleta(): boolean {
    return this.restantesZonaActiva === 0;
  }

  /** Meta − recibidas − pendientes en este teléfono para la zona (las respuestas fuera de zona también cuentan). */
  private async calcularAvanceZona(zone: ProjectZoneInfo | null): Promise<void> {
    this.restantesZonaActiva = null;
    if (!zone || !this.formulario) return;
    const pendientes = await this.db.responses
      .where({ formId: this.formulario.id, estado: 'listo-para-enviar' })
      .toArray();
    this.restantesZonaActiva = restantesZona(zone, pendientesPorZona(pendientes)[zone.id] ?? 0);
  }

  comenzarEncuestaValidada(): void {
    if (this.zonaActivaCompleta) return;
    this.mostrarValidacionZonal = false;
    if (this.requiereConsentimiento && !this.respuestas['_consentimiento_aceptado']) {
      this.mostrarConsentimiento = true;
    }
    this.cdr.detectChanges();
  }

  continuarFueraDeZona(): void {
    if (this.zonaActivaCompleta) return;
    const user = this.coordenadasActuales;
    const zone = this.zonaValidada;
    this.respuestas['_project_geofence'] = {
      valido: false,
      fuera_de_zona: true,
      zone_id: zone?.id,
      zone_name: zone?.name,
      tipo: zone?.geofence_type,
      latitud: user?.lat ?? null,
      longitud: user?.lng ?? null,
      precision: user?.precision ?? null,
      distancia_metros: this.distanciaAZonaMetros,
      justificacion: this.justificacionFueraZona.trim() || 'Levantamiento fuera de zona confirmado por encuestador',
      timestamp: new Date().toISOString()
    };

    this.mostrarValidacionZonal = false;
    if (this.requiereConsentimiento && !this.respuestas['_consentimiento_aceptado']) {
      this.mostrarConsentimiento = true;
    }
    this.toast.show('Encuesta iniciada fuera de la delimitación oficial.');
    this.cdr.detectChanges();
  }

  aceptarConsentimiento(): void {
    this.respuestas['_consentimiento_aceptado'] = true;
    this.respuestas['_consentimiento_fecha'] = new Date().toISOString();
    this.mostrarConsentimiento = false;
    this.toast.show('Consentimiento informado aceptado.');
    // Deja constancia del consentimiento en un borrador, pero sin salir de la encuesta:
    // guardarBorrador() vuelve al inicio y cerraba la encuesta recién aceptada.
    void this.guardarConEstado('borrador').catch(() => {
      // Sin espacio: la encuesta sigue abierta y el borrador se intenta de nuevo al guardar o terminar.
    });
    this.cdr.detectChanges();
  }

  async rechazarConsentimiento(): Promise<void> {
    if (this.draftId) {
      try {
        const id = this.draftId;
        await this.db.transaction('rw', this.db.responses, this.db.mediaBlobs, async () => {
          await this.db.responses.delete(id);
          await this.db.mediaBlobs.where('responseId').equals(id).delete();
        });
      } catch {}
    }
    this.guardadoAlSalir = true;
    this.toast.show('La persona no aceptó participar. Encuesta cerrada.');
    void this.router.navigate(['/lista']);
  }
}
