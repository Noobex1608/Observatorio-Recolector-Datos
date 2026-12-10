import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export type ResponseNotificationMode = 'instant' | 'daily';
export type ResponseNotificationTarget = 'form' | 'project';

/**
 * Correos que reciben las respuestas. En un formulario los fija el superadministrador; en un proyecto,
 * el líder (valen para todos sus formularios). El encuestado nunca los ve.
 */
export interface ResponseNotificationSettings {
  enabled: boolean;
  emails: string[];
  mode: ResponseNotificationMode;
  /** Solo en «al instante»: el correo trae el texto de las respuestas (nunca archivos). */
  include_answers: boolean;
}

/** Hasta cuántos correos admite el servidor en cada formulario o proyecto. */
export const MAX_NOTIFICATION_EMAILS = 10;

const EMAIL = /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/;

/** Correos escritos en un cuadro (separados por coma, punto y coma, espacio o salto de línea), sin repetir. */
export function parseEmails(text: string): { valid: string[]; invalid: string[] } {
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const email = raw.trim().toLowerCase();
    if (!email) continue;
    if (!EMAIL.test(email)) {
      if (!invalid.includes(raw.trim())) invalid.push(raw.trim());
    } else if (!valid.includes(email)) {
      valid.push(email);
    }
  }
  return { valid, invalid };
}

@Injectable({ providedIn: 'root' })
export class ResponseNotificationService {
  private readonly http = inject(HttpClient);

  private url(target: ResponseNotificationTarget, id: string): string {
    return `${environment.apiUrl}/${target === 'form' ? 'forms' : 'projects'}/${id}/response-notifications`;
  }

  get(target: ResponseNotificationTarget, id: string): Observable<ResponseNotificationSettings> {
    return this.http.get<ResponseNotificationSettings>(this.url(target, id));
  }

  save(target: ResponseNotificationTarget, id: string, settings: ResponseNotificationSettings): Observable<ResponseNotificationSettings> {
    return this.http.put<ResponseNotificationSettings>(this.url(target, id), settings);
  }

  /** Si el encuestado puede pedir al terminar una copia de sus respuestas (lo decide el líder del proyecto). */
  getRespondentCopy(projectId: string): Observable<{ enabled: boolean }> {
    return this.http.get<{ enabled: boolean }>(`${environment.apiUrl}/projects/${projectId}/respondent-copy`);
  }

  saveRespondentCopy(projectId: string, enabled: boolean): Observable<{ enabled: boolean }> {
    return this.http.put<{ enabled: boolean }>(`${environment.apiUrl}/projects/${projectId}/respondent-copy`, { enabled });
  }
}
