import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { vi } from 'vitest';
import { FormService } from '@core/services/form.service';
import { FormCollectComponent } from './form-collect.component';
import { provideSpanishTranslations } from '../../../testing/spanish-translations';

// Traducciones reales en español: las pruebas comprueban el texto que ve el usuario.
beforeEach(() => TestBed.configureTestingModule({ providers: provideSpanishTranslations() }));

const form = {
  id: 'f1', title: 'Encuesta pública', step_by_step: true,
  questions: [
    { id: 'q1', type: 'TEXT', label: 'Nombre', order: 0, required: true },
    { id: 'q2', type: 'TEXT', label: 'Comentario', order: 1, required: false },
  ],
};

function open(formService: Record<string, unknown>, route: { params?: Record<string, string>; query?: Record<string, string>; data?: Record<string, unknown> } = {}) {
  TestBed.resetTestingModule();
  TestBed.overrideComponent(FormCollectComponent, { set: { template: '', imports: [] } });
  TestBed.configureTestingModule({
    providers: [
      ...provideSpanishTranslations(),
      { provide: ActivatedRoute, useValue: { snapshot: {
        paramMap: convertToParamMap(route.params ?? { uuid: 'abc' }),
        queryParamMap: convertToParamMap(route.query ?? {}),
        data: route.data ?? {},
      } } },
      { provide: FormService, useValue: formService },
    ],
  });
  const fixture = TestBed.createComponent(FormCollectComponent);
  fixture.detectChanges();
  TestBed.tick();
  return { fixture, component: fixture.componentInstance };
}

describe('Encuesta pública: el avance sobrevive a una recarga', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('restaura respuestas, consentimiento y paso; descarta claves ajenas al formulario', () => {
    const first = open({ fetchPublicForm: () => of(form) });
    first.component.acceptConsent();
    first.component.setAnswer('q1', 'Ana');
    first.component.onSubmit(); // avanza al paso 2
    TestBed.tick();

    const saved = JSON.parse(sessionStorage.getItem('uleam:collect:abc')!);
    saved.answers['pregunta-borrada'] = 'x';
    sessionStorage.setItem('uleam:collect:abc', JSON.stringify(saved));

    const reloaded = open({ fetchPublicForm: () => of(form) });
    expect(reloaded.component.answers()['q1']).toBe('Ana');
    expect(reloaded.component.answers()['pregunta-borrada']).toBeUndefined();
    expect(reloaded.component.consentAccepted()).toBe(true);
    expect(reloaded.component.currentStepIndex()).toBe(1);
  });

  it('tras enviar, recargar muestra la confirmación y reutiliza el mismo identificador de envío', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const first = open({ fetchPublicForm: () => of(form), submitResponse });
    first.component.acceptConsent();
    first.component.setAnswer('q1', 'Ana');
    first.component.onSubmit();
    first.component.onSubmit();
    TestBed.tick();
    expect(first.component.submitted()).toBe(true);
    const submissionId = (submitResponse.mock.calls[0] as unknown[])[2];

    const reloaded = open({ fetchPublicForm: () => of(form), submitResponse });
    expect(reloaded.component.submitted()).toBe(true);
    expect(JSON.parse(sessionStorage.getItem('uleam:collect:abc')!).clientSubmissionId).toBe(submissionId);

    reloaded.component.resetForm();
    TestBed.tick();
    expect(reloaded.component.submitted()).toBe(false);
    expect(JSON.parse(sessionStorage.getItem('uleam:collect:abc')!).clientSubmissionId).not.toBe(submissionId);
  });

  it('un error al enviar se muestra sin borrar el formulario', () => {
    const { component } = open({
      fetchPublicForm: () => of(form),
      submitResponse: () => throwError(() => ({ error: { message: 'Formulario cerrado' } })),
    });
    component.acceptConsent();
    component.setAnswer('q1', 'Ana');
    component.onSubmit();
    component.onSubmit();

    expect(component.submitError()).toBe('Formulario cerrado');
    expect(component.error()).toBe('');
    expect(component.form()).not.toBeNull();
    expect(component.answers()['q1']).toBe('Ana');
  });
});

describe('Encuesta pública: formatos de correo, cédula y teléfono', () => {
  const formatted = {
    id: 'f2', title: 'Datos', step_by_step: false,
    questions: [
      { id: 'ced', type: 'TEXT', label: 'Cédula', order: 0, required: false, properties: { text_format: 'cedula_ec' } },
      { id: 'tel', type: 'TEXT', label: 'Teléfono', order: 1, required: true, properties: { text_format: 'telefono_ec' } },
    ],
  };
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('bloquea el envío con valores inválidos, aunque la pregunta sea opcional', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(formatted), submitResponse });
    component.acceptConsent();
    component.setAnswer('ced', '1710034066');
    component.setAnswer('tel', '0991234567');
    component.onSubmit();

    expect(submitResponse).not.toHaveBeenCalled();
    expect(component.questionError('ced')).toBe('La cédula no es válida: revise el último dígito.');
  });

  it('avisa al salir del campo y envía los valores normalizados', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(formatted), submitResponse });
    component.acceptConsent();
    component.setAnswer('tel', '12');
    component.checkTextFormat(formatted.questions[1] as never);
    expect(component.questionError('tel')).toContain('celular');

    component.setAnswer('ced', '171003406-5');
    component.setAnswer('tel', '+593 99 123 4567');
    component.checkTextFormat(formatted.questions[1] as never);
    expect(component.questionError('tel')).toBe('');
    component.onSubmit();

    const answers = (submitResponse.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(answers).toEqual(expect.objectContaining({ ced: '1710034065', tel: '0991234567' }));
  });
});

const cascade = {
  id: 'f2', title: 'Hogares por cantón', step_by_step: false,
  questions: [
    { id: 'prov', type: 'SINGLE_CHOICE', label: 'Provincia', order: 0, required: true, options: ['Manabí', 'Guayas'] },
    {
      id: 'canton', type: 'SINGLE_CHOICE', label: 'Cantón', order: 1, required: true,
      options: ['Portoviejo', 'Manta', 'Guayaquil'],
      properties: { choice_filter: { question_id: 'prov', parents: [['Manabí'], ['Manabí'], ['Guayas']] } },
    },
  ],
};

describe('Opciones en cascada y modo de prueba', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('filtra los cantones por provincia y quita el que deja de corresponder', () => {
    const { component } = open({ fetchPublicForm: () => of(cascade) });
    const canton = cascade.questions[1] as never;

    expect(component.getChoiceOptions(canton)).toEqual([]);
    expect(component.cascadeHint(canton)).toBe('Primero responde «Provincia» para ver las opciones.');

    component.setAnswer('prov', 'Manabí');
    expect(component.getChoiceOptions(canton)).toEqual(['Portoviejo', 'Manta']);
    component.setAnswer('canton', 'Manta');

    component.setAnswer('prov', 'Guayas');
    expect(component.getChoiceOptions(canton)).toEqual(['Guayaquil']);
    expect(component.answers()['canton']).toBeUndefined();
  });

  it('en modo de prueba carga el borrador, valida en el servidor y no usa el enlace público', () => {
    const fetchPublicForm = vi.fn();
    const submitResponse = vi.fn();
    const submitTestResponse = vi.fn(() => of({ message: 'ok', answered: 2, active_questions: 2 }));
    const { component } = open(
      { fetchTestForm: () => of({ ...cascade, test_mode: true }), fetchPublicForm, submitResponse, submitTestResponse },
      { params: { formId: 'f2' }, data: { testMode: true } },
    );

    expect(component.testMode).toBe(true);
    expect(component.form()?.title).toBe('Hogares por cantón');
    component.acceptConsent();
    component.setAnswer('prov', 'Guayas');
    component.setAnswer('canton', 'Guayaquil');
    component.onSubmit();

    expect(fetchPublicForm).not.toHaveBeenCalled();
    expect(submitResponse).not.toHaveBeenCalled();
    expect(submitTestResponse).toHaveBeenCalledWith('f2', expect.objectContaining({ prov: 'Guayas', canton: 'Guayaquil' }));
    expect(component.submitted()).toBe(true);
    expect(component.testAnswered()).toBe(2);
  });

  it('en modo de prueba marca las preguntas que el servidor rechaza', () => {
    const submitTestResponse = vi.fn(() => throwError(() => ({
      error: { message: 'Revise las respuestas.', errors: { 'data.canton': ['No corresponde a la provincia.'] } },
    })));
    const { component } = open(
      { fetchTestForm: () => of(cascade), submitTestResponse },
      { params: { formId: 'f2' }, data: { testMode: true } },
    );
    component.acceptConsent();
    component.setAnswer('prov', 'Manabí');
    component.setAnswer('canton', 'Manta');
    component.onSubmit();

    expect(component.submitted()).toBe(false);
    expect(component.questionError('canton')).toBe('No corresponde a la provincia.');
    expect(component.submitError()).toBe('Revise las respuestas.');
  });

  it('con el enlace compartido (?token=) usa la prueba pública, sin sesión', () => {
    const fetchTestForm = vi.fn();
    const submitTestResponse = vi.fn();
    const fetchSharedTestForm = vi.fn(() => of(cascade));
    const submitSharedTestResponse = vi.fn(() => of({ message: 'ok', answered: 2, active_questions: 2 }));
    const { component } = open(
      { fetchTestForm, submitTestResponse, fetchSharedTestForm, submitSharedTestResponse },
      { params: { formId: 'f2' }, query: { token: '123.abc' }, data: { testMode: true } },
    );
    component.acceptConsent();
    component.setAnswer('prov', 'Guayas');
    component.setAnswer('canton', 'Guayaquil');
    component.onSubmit();

    expect(fetchSharedTestForm).toHaveBeenCalledWith('f2', '123.abc');
    expect(submitSharedTestResponse).toHaveBeenCalledWith('f2', '123.abc', expect.objectContaining({ canton: 'Guayaquil' }));
    expect(fetchTestForm).not.toHaveBeenCalled();
    expect(submitTestResponse).not.toHaveBeenCalled();
  });

  it('un enlace compartido caducado muestra un aviso claro', () => {
    const { component } = open(
      { fetchSharedTestForm: () => throwError(() => ({ status: 403 })) },
      { params: { formId: 'f2' }, query: { token: 'viejo' }, data: { testMode: true } },
    );
    expect(component.error()).toContain('no es válido o ya caducó');
  });

  it('al terminar la prueba no queda estado: reabrir el enlace empieza de cero', () => {
    const service = {
      fetchTestForm: () => of(cascade),
      submitTestResponse: () => of({ message: 'ok', answered: 2, active_questions: 2 }),
    };
    const route = { params: { formId: 'f2' }, data: { testMode: true } };
    const first = open(service, route);
    first.component.acceptConsent();
    first.component.setAnswer('prov', 'Guayas');
    first.component.setAnswer('canton', 'Guayaquil');
    first.component.onSubmit();
    TestBed.tick();
    expect(first.component.submitted()).toBe(true);
    expect(sessionStorage.getItem('uleam:collect:prueba:f2')).toBeNull();

    // Aunque quede un avance viejo marcado como terminado, la prueba se abre nueva.
    sessionStorage.setItem('uleam:collect:prueba:f2', JSON.stringify({ submitted: true, answers: {} }));
    const reopened = open(service, route);
    expect(reopened.component.submitted()).toBe(false);
    expect(reopened.component.answers()['prov']).toBeUndefined();
  });
});

const otro = {
  id: 'f3', title: 'Recinto electoral', step_by_step: true,
  questions: [
    { id: 'actores', type: 'MULTIPLE_CHOICE', label: '¿Quién obstaculizó?', order: 0, required: true, options: ['Fuerzas Armadas', 'Otro'] },
    { id: 'cual', type: 'TEXT', label: 'Especifique', order: 1, required: true, parent_question_id: 'actores', properties: { show_if: { options: ['Otro'] } } },
    { id: 'fin', type: 'TEXT', label: 'Comentario', order: 2, required: false },
  ],
};

describe('Subpregunta «solo si se elige Otro»', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('se oculta y se salta en el paso a paso si no se marcó Otro; lo escrito no se envía', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(otro), submitResponse });
    const cual = otro.questions[1] as never;
    component.acceptConsent();

    component.toggleMulti('actores', 'Fuerzas Armadas', true);
    expect(component.isQuestionActive(cual)).toBe(false);
    component.advanceStep();
    expect(component.currentQuestion()?.id).toBe('fin');

    component.goBack();
    component.toggleMulti('actores', 'Otro', true);
    expect(component.isQuestionActive(cual)).toBe(true);
    component.advanceStep();
    expect(component.currentQuestion()?.id).toBe('cual');
    component.setAnswer('cual', 'Delegados');

    // Si después desmarca «Otro», la especificación ya no se envía.
    component.toggleMulti('actores', 'Otro', false);
    component.currentStepIndex.set(2);
    component.stepHistory.set([0, 2]);
    component.advanceStep();
    const sent = (submitResponse.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(sent['actores']).toEqual(['Fuerzas Armadas']);
    expect('cual' in sent).toBe(false);
  });
});

describe('Pregunta de ubicación: GPS y mapa', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  const gpsForm = {
    id: 'f3', title: 'Ubicación', step_by_step: false,
    questions: [
      { id: 'lugar', type: 'GPS', label: 'Lugar', order: 0, required: true, properties: { target_lat: -0.95, target_lng: -80.73 } },
      { id: 'solo_mapa', type: 'GPS', label: 'Punto de riesgo', order: 1, required: false, properties: { location_mode: 'map' } },
    ],
  };

  it('las preguntas sin la opción muestran GPS y mapa; el mapa abre en la zona asignada', () => {
    const { component } = open({ fetchPublicForm: () => of(gpsForm) });
    const [lugar, soloMapa] = gpsForm.questions as never[];
    expect(component.locationMode(lugar)).toBe('both');
    expect(component.locationMode(soloMapa)).toBe('map');
    expect(component.mapReference(lugar)).toEqual({ latitude: -0.95, longitude: -80.73 });
    expect(component.mapReference(soloMapa)).toBeNull();
  });

  it('el punto elegido en el mapa se guarda sin precisión y con su origen', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(gpsForm), submitResponse });
    component.acceptConsent();
    component.mapOpen.set('lugar');

    component.pickOnMap('lugar', { latitude: -0.9512345, longitude: -80.7298765 });

    expect(component.mapOpen()).toBeNull();
    expect(component.gpsAnswer('lugar')).toMatchObject({ latitude: -0.9512345, longitude: -80.7298765, accuracy: null, source: 'map' });
    component.onSubmit();
    const sent = (submitResponse.mock.calls[0] as unknown[])[1] as Record<string, Record<string, unknown>>;
    expect(sent['lugar']).toMatchObject({ source: 'map', accuracy: null });
  });
});

describe('Matriz Likert con columna de observaciones', () => {
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  const matrizForm = {
    id: 'f4', title: 'Valoración', step_by_step: false,
    questions: [{
      id: 'm', type: 'LIKERT', label: 'Matriz', order: 0, required: true,
      likert_rows: ['Pertinencia', 'Rigor'], likert_columns: ['1', '2', '3', '4', '5'],
      properties: { likert_observations: true, likert_observations_label: 'Observaciones' },
    }],
  };

  it('envía el texto de cada fila aparte de la escala y sin filas vacías', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(matrizForm), submitResponse });
    const matriz = matrizForm.questions[0] as never;
    component.acceptConsent();
    expect(component.hasLikertNotes(matriz)).toBe(true);
    expect(component.likertNotesLabel(matriz)).toBe('Observaciones');

    component.setLikertAnswer('m', 'Pertinencia', '4');
    component.setLikertAnswer('m', 'Rigor', '5');
    component.setLikertNote('m', 'Rigor', ' Mejorar las series ');
    component.setLikertNote('m', 'Pertinencia', '');
    expect(component.getLikertNote('m', 'Rigor')).toBe(' Mejorar las series ');
    component.onSubmit();

    const sent = (submitResponse.mock.calls[0] as unknown[])[1] as Record<string, unknown>;
    expect(sent['m']).toEqual({ Pertinencia: '4', Rigor: '5' });
    expect(sent['_observaciones']).toEqual({ m: { Rigor: 'Mejorar las series' } });
  });
});

describe('Copia de las respuestas al encuestado', () => {
  const single = {
    id: 'f3', title: 'Opinión', step_by_step: false, respondent_copy: true,
    questions: [{ id: 'q1', type: 'TEXT', label: 'Comentario', order: 0, required: true }],
  };
  beforeEach(() => sessionStorage.clear());
  afterEach(() => sessionStorage.clear());

  it('solo se ofrece si el proyecto la activó', () => {
    const on = open({ fetchPublicForm: () => of(single), submitResponse: vi.fn() });
    expect(on.component.showCopyBox()).toBe(true);
    const off = open({ fetchPublicForm: () => of({ ...single, respondent_copy: false }), submitResponse: vi.fn() });
    expect(off.component.showCopyBox()).toBe(false);
  });

  it('pide un correo válido si se marca la casilla y lo envía sin guardarlo en la pestaña', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(single), submitResponse });
    component.acceptConsent();
    component.setAnswer('q1', 'Todo bien');
    component.setCopyRequested(true);
    component.setCopyEmail('no-es-correo');
    component.onSubmit();

    expect(submitResponse).not.toHaveBeenCalled();
    expect(component.copyError()).toBe('forms.collect.copy.invalid');

    component.setCopyEmail(' Vecina@Correo.test ');
    component.onSubmit();

    expect((submitResponse.mock.calls[0] as unknown[])[3]).toBe('vecina@correo.test');
    expect(component.copySentTo()).toBe('vecina@correo.test');
    expect(sessionStorage.getItem('uleam:collect:abc') ?? '').not.toContain('vecina');
  });

  it('sin marcar la casilla no envía correo', () => {
    const submitResponse = vi.fn(() => of({ message: 'ok', id: 'r1' }));
    const { component } = open({ fetchPublicForm: () => of(single), submitResponse });
    component.acceptConsent();
    component.setAnswer('q1', 'Todo bien');
    component.setCopyEmail('vecina@correo.test');
    component.onSubmit();

    expect((submitResponse.mock.calls[0] as unknown[])[3]).toBeNull();
  });
});

describe('Saltos por respuesta', () => {
  beforeEach(() => sessionStorage.clear());

  it('las opciones que continúan pasan por la pregunta que otras usan como destino', () => {
    const jumps = {
      id: 'f3', title: 'Cargos', step_by_step: true,
      questions: [
        { id: 'cargo', type: 'SINGLE_CHOICE', label: 'Cargo', order: 0, required: true, options: ['A', 'B', 'C'],
          branch_rules: [{ option_index: 2, action: 'GO_TO', next_question_id: 'escala' }] },
        { id: 'detalle', type: 'TEXT', label: 'Detalle', order: 1, required: false },
        { id: 'escala', type: 'TEXT', label: 'Escala', order: 2, required: false },
      ],
    };
    const path = (option: string) => {
      sessionStorage.clear();
      const { component } = open({ fetchPublicForm: () => of(jumps) });
      component.acceptConsent();
      component.setAnswer('cargo', option);
      const seen: string[] = [];
      for (let i = 0; i < 2; i++) { component.onSubmit(); seen.push(component.currentQuestion()!.id); if (component.isLastStep?.()) break; }
      return seen;
    };
    expect(path('A')).toEqual(['detalle', 'escala']);
    expect(path('C')).toEqual(['escala']);
  });
});
