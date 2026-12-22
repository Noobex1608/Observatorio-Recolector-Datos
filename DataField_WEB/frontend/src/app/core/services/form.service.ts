import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface Form {
  draft_revision?: number;
  instrument_locked?: boolean;
  id: string;
  title: string;
  description?: string;
  project_id?: string | null;
  project?: { id: string; name: string };
  owner?: { id: string; name: string; email: string; rol?: string };
  state: 'DRAFT' | 'DEPLOYED' | 'ARCHIVED';
  link_uuid?: string;
  availability?: 'SCHEDULED';
  step_by_step?: boolean;
  /** El encuestado puede pedir al terminar una copia de sus respuestas por correo (lo activa el líder). */
  respondent_copy?: boolean;
  require_consent?: boolean;
  consent_text?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  responses_count?: number;
  created_at: string;
  updated_at: string;
  questions?: FormQuestion[];
  shares?: FormShare[];
  technical_sheet?: { status: string } | null;
  project_zones?: Array<{ id: string; name: string; target_lat: number | null; target_lng: number | null; radius_meters: number; geometry_json: unknown }>;
  access_role?: 'PROJECT' | 'RECOLECTOR' | null;
}

export type QuestionType =
  | 'MULTIPLE_CHOICE'
  | 'SINGLE_CHOICE'
  | 'LIKERT'
  | 'TEXT'
  | 'NUMBER'
  | 'NOTE'
  | 'DATE'
  | 'TIME'
  | 'DATETIME'
  | 'GPS'
  | 'MULTIMEDIA'
  | 'SIGNATURE'
  | 'RANKING'
  | 'RATING'
  | 'BARCODE'
  | 'CALCULATE';

/** Pregunta convertida desde Excel; los ids son temporales y se enlazan entre sí. */
export interface XlsFormImportedQuestion {
  temp_id: string;
  row: number;
  name: string;
  type: FormQuestion['type'];
  label: string;
  required: boolean;
  options: string[] | { rows: string[]; columns: string[] } | null;
  properties: FormQuestionProperties;
  section_name: string | null;
  parent_temp_id: string | null;
  branch_rules: { option_index: number; action: 'CONTINUE' | 'GO_TO' | 'END_FORM'; next_temp_id: string | null }[];
}

export interface XlsFormImportIssue {
  row: number;
  sheet: string;
  message: string;
}

export interface XlsFormImportPreview {
  title: string | null;
  sections: string[];
  questions: XlsFormImportedQuestion[];
  errors: XlsFormImportIssue[];
  warnings: XlsFormImportIssue[];
  summary: { sections: number; questions: number };
  valid: boolean;
}

export interface FormQuestionProperties {
  help_text?: string;
  text_format?: 'email' | 'cedula_ec' | 'telefono_ec' | null;
  min_date?: string;
  max_date?: string;
  default_now?: boolean;
  capture_accuracy?: boolean;
  allow_manual_fallback?: boolean;
  /** Cómo se registra la ubicación: GPS y mapa (predeterminado), solo GPS o solo mapa. */
  location_mode?: 'both' | 'gps' | 'map';
  /** Matriz Likert: columna de texto libre por fila (p. ej. «Observaciones»). */
  likert_observations?: boolean;
  likert_observations_label?: string;
  target_lat?: number | null;
  target_lng?: number | null;
  radius_meters?: number | null;
  zone_name?: string | null;
  geofencing?: {
    name: string;
    lat: number | null;
    lng: number | null;
    radius: number;
  } | null;
  allowed_media?: 'image' | 'audio' | 'video' | 'both' | 'all';
  max_file_size_mb?: number;
  /** Duración máxima de los videos, en segundos (5 a 120; 60 por defecto). */
  max_video_seconds?: number;
  pen_color?: string;
  background_color?: string;
  max_rating?: number;
  icon_type?: 'star' | 'number';
  allowed_formats?: 'QR' | 'BARCODE' | 'ALL';
  allow_manual_input?: boolean;
  expression?: string;
  /** Opciones en cascada: qué respuestas de una pregunta anterior muestran cada opción. */
  choice_filter?: ChoiceFilter | null;
  /** Subpregunta que se muestra solo si en su pregunta padre se elige alguna de estas opciones. */
  show_if?: { options: string[] } | null;
}

/** `parents[i]` son las opciones de la pregunta `question_id` que muestran la opción i; vacío = siempre. */
export interface ChoiceFilter {
  question_id: string;
  parents: string[][];
}

export interface FormQuestion {
  id: string;
  form_id: string;
  type: QuestionType;
  label: string;
  options?: string[] | LikertOptions | null;
  likert_rows?: string[] | null;
  likert_columns?: string[] | null;
  branch_rules?: FormQuestionBranchRule[] | null;
  properties?: FormQuestionProperties | null;
  required: boolean;
  order: number;
  section_name?: string | null;
  parent_question_id?: string | null;
}

export interface FormQuestionBranchRule {
  option_index: number;
  action?: 'CONTINUE' | 'GO_TO' | 'END_FORM';
  next_question_id: string | null;
}

export interface LikertOptions {
  rows: string[];
  columns: string[];
}

/** Filtros de la pantalla de resultados: fechas en ISO y recolector (id de usuario o "public"). */
export interface ResponseFilters {
  from?: string | null;
  to?: string | null;
  collector?: string | null;
}

/** Parámetros de la ficha técnica metodológica de un formulario, en orden de presentación. */
export const FORM_SHEET_PARAMETERS = [
  'target_universe',
  'geographic_coverage',
  'sample_size',
  'error_margin_confidence',
  'field_technique',
  'quality_control',
] as const;
export type FormSheetParameter = (typeof FORM_SHEET_PARAMETERS)[number];

export interface FormTechnicalSheet extends Record<FormSheetParameter, string | null> {
  id: string | null;
  form_id: string;
  status: 'DRAFT' | 'VALIDATED';
  validated_at: string | null;
  validator: { id: number; name: string; email: string } | null;
  creator: { id: number; name: string; email: string } | null;
  updated_at: string | null;
  can_edit: boolean;
  can_validate: boolean;
}

export interface FormShare {
  id: string;
  form_id: string;
  user_id: string;
  role: 'PROJECT' | 'RECOLECTOR';
  target_responses?: number | null;
  responses_count?: number;
  user_name?: string;
  user_email?: string;
  user_rol?: string;
  user?: { id: string; name: string; email: string };
}

/** Cuenta institucional creada con contraseña temporal (solo si Microsoft 365 no está configurado). */
export interface ShareCredential {
  name: string;
  email: string;
  password: string;
}

/** Fila de la vista previa de «Compartir formulario» desde Excel. */
export interface ShareImportRow {
  row: number;
  email: string;
  name: string;
  cedula: string;
  role: 'PROJECT' | 'RECOLECTOR' | string;
  target_responses: number | null;
  /** nuevo = se crea la cuenta; existente = tiene cuenta; asignado = ya tenía el formulario (se actualiza). */
  status: 'nuevo' | 'existente' | 'asignado';
  errors: string[];
}

export interface ShareImportResult {
  rows?: ShareImportRow[];
  valid?: boolean;
  imported?: number;
  created?: number;
  credentials?: ShareCredential[];
  invited?: string[];
}

export interface CreateShareResult extends FormShare {
  account_created?: boolean;
  invited?: boolean;
  credentials?: ShareCredential[];
}

@Injectable({
  providedIn: 'root',
})
export class FormService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/forms`;

  getForms(): Observable<{ my_forms: Form[]; shared_forms: Form[] }> {
    return this.http.get<{ my_forms: Form[]; shared_forms: Form[] }>(this.apiUrl);
  }

  getForm(id: string): Observable<Form> {
    return this.http.get<Form>(`${this.apiUrl}/${id}`);
  }

  createForm(data: {
    title: string;
    description?: string;
    project_id?: string | null;
    step_by_step?: boolean;
    require_consent?: boolean;
    consent_text?: string | null;
    start_date?: string | null;
    end_date?: string | null;
  }): Observable<Form> {
    return this.http.post<Form>(this.apiUrl, data);
  }

  updateForm(id: string, data: Partial<Form>): Observable<Form> {
    return this.http.put<Form>(`${this.apiUrl}/${id}`, data);
  }

  saveDraft(id: string, data: Omit<Partial<Form>, 'questions'> & { expected_revision: number; questions: Partial<FormQuestion>[] }): Observable<Form> {
    return this.http.put<Form>(`${this.apiUrl}/${id}/draft`, data);
  }

  /** Plantilla de Excel para importar un cuestionario: simple (en español) o XLSForm (Kobo). */
  downloadImportTemplate(format: 'simple' | 'xlsform' = 'simple'): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/import/template`, { responseType: 'blob', params: { formato: format } });
  }

  /** Revisa un Excel XLSForm y devuelve las preguntas convertidas; no guarda nada. */
  previewImport(file: File): Observable<XlsFormImportPreview> {
    const body = new FormData();
    body.append('file', file);
    return this.http.post<XlsFormImportPreview>(`${this.apiUrl}/import/preview`, body);
  }

  /** Cuestionario del formulario en Excel: simple (en español) o XLSForm (Kobo). */
  exportInstrument(id: string, format: 'simple' | 'xlsform' = 'simple'): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/${id}/instrument.xlsx`, { responseType: 'blob', params: { formato: format } });
  }

  deleteForm(id: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${id}`);
  }

  cloneForm(id: string): Observable<Form> {
    return this.http.post<Form>(`${this.apiUrl}/${id}/clone`, {});
  }

  getFormSheet(id: string): Observable<FormTechnicalSheet> {
    return this.http.get<FormTechnicalSheet>(`${this.apiUrl}/${id}/form-sheet`);
  }

  saveFormSheet(id: string, data: Partial<Record<FormSheetParameter, string | null>>): Observable<FormTechnicalSheet> {
    return this.http.put<FormTechnicalSheet>(`${this.apiUrl}/${id}/form-sheet`, data);
  }

  validateFormSheet(id: string): Observable<FormTechnicalSheet> {
    return this.http.post<FormTechnicalSheet>(`${this.apiUrl}/${id}/form-sheet/validate`, {});
  }

  deployForm(id: string): Observable<Form> {
    return this.http.post<Form>(`${this.apiUrl}/${id}/deploy`, {});
  }

  archiveForm(id: string): Observable<Form> {
    return this.http.post<Form>(`${this.apiUrl}/${id}/archive`, {});
  }

  returnToDraft(id: string): Observable<Form> {
    return this.http.post<Form>(`${this.apiUrl}/${id}/draft`, {});
  }

  createQuestion(formId: string, data: Partial<FormQuestion>): Observable<FormQuestion> {
    return this.http.post<FormQuestion>(`${this.apiUrl}/${formId}/questions`, data);
  }

  updateQuestion(questionId: string, data: Partial<FormQuestion>): Observable<FormQuestion> {
    return this.http.put<FormQuestion>(`${this.apiUrl}/questions/${questionId}`, data);
  }

  deleteQuestion(questionId: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/questions/${questionId}`);
  }

  getShares(formId: string): Observable<FormShare[]> {
    return this.http.get<FormShare[]>(`${this.apiUrl}/${formId}/shares`);
  }

  /** `name` y `cedula` solo hacen falta para crear la cuenta de alguien que todavía no la tiene. */
  createShare(formId: string, data: { email: string; role: 'PROJECT' | 'RECOLECTOR'; target_responses?: number | null; name?: string; cedula?: string }): Observable<CreateShareResult> {
    return this.http.post<CreateShareResult>(`${this.apiUrl}/${formId}/shares`, data);
  }

  getShareTemplate(formId: string): Observable<Blob> {
    return this.http.get(`${this.apiUrl}/${formId}/shares/template`, { responseType: 'blob' });
  }

  /** Con `preview` solo valida el Excel (.xlsx o .xls) y devuelve los errores por fila. */
  importShares(formId: string, file: File, preview: boolean): Observable<ShareImportResult> {
    const body = new FormData();
    body.append('file', file);
    body.append('preview', preview ? '1' : '0');
    return this.http.post<ShareImportResult>(`${this.apiUrl}/${formId}/shares/import`, body);
  }

  updateShareTarget(formId: string, shareId: string, target_responses: number | null): Observable<FormShare> {
    return this.http.patch<FormShare>(`${this.apiUrl}/${formId}/shares/${shareId}`, { target_responses });
  }

  deleteShare(formId: string, shareId: string): Observable<void> {
    return this.http.delete<void>(`${this.apiUrl}/${formId}/shares/${shareId}`);
  }

  getResponses(id: string, page = 1, filters: ResponseFilters = {}): Observable<{ questions: FormQuestion[]; responses: any[]; pagination?: { current_page: number; last_page: number; total: number } }> {
    return this.http.get<{ questions: FormQuestion[]; responses: any[]; pagination?: { current_page: number; last_page: number; total: number } }>(
      `${this.apiUrl}/${id}/responses`, { params: this.filterParams(filters).set('page', page).set('per_page', 50) },
    );
  }

  /** Parámetros de los filtros de resultados; los vacíos no se envían. */
  private filterParams(filters: ResponseFilters): HttpParams {
    let params = new HttpParams();
    if (filters.from) params = params.set('from', filters.from);
    if (filters.to) params = params.set('to', filters.to);
    if (filters.collector) params = params.set('collector', filters.collector);
    return params;
  }

  getResponseMediaUrl(formId: string, responseId: string, questionId: string): Observable<{ url: string; expires_in: number }> {
    return this.http.get<{ url: string; expires_in: number }>(
      `${this.apiUrl}/${formId}/responses/${responseId}/media/${questionId}`,
    );
  }

  getStats(id: string, filters: ResponseFilters = {}): Observable<Record<string, Record<string, number>>> {
    return this.http.get<Record<string, Record<string, number>>>(`${this.apiUrl}/${id}/stats`, { params: this.filterParams(filters) });
  }

  exportResponses(id: string, format: 'csv' | 'xlsx'): Observable<Blob> {
    const params = new HttpParams().set('format', format);
    return this.http.get(`${this.apiUrl}/${id}/export`, {
      params,
      responseType: 'blob',
    });
  }

  logExport(id: string, format: string): Observable<{ success: boolean }> {
    return this.http.post<{ success: boolean }>(`${this.apiUrl}/${id}/log-export`, { format });
  }

  fetchPublicForm(linkUuid: string): Observable<Form> {
    return this.http.get<Form>(`${this.apiUrl}/fetch/${linkUuid}`);
  }

  /** Formulario guardado (borrador o publicado) para recorrerlo en modo de prueba. */
  fetchTestForm(formId: string): Observable<Form & { test_mode: true }> {
    return this.http.get<Form & { test_mode: true }>(`${this.apiUrl}/${formId}/test`);
  }

  /** Valida una respuesta de prueba con las reglas reales; el servidor no guarda nada. */
  submitTestResponse(formId: string, data: Record<string, unknown>): Observable<{ message: string; answered: number; active_questions: number }> {
    return this.http.post<{ message: string; answered: number; active_questions: number }>(`${this.apiUrl}/${formId}/test-submit`, { data });
  }

  /** Enlace de prueba para compartir: firmado, caduca y se abre sin iniciar sesión. */
  getTestLink(formId: string): Observable<{ token: string; expires_at: string }> {
    return this.http.get<{ token: string; expires_at: string }>(`${this.apiUrl}/${formId}/test-link`);
  }

  /** Prueba abierta con un enlace compartido (sin sesión). */
  fetchSharedTestForm(formId: string, token: string): Observable<Form & { test_mode: true }> {
    return this.http.get<Form & { test_mode: true }>(`${this.apiUrl}/public-test/${formId}`, { params: { token } });
  }

  /** Valida la respuesta de una prueba compartida; el servidor no guarda nada. */
  submitSharedTestResponse(formId: string, token: string, data: Record<string, unknown>): Observable<{ message: string; answered: number; active_questions: number }> {
    return this.http.post<{ message: string; answered: number; active_questions: number }>(
      `${this.apiUrl}/public-test/${formId}/submit`, { data }, { params: { token } });
  }

  /** respondentCopyEmail: el encuestado pidió una copia de sus respuestas (el servidor no lo guarda). */
  submitResponse(linkUuid: string, data: Record<string, unknown>, clientSubmissionId: string, respondentCopyEmail?: string | null): Observable<{ message: string; id: string }> {
    return this.http.post<{ message: string; id: string }>(`${this.apiUrl}/submit/${linkUuid}`, {
      data,
      client_submission_id: clientSubmissionId,
      ...(respondentCopyEmail ? { respondent_copy_email: respondentCopyEmail } : {}),
    });
  }
}
