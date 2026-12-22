import { CommonModule, NgTemplateOutlet } from '@angular/common';
import { Component, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Observable } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { A11yModule } from '@angular/cdk/a11y';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { NotificationService } from '@core/services/notification.service';
import { MatTabsModule } from '@angular/material/tabs';
import { MatChipsModule } from '@angular/material/chips';
import { AuthService } from '@core/services/auth.service';
import { Form, FormService } from '@core/services/form.service';
import { CollectorCandidate, CollectorImportRow, METHODOLOGY_FIELDS, Project, RandomAssignment, ProjectCollector, ProjectMember, ProjectService, ProjectTechnicalSheet, ProjectZone, ProjectZonePayload } from '@core/services/project.service';
import { SupervisionCollectorsComponent } from './supervision/supervision-collectors.component';
import { ResponseNotificationsComponent } from '@shared/components/response-notifications/response-notifications.component';
import { RespondentCopyComponent } from '@shared/components/respondent-copy/respondent-copy.component';
import { MapGeofenceSelectorComponent, GeofenceSelectionEvent } from '@shared/components/map-geofence-selector/map-geofence-selector.component';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LanguageService } from '@core/services/language.service';

/** La fecha de fin no puede ser anterior a la de inicio (mismo criterio que after_or_equal en el backend). */
function endDateNotBeforeStart(group: AbstractControl): ValidationErrors | null {
  const start = group.get('start_date')?.value;
  const end = group.get('end_date')?.value;
  // Las fechas llegan como 'YYYY-MM-DD', así que la comparación de texto respeta el orden cronológico.
  return start && end && end < start ? { endBeforeStart: true } : null;
}

/** Persona elegible en el editor de proyecto (líder, delegado o supervisor). */
interface EditorPerson {
  id: number;
  name: string;
  email: string;
}

/** Un bloque de responsables del editor de proyecto. */
interface MemberSlot {
  key: 'leader_ids' | 'delegate_ids' | 'supervisor_ids';
  label: string;
  noun: string;
  help: string;
  empty: string;
  options: EditorPerson[];
}

@Component({
  selector: 'app-project-list',
  standalone: true,
  imports: [
    A11yModule,
    CommonModule,
    NgTemplateOutlet,
    ReactiveFormsModule,
    RouterLink,
    MatButtonModule,
    MatCardModule,
    MatFormFieldModule,
    MatIconModule,
    MatInputModule,
    MatProgressSpinnerModule,
    MatSelectModule,
    MatTabsModule,
    MatChipsModule,
    MapGeofenceSelectorComponent,
    SupervisionCollectorsComponent,
    ResponseNotificationsComponent,
    RespondentCopyComponent,
    TranslateModule,
  ],
  template: `
    <section class="projects-page">
      <header class="page-header">
        <div>
          <span class="eyebrow">{{ 'projects.page.eyebrow' | translate }}</span>
          <h1>{{ 'projects.title' | translate }}</h1>
          <p>{{ 'projects.subtitle' | translate }}</p>
          @if (canManageProjects()) {
            <button mat-flat-button color="primary" type="button" class="new-project-btn"
              (click)="openCreateProject()" [disabled]="creatingProject()">
              <mat-icon>add</mat-icon>
              {{ 'projects.page.newProject' | translate }}
            </button>
          }
        </div>
        <div class="page-kpis">
          <article>
            <mat-icon>folder_managed</mat-icon>
            <span>{{ 'dataCenter.tabs.projects' | translate }}</span>
            <strong>{{ projects().length }}</strong>
          </article>
          <article>
            <mat-icon>description</mat-icon>
            <span>{{ 'dataCenter.tabs.forms' | translate }}</span>
            <strong>{{ totalForms() }}</strong>
          </article>
          <article>
            <mat-icon>supervisor_account</mat-icon>
            <span>{{ 'projects.page.leaders' | translate }}</span>
            <strong>{{ totalLeaders() }}</strong>
          </article>
        </div>
      </header>

      @if (editingProject() || creatingProject()) {
        <!-- Crear o editar: el mismo panel, con el contexto del proyecto y los responsables legibles -->
        <section #projectEditor class="project-editor" aria-labelledby="project-editor-title">
          <header class="editor-head">
            <div class="editor-title">
              @if (editingProject(); as editing) {
                <h2 id="project-editor-title">{{ 'projects.page.editProject' | translate }}</h2>
                <p>{{ editing.name }}</p>
              } @else {
                <h2 id="project-editor-title">{{ 'projects.page.newProject' | translate }}</h2>
                <p>{{ 'projects.page.newProjectIntro' | translate }}</p>
              }
            </div>
            <button mat-icon-button type="button" (click)="cancelEdit()"
              [attr.aria-label]="editingProject() ? ('projects.page.closeNoSave' | translate) : ('projects.page.closeNoCreate' | translate)">
              <mat-icon>close</mat-icon>
            </button>
          </header>

          <form class="editor-body" [formGroup]="projectForm" (ngSubmit)="saveProject()">
            <fieldset class="editor-section">
              <legend>{{ 'projects.page.projectData' | translate }}</legend>
              <mat-form-field appearance="outline">
                <mat-label>{{ 'projects.name' | translate }}</mat-label>
                <input #projectNameInput matInput formControlName="name" maxlength="255" required />
                @if (projectForm.controls.name.hasError('required')) {
                  <mat-error>{{ 'projects.page.nameRequired' | translate }}</mat-error>
                }
              </mat-form-field>
              <mat-form-field appearance="outline">
                <mat-label>{{ 'projects.description' | translate }}</mat-label>
                <textarea matInput rows="4" formControlName="description"
                  [placeholder]="'projects.page.descriptionPlaceholder' | translate"></textarea>
              </mat-form-field>
            </fieldset>

            @if (memberSlots().length) {
              <fieldset class="editor-section">
                <legend>{{ 'projects.page.owners' | translate }}</legend>
                @for (slot of memberSlots(); track slot.key) {
                  <div class="member-slot">
                    <div class="member-slot-head">
                      <span class="member-slot-label" [id]="'slot-' + slot.key">{{ slot.label }}</span>
                      <span class="member-slot-help">{{ slot.help }}</span>
                    </div>
                    <mat-form-field appearance="outline" subscriptSizing="dynamic">
                      <mat-label>Agregar {{ slot.noun }}</mat-label>
                      <mat-select [formControlName]="slot.key" multiple panelClass="member-select-panel"
                        [attr.aria-describedby]="'slot-' + slot.key">
                        <mat-select-trigger>{{ selectionSummary(slot.key) }}</mat-select-trigger>
                        @for (person of slot.options; track person.id) {
                          <mat-option [value]="person.id">
                            <span class="person-option">
                              <span class="person-name">{{ person.name }}@if (person.id === currentUserId()) { <span class="person-you">{{ 'projects.page.you' | translate }}</span> }</span>
                              <span class="person-email">{{ person.email }}</span>
                            </span>
                          </mat-option>
                        } @empty {
                          <mat-option disabled>{{ 'projects.page.noUsersForRole' | translate }}</mat-option>
                        }
                      </mat-select>
                    </mat-form-field>
                    @let people = selectedPeople(slot.key, slot.options);
                    @if (people.length) {
                      <ul class="people-list" [attr.aria-label]="'projects.page.assignedTo' | translate: { role: slot.label }">
                        @for (person of people; track person.id) {
                          <li class="person-chip">
                            <span class="person-initial" aria-hidden="true">{{ person.name.charAt(0) }}</span>
                            <span class="person-text">
                              <span class="person-name">{{ person.name }}</span>
                              <span class="person-email">{{ person.email }}</span>
                            </span>
                            <button mat-icon-button type="button" class="person-remove" (click)="removeMember(slot.key, person.id)"
                              [attr.aria-label]="'projects.page.removePerson' | translate: { name: person.name, role: slot.label }">
                              <mat-icon>close</mat-icon>
                            </button>
                          </li>
                        }
                      </ul>
                    } @else {
                      <p class="people-empty">{{ slot.empty }}</p>
                    }
                  </div>
                }
                @if (creatingProject() && canManageProjects()) {
                  <p class="editor-note">
                    <mat-icon aria-hidden="true">info</mat-icon>
                    {{ 'projects.page.delegatesLater' | translate }}
                  </p>
                }
              </fieldset>
            }

            <footer class="editor-actions">
              <button mat-stroked-button type="button" (click)="cancelEdit()">{{ 'common.buttons.cancel' | translate }}</button>
              <button mat-flat-button color="primary" type="submit" [disabled]="projectForm.invalid || saving()">
                <mat-icon>{{ editingProject() ? 'save' : 'add' }}</mat-icon>
                @if (saving()) { {{ editingProject() ? ('projects.page.saving' | translate) : ('projects.page.creating' | translate) }} }
                @else { {{ editingProject() ? ('projects.page.saveChanges' | translate) : ('projects.page.createProject' | translate) }} }
              </button>
            </footer>
          </form>
        </section>
      }

      @if (loading()) {
        <div class="loading-state">
          <mat-spinner diameter="36"></mat-spinner>
        </div>
      } @else if (!creatingProject()) {
        <!-- Mientras se crea un proyecto no se muestran los demás: así no se confunden. -->
        <h2 class="project-list-title">{{ 'projects.page.existing' | translate: { count: projects().length } }}</h2>
        <div class="projects-layout">
          <div class="project-list">
            @for (project of projects(); track project.id) {
              <button
                type="button"
                class="project-row"
                [id]="'project-row-' + project.id"
                [class.active]="selectedProject()?.id === project.id"
                [attr.aria-expanded]="selectedProject()?.id === project.id"
                (click)="toggleProject(project)"
              >
                <mat-icon class="project-chevron" aria-hidden="true">expand_more</mat-icon>
                <span>
                  <strong>{{ project.name }}</strong>
                  <small>{{ project.description || ('projects.noDescription' | translate) }}</small>
                </span>
                <em>{{ 'projects.formsCount' | translate: { count: project.forms_count ?? 0 } }}</em>
              </button>
              @if (selectedProject()?.id === project.id) {
                <ng-container [ngTemplateOutlet]="projectPanel" />
              }
            } @empty {
              <div class="empty-state">
                <mat-icon>folder_open</mat-icon>
                <p>{{ 'projects.noVisible' | translate }}</p>
                @if (canManageProjects()) {
                  <button mat-stroked-button type="button" (click)="openCreateProject()">
                    <mat-icon>add</mat-icon>
                    {{ 'projects.page.createFirst' | translate }}
                  </button>
                }
              </div>
            }
          </div>

          <ng-template #projectPanel>
          @if (selectedProject(); as project) {
            <mat-card class="project-panel">
              <div class="panel-header">
                <div class="panel-heading">
                  <h2>{{ project.name }}</h2>
                  @if (selectedForm(); as form) {
                    <p>{{ 'projects.page.selectedForm' | translate }} <strong>{{ form.title }}</strong></p>
                  }
                  <small>{{ 'projects.formsCount' | translate: { count: project.forms?.length ?? project.forms_count ?? 0 } }}</small>
                </div>
                @if (technicalSheet(); as sheet) {
                  <span class="status-badge" [class]="sheet.status.toLowerCase()">
                    <mat-icon>{{ sheet.status === 'VALIDATED' ? 'verified' : 'pending_actions' }}</mat-icon>
                    {{ 'projects.technicalSheet.statuses.' + sheet.status | translate }}
                  </span>
                }
              </div>

              <mat-card-content class="panel-content">
                <mat-tab-group animationDuration="200ms" [(selectedIndex)]="selectedTabIndex">
                  <!-- PESTAÑA 1: FICHA TÉCNICA DEL PROYECTO (una por proyecto) -->
                  <mat-tab>
                    <ng-template mat-tab-label>
                      <mat-icon class="tab-icon">assignment_turned_in</mat-icon>
                      {{ 'projects.page.tabs.sheet' | translate }}
                    </ng-template>

                    <div class="tab-body">
                      <p class="muted">{{ 'projects.page.sheetIntro' | translate }}</p>
                      <form [formGroup]="technicalSheetForm" (ngSubmit)="saveTechnicalSheet()" class="sheet-form">
                        <div class="sheet-banner" [class.validated]="technicalSheet()?.status === 'VALIDATED'">
                          <mat-icon>{{ technicalSheet()?.status === 'VALIDATED' ? 'verified_user' : 'info' }}</mat-icon>
                          <div>
                            <strong>{{ 'projects.technicalSheet.title' | translate }}</strong>
                            <p>
                              @if (technicalSheet()?.status === 'VALIDATED') {
                                {{ 'projects.technicalSheet.validatedInfo' | translate: { name: technicalSheet()?.validator?.name || ('projects.page.adminFallback' | translate), date: (technicalSheet()?.validated_at | date:'medium') } }}
                              } @else {
                                {{ 'projects.technicalSheet.draftNotice' | translate }}
                              }
                            </p>
                          </div>
                        </div>

                        <fieldset class="sheet-fields" [disabled]="!editingSheet() || !canEditSelectedProject()" style="border:0;padding:0;margin:0">
                          @for (field of methodologyFields; track field) {
                            <mat-form-field appearance="outline" class="full-width">
                              <mat-label>{{ 'projects.technicalSheet.fields.' + field + '.label' | translate }}</mat-label>
                              <textarea
                                matInput
                                [rows]="field === 'technique_instrument' || field === 'specific_objectives' ? 3 : 2"
                                [formControlName]="field"
                                [placeholder]="'projects.technicalSheet.fields.' + field + '.placeholder' | translate"
                              ></textarea>
                              <mat-hint>{{ 'projects.technicalSheet.fields.' + field + '.hint' | translate }}</mat-hint>
                            </mat-form-field>
                          }

                          <h3 class="sheet-subheading">{{ 'projects.technicalSheet.projectDatesTitle' | translate }}</h3>
                          <p class="muted sheet-subnote">{{ 'projects.technicalSheet.projectDatesNote' | translate }}</p>
                          <div class="date-row">
                            <mat-form-field appearance="outline">
                              <mat-label>{{ 'projects.technicalSheet.startDate' | translate }}</mat-label>
                              <input matInput type="date" formControlName="start_date" />
                            </mat-form-field>

                            <mat-form-field appearance="outline">
                              <mat-label>{{ 'projects.technicalSheet.endDate' | translate }}</mat-label>
                              <input matInput type="date" formControlName="end_date" [min]="technicalSheetForm.value.start_date || null" />
                              @if (technicalSheetForm.hasError('endBeforeStart')) {
                                <mat-hint class="sheet-date-error" style="color: var(--mat-sys-error, #b3261e)">{{ 'projects.technicalSheet.endBeforeStart' | translate }}</mat-hint>
                              }
                            </mat-form-field>

                            <mat-form-field appearance="outline">
                              <mat-label>{{ 'projects.technicalSheet.targetSampleSize' | translate }}</mat-label>
                              <input matInput type="number" formControlName="target_sample_size" placeholder="Ej. 500" />
                            </mat-form-field>
                          </div>
                        </fieldset>

                        <div class="sheet-actions">
                          @if (editingSheet() && canEditSelectedProject()) { <button
                            mat-flat-button
                            color="primary"
                            type="submit"
                            [disabled]="technicalSheetForm.invalid || savingSheet()"
                          >
                            <mat-icon>save</mat-icon>
                            {{ 'projects.technicalSheet.saveDraft' | translate }}
                          </button> }

                          @if (!editingSheet() && canEditSelectedProject()) {
                            <button mat-stroked-button type="button" (click)="editingSheet.set(true)">
                              <mat-icon>edit</mat-icon> {{ 'projects.page.editSheet' | translate }}
                            </button>
                          }

                          @if (canLeadSelectedProject() && technicalSheet()?.id && technicalSheet()?.status !== 'VALIDATED' && !editingSheet()) {
                            <button
                              mat-flat-button
                              color="accent"
                              type="button"
                              [disabled]="validatingSheet() || !sheetReadyToValidate()"
                              (click)="validateTechnicalSheet()"
                            >
                              <mat-icon>check_circle</mat-icon>
                              {{ 'projects.technicalSheet.validateButton' | translate }}
                            </button>
                          }
                        </div>
                        @if (editingSheet() && technicalSheet()?.status === 'VALIDATED') {
                          <p class="muted">{{ 'projects.page.sheetRevalidate' | translate }}</p>
                        }
                        @if (canLeadSelectedProject() && technicalSheet()?.id && technicalSheet()?.status !== 'VALIDATED' && !editingSheet() && !sheetReadyToValidate()) {
                          <p class="muted">{{ 'projects.technicalSheet.incompleteHint' | translate }}</p>
                        }
                      </form>

                      <!-- Fechas propias de cada formulario, dentro del periodo del proyecto -->
                      <section class="panel-section form-periods">
                        <div class="section-title">
                          <h2>{{ 'projects.page.formPeriods' | translate }}</h2>
                          @if (canCreateFormsInProject(project)) {
                            <button mat-stroked-button type="button" (click)="openNewFormModal(project)">
                              <mat-icon>add_circle</mat-icon> {{ 'projects.newForm' | translate }}
                            </button>
                          }
                        </div>
                        <p class="muted">
                          {{ 'projects.page.periodsRule' | translate }}
                          @if (technicalSheet()?.start_date && technicalSheet()?.end_date) {
                            ({{ 'projects.page.periodRange' | translate: { start: (technicalSheet()?.start_date | date:'dd/MM/yyyy'), end: (technicalSheet()?.end_date | date:'dd/MM/yyyy') } }})
                          }. {{ 'projects.page.periodsDefault' | translate }}
                        </p>
                        @for (form of project.forms ?? []; track form.id) {
                          <div class="form-period-row">
                            <div class="form-period-title">
                              <strong>{{ form.title }}</strong>
                              <small [class]="'form-state-badge ' + form.state.toLowerCase()">{{ formStateLabel(form.state) }}</small>
                            </div>
                            <mat-form-field appearance="outline">
                              <mat-label>{{ 'projects.page.start' | translate }}</mat-label>
                              <input matInput type="date"
                                [value]="formPeriodValue(form, 'start_date')"
                                (change)="setFormPeriod(form, 'start_date', $event)"
                                [min]="technicalSheet()?.start_date || null"
                                [max]="technicalSheet()?.end_date || null"
                                [disabled]="form.state === 'DEPLOYED' || !canEditSelectedProject()" />
                            </mat-form-field>
                            <mat-form-field appearance="outline">
                              <mat-label>{{ 'projects.page.end' | translate }}</mat-label>
                              <input matInput type="date"
                                [value]="formPeriodValue(form, 'end_date')"
                                (change)="setFormPeriod(form, 'end_date', $event)"
                                [min]="formPeriodValue(form, 'start_date') || technicalSheet()?.start_date || null"
                                [max]="technicalSheet()?.end_date || null"
                                [disabled]="form.state === 'DEPLOYED' || !canEditSelectedProject()" />
                            </mat-form-field>
                            @if (form.state === 'DEPLOYED') {
                              <small class="muted">{{ 'projects.page.publishedDates' | translate }}</small>
                            } @else if (canEditSelectedProject()) {
                              <button mat-stroked-button type="button"
                                [disabled]="!formPeriodDirty(form) || savingFormPeriodId() === form.id"
                                (click)="saveFormPeriod(form)">
                                <mat-icon>save</mat-icon> {{ 'projects.page.saveDates' | translate }}
                              </button>
                            }
                          </div>
                        } @empty {
                          <p class="muted">{{ 'projects.page.noForms' | translate }}</p>
                        }
                      </section>
                    </div>
                  </mat-tab>

                  <!-- PESTAÑA 2: FORMULARIOS Y MIEMBROS -->
                  <mat-tab>
                    <ng-template mat-tab-label>
                      <mat-icon class="tab-icon">assignment</mat-icon>
                      {{ 'projects.page.tabs.forms' | translate }}
                    </ng-template>

                    <section class="panel-section">
                      <div class="section-title">
                        <h2>{{ 'common.labels.forms' | translate }}</h2>
                        @if (canCreateFormsInProject(project)) {
                          <button mat-stroked-button type="button" (click)="openNewFormModal(project)">
                            <mat-icon>add_circle</mat-icon>
                            {{ 'projects.newForm' | translate }}
                          </button>
                        }
                      </div>

                      @if ((project.forms ?? []).length > 0) {
                        <div class="form-list">
                          @for (form of project.forms; track form.id) {
                            <a class="form-item" [routerLink]="technicalSheet()?.status === 'VALIDATED' || form.state === 'DEPLOYED' ? ['/admin/forms', form.id, 'edit'] : null" (click)="technicalSheet()?.status !== 'VALIDATED' && form.state !== 'DEPLOYED' ? selectFormAndSheet(form.id) : null">
                              <div class="form-item-info">
                                <strong>{{ form.title }}</strong>
                                @if (form.start_date || form.end_date) {
                                  <span class="form-item-dates">
                                    <mat-icon>calendar_today</mat-icon>
                                    {{ form.start_date ? (form.start_date | date:'dd/MM/yyyy') : ('projects.page.immediate' | translate) }}
                                    —
                                    {{ form.end_date ? (form.end_date | date:'dd/MM/yyyy') : ('projects.page.noLimit' | translate) }}
                                  </span>
                                }
                                <span class="form-item-dates">
                                  <mat-icon>groups</mat-icon>
                                  {{ 'projects.team.formCollectors' | translate: { count: teamSummary().collectorsByForm.get(form.id) ?? 0 } }}
                                </span>
                              </div>
                              <small [class]="'form-state-badge ' + form.state.toLowerCase()">{{ formStateLabel(form.state) }}</small>
                            </a>
                          }
                        </div>
                      } @else {
                        <p class="muted">{{ 'projects.visibleFormsEmpty' | translate }}</p>
                      }
                    </section>

                    <section class="panel-section">
                      <div class="section-title">
                        <h2>{{ 'projects.team.title' | translate }}</h2>
                        <span class="muted">{{ 'projects.team.peopleCount' | translate: { count: teamSummary().people } }}</span>
                      </div>

                      <!-- Responsables: pocos y fijos; los encuestadores van abajo, paginados -->
                      @if (teamSummary().staff.length) {
                        <dl class="team-roles">
                          @for (entry of teamSummary().staff; track entry.key) {
                            <div class="team-role">
                              <dt>{{ 'projects.team.groups.' + entry.key | translate }}</dt>
                              <dd>
                                <ul class="team-people">
                                  @for (person of entry.people; track person.user_id) {
                                    <li>
                                      <strong>{{ person.name }}</strong>
                                      <small>{{ person.email }}</small>
                                      @if (person.forms.length) {
                                        <small class="team-forms">{{ person.forms.join(', ') }}</small>
                                      }
                                    </li>
                                  }
                                </ul>
                              </dd>
                            </div>
                          }
                        </dl>
                      }

                      @if (teamSummary().people === 0) {
                        <p class="muted">{{ 'projects.noMembers' | translate }}</p>
                      }

                      @if (canAssignMembers()) {
                        <div class="collector-panel">
                          <h3>{{ 'projects.page.collectors.title' | translate }}</h3>
                          <div class="collector-actions">
                            <button mat-stroked-button type="button" (click)="downloadCollectorTemplate()">
                              <mat-icon>download</mat-icon> {{ 'projects.page.collectors.downloadTemplate' | translate }}
                            </button>
                            <!-- Vaciar el valor permite volver a elegir el mismo archivo después de corregirlo -->
                            <button mat-stroked-button type="button" (click)="collectorFileInput.value = ''; collectorFileInput.click()">
                              <mat-icon>upload_file</mat-icon> {{ 'projects.page.collectors.import' | translate }}
                            </button>
                            <input #collectorFileInput type="file" accept=".xlsx,.xls" hidden (change)="chooseCollectorFile($event)" />
                          </div>
                          @if (collectorPreview().length) {
                            <div class="collector-preview">
                              <strong>{{ 'projects.page.collectors.previewRows' | translate: { count: collectorPreview().length } }}</strong>
                              @for (row of collectorPreview(); track row.row) {
                                <div class="collector-row" [class.collector-invalid]="row.errors.length">
                                  <span>{{ row.row }}. {{ row.name }} · {{ row.cedula }} · {{ row.email }} ({{ ('projects.page.collectors.status.' + row.status) | translate }})</span>
                                  @if (row.errors.length) { <small>{{ row.errors.join(' ') }}</small> }
                                </div>
                              }
                              <button mat-flat-button type="button" [disabled]="!collectorPreviewValid() || collectorBusy()" (click)="confirmCollectorImport()">{{ 'projects.page.collectors.confirmImport' | translate }}</button>
                            </div>
                          }
                          @if (collectorCredentials().length) {
                            <div class="collector-preview">
                              <strong>{{ 'projects.page.collectors.newAccounts' | translate: { count: collectorCredentials().length } }}</strong>
                              <button mat-flat-button type="button" (click)="downloadCollectorCredentials()">{{ 'projects.page.collectors.downloadCredentials' | translate }}</button>
                            </div>
                          }
                          <!-- Agregar usuarios encuestadores que ya tienen cuenta -->
                          <div class="collector-toolbar">
                            <button mat-stroked-button type="button" (click)="toggleAddExisting()">
                              <mat-icon>person_add</mat-icon> {{ showAddExisting() ? ('common.buttons.close' | translate) : ('projects.page.collectors.addExisting' | translate) }}
                            </button>
                          </div>
                          @if (showAddExisting()) {
                            <div class="collector-preview">
                              <strong>{{ 'projects.page.collectors.addExistingTitle' | translate }}</strong>
                              <small class="muted">{{ 'projects.page.collectors.addExistingHint' | translate }}</small>
                              <input class="collector-search" type="search" [placeholder]="'projects.page.collectors.searchCandidates' | translate"
                                [value]="candidateSearch()" (input)="onCandidateSearch($event)" [attr.aria-label]="'projects.page.collectors.searchCandidatesLabel' | translate" />
                              @for (candidate of candidates(); track candidate.id) {
                                <label class="collector-form">
                                  <input type="checkbox" [checked]="selectedCandidateIds().includes(candidate.id)" (change)="toggleCandidate(candidate.id)" />
                                  {{ candidate.name }} · {{ candidate.cedula || ('projects.page.collectors.noId' | translate) }} · {{ candidate.email }}
                                </label>
                              } @empty {
                                <small class="muted">{{ candidateSearch() ? ('projects.page.collectors.noCandidatesSearch' | translate) : ('projects.page.collectors.noCandidates' | translate) }}</small>
                              }
                              <button mat-flat-button type="button" [disabled]="!selectedCandidateIds().length || collectorBusy()" (click)="addExistingCollectors()">
                                {{ 'projects.page.collectors.addToProject' | translate: { count: selectedCandidateIds().length || '' } }}
                              </button>
                            </div>
                          }

                          <!-- Búsqueda, selección masiva y paginación del equipo -->
                          <div class="collector-toolbar">
                            <input class="collector-search" type="search" [placeholder]="'projects.page.collectors.searchTeam' | translate"
                              [value]="collectorSearch()" (input)="onCollectorSearch($event)" [attr.aria-label]="'projects.page.collectors.searchTeamLabel' | translate" />
                            <button mat-stroked-button type="button" [disabled]="collectorBusy()" (click)="selectAllCollectors()">
                              <mat-icon>select_all</mat-icon> {{ (collectorSearch() ? 'projects.page.collectors.selectAllSearch' : 'projects.page.collectors.selectAll') | translate }}
                            </button>
                            <button mat-stroked-button type="button" (click)="selectCollectorPage()">{{ 'projects.page.collectors.selectPage' | translate }}</button>
                            @if (selectedCollectorIds().length) {
                              <button mat-stroked-button type="button" (click)="selectedCollectorIds.set([])">
                                <mat-icon>deselect</mat-icon> {{ 'projects.page.collectors.clearSelection' | translate: { count: selectedCollectorIds().length } }}
                              </button>
                            }
                          </div>
                          @for (collector of collectorPageItems(); track collector.id) {
                            <div class="collector-row">
                              <label><input type="checkbox" [checked]="selectedCollectorIds().includes(collector.id)" [disabled]="!collector.is_active" (change)="toggleCollectorSelection(collector.id)" /></label>
                              @if (editingCollectorId() === collector.id) {
                                <input #collectorName [value]="collector.name" [attr.aria-label]="'projects.page.collectors.nameLabel' | translate" />
                                <input #collectorEmail [value]="collector.email" [attr.aria-label]="'projects.page.collectors.emailLabel' | translate" />
                                <input #collectorCedula [value]="collector.cedula" [attr.aria-label]="'projects.page.collectors.idLabel' | translate" />
                                <button type="button" (click)="saveCollector(collector, collectorName.value, collectorEmail.value, collectorCedula.value)">{{ 'common.buttons.save' | translate }}</button>
                                <button type="button" (click)="editingCollectorId.set(null)">{{ 'common.buttons.cancel' | translate }}</button>
                              } @else {
                                <span><strong>{{ collector.name }}</strong> · {{ collector.cedula }} · {{ collector.email }}<br /><small>{{ collector.is_active ? ('projects.page.collectors.active' | translate) : ('projects.page.collectors.inactive' | translate) }} · {{ 'projects.page.collectors.formsCount' | translate: { count: collector.form_ids.length } }}</small></span>
                                <button type="button" (click)="editingCollectorId.set(collector.id)">{{ 'common.buttons.edit' | translate }}</button>
                                <button type="button" (click)="setCollectorActive(collector, !collector.is_active)">{{ collector.is_active ? ('projects.page.collectors.deactivate' | translate) : ('projects.page.collectors.activate' | translate) }}</button>
                                <button type="button" (click)="removeCollector(collector)">{{ 'projects.page.collectors.remove' | translate }}</button>
                              }
                            </div>
                          } @empty {
                            <p class="muted">{{ collectorSearch() ? ('projects.page.collectors.noMatch' | translate) : ('projects.page.collectors.empty' | translate) }}</p>
                          }
                          @if (collectorPagination(); as pagination) {
                            @if (pagination.last_page > 1) {
                              <div class="collector-pager">
                                <button mat-stroked-button type="button" [disabled]="pagination.current_page <= 1" (click)="goToCollectorPage(pagination.current_page - 1)">{{ 'projects.page.collectors.previous' | translate }}</button>
                                <span>{{ 'projects.page.collectors.page' | translate: { page: pagination.current_page, pages: pagination.last_page, total: pagination.total } }}</span>
                                <button mat-stroked-button type="button" [disabled]="pagination.current_page >= pagination.last_page" (click)="goToCollectorPage(pagination.current_page + 1)">{{ 'projects.page.collectors.next' | translate }}</button>
                              </div>
                            } @else {
                              <small class="muted">{{ 'projects.page.collectors.total' | translate: { count: pagination.total } }}</small>
                            }
                          }
                          @if (collectors().length && (project.forms ?? []).length) {
                            <div class="collector-preview">
                              <strong>{{ 'projects.page.collectors.assignFormsTitle' | translate }}</strong>
                              @for (form of project.forms ?? []; track form.id) {
                                <label class="collector-form"><input type="checkbox" [checked]="selectedCollectorFormIds().includes(form.id)" (change)="toggleCollectorFormSelection(form.id)" />{{ form.title }}</label>
                              }
                              <button mat-flat-button type="button" [disabled]="!selectedCollectorIds().length || !selectedCollectorFormIds().length || collectorBusy()" (click)="assignCollectorForms()">{{ 'projects.page.collectors.assignForms' | translate }}</button>
                            </div>
                          }
                        </div>
                      }

                      <!-- Quien no gestiona el equipo ve los encuestadores en solo lectura, una fila por persona -->
                      @if (!canAssignMembers() && teamSummary().collectors.length) {
                        <div class="roster">
                          <div class="roster-head">
                            <h3>{{ 'projects.team.collectorsTitle' | translate: { count: teamSummary().collectors.length } }}</h3>
                            <input class="collector-search" type="search" [placeholder]="'projects.team.searchCollectors' | translate"
                              [value]="rosterSearch()" (input)="onRosterSearch($event)" [attr.aria-label]="'projects.team.searchCollectors' | translate" />
                          </div>
                          <ul class="roster-list">
                            @for (person of visibleRoster(); track person.user_id) {
                              <li>
                                <span class="roster-name"><strong>{{ person.name }}</strong><small>{{ person.email }}</small></span>
                                <small class="team-forms">{{ person.forms.join(', ') }}</small>
                              </li>
                            } @empty {
                              <li class="muted">{{ 'projects.team.noMatch' | translate }}</li>
                            }
                          </ul>
                          @if (!rosterSearch() && filteredRoster().length > rosterPreviewSize) {
                            <button mat-button type="button" (click)="rosterExpanded.set(!rosterExpanded())">
                              <mat-icon>{{ rosterExpanded() ? 'expand_less' : 'expand_more' }}</mat-icon>
                              {{ rosterExpanded() ? ('projects.team.showLess' | translate) : ('projects.team.showAll' | translate: { count: filteredRoster().length }) }}
                            </button>
                          }
                        </div>
                      }
                    </section>
                  </mat-tab>

                  <!-- PESTAÑA 3: DELIMITACIÓN MULTIZONA Y ENCUESTADORES -->
                  <mat-tab>
                    <ng-template mat-tab-label>
                      <mat-icon class="tab-icon">map</mat-icon>
                      {{ 'projects.page.tabs.zones' | translate }}
                    </ng-template>

                    <div class="tab-body">
                      <mat-form-field appearance="outline" class="full-width">
                        <mat-label>{{ 'projects.page.zones.selectForm' | translate }}</mat-label>
                        <mat-select [value]="selectedFormId()" (selectionChange)="selectForm($event.value)">
                          @for (form of project.forms ?? []; track form.id) {
                            <mat-option [value]="form.id">{{ form.title }}</mat-option>
                          }
                        </mat-select>
                      </mat-form-field>
                      @if (selectedFormId() && technicalSheet()?.status !== 'VALIDATED') {
                        <div class="zone-prerequisite">
                          <p>{{ 'projects.page.zones.sheetRequired' | translate }}</p>
                          @if (canLeadSelectedProject()) {
                            <button mat-stroked-button type="button" (click)="selectedTabIndex = 0">
                              <mat-icon>assignment_turned_in</mat-icon>
                              {{ 'projects.page.zones.goToSheet' | translate }}
                            </button>
                          } @else {
                            <p>{{ 'projects.page.zones.askLeader' | translate }}</p>
                          }
                        </div>
                      }
                      <!-- Resumen de Encuestadores y Zonas -->
                      <div class="zone-kpis">
                        <article class="kpi-card">
                          <mat-icon>place</mat-icon>
                          <span>{{ 'projects.page.zones.kpiZones' | translate }}</span>
                          <strong>{{ zones().length }}</strong>
                        </article>
                        <article class="kpi-card">
                          <mat-icon>group</mat-icon>
                          <span>{{ 'projects.page.zones.kpiPool' | translate }}</span>
                          <strong>{{ allEnumerators().length }}</strong>
                        </article>
                        <article class="kpi-card">
                          <mat-icon>person_pin_circle</mat-icon>
                          <span>{{ 'projects.page.zones.kpiAssigned' | translate }}</span>
                          <strong>{{ totalAssignedCount() }}</strong>
                        </article>
                      </div>

                      <div class="zone-action-bar">
                        <h3>{{ 'projects.zones.title' | translate }}</h3>
                        @if (canLeadSelectedProject() && selectedFormId() && technicalSheet()?.status === 'VALIDATED') {
                          <button mat-flat-button color="primary" type="button" (click)="openCreateZoneForm()">
                            <mat-icon>add_location_alt</mat-icon>
                            {{ 'projects.zones.addZone' | translate }}
                          </button>
                        }
                      </div>

                      @if (showZoneForm()) {
                        <mat-card class="zone-builder-card">
                          <mat-card-header>
                            <mat-card-title>{{ (!editingZone() ? 'projects.zones.addZone' : canLeadSelectedProject() ? 'projects.zones.editZone' : 'projects.page.zones.assignCollectors') | translate }}</mat-card-title>
                          </mat-card-header>

                          <mat-card-content class="zone-form-content">
                            <form [formGroup]="zoneForm" class="zone-inputs">
                              @if (canLeadSelectedProject()) {
                              <div class="form-grid">
                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.zones.zoneName' | translate }} *</mat-label>
                                  <input matInput formControlName="name" [placeholder]="'projects.zones.zoneNamePlaceholder' | translate" />
                                </mat-form-field>

                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.zones.targetResponses' | translate }}</mat-label>
                                  <input matInput type="number" formControlName="target_responses" placeholder="Ej. 100" />
                                </mat-form-field>

                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.page.zones.quota' | translate }}</mat-label>
                                  <input matInput type="number" formControlName="assigned_count" placeholder="Ej. 50" />
                                </mat-form-field>

                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.zones.zoneDescription' | translate }}</mat-label>
                                  <input matInput formControlName="description" [placeholder]="'projects.page.zones.notesPlaceholder' | translate" />
                                </mat-form-field>

                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.page.zones.supervisor' | translate }}</mat-label>
                                  <mat-select formControlName="supervisor_id">
                                    <mat-option [value]="null">{{ 'projects.page.zones.noSupervisor' | translate }}</mat-option>
                                    @for (supervisor of project.supervisors ?? []; track supervisor.id) {
                                      <mat-option [value]="supervisor.id">{{ supervisor.name }}</mat-option>
                                    }
                                  </mat-select>
                                  <mat-hint>{{ ((project.supervisors ?? []).length ? 'projects.page.zones.supervisorHint' : 'projects.page.zones.supervisorEmpty') | translate }}</mat-hint>
                                </mat-form-field>
                              </div>
                              }

                              <!-- Asignación Híbrida de Encuestadores para 100+ Personas -->
                              <div class="enumerators-picker">
                                <div class="picker-header">
                                  <h4>
                                    <mat-icon>person_add</mat-icon>
                                    {{ (zoneForm.value.assigned_count ? 'projects.page.zones.pickerTitleQuota' : 'projects.page.zones.pickerTitle') | translate: { selected: selectedEnumeratorIds().length, quota: zoneForm.value.assigned_count, total: allEnumerators().length } }}
                                  </h4>
                                  <div class="picker-actions">
                                    <button mat-stroked-button type="button" (click)="selectAllEnumerators()">
                                      <mat-icon>select_all</mat-icon> {{ 'projects.page.zones.selectAll' | translate }}
                                    </button>
                                    <button mat-stroked-button type="button" (click)="clearSelectedEnumerators()">
                                      <mat-icon>deselect</mat-icon> {{ 'projects.page.zones.clear' | translate }}
                                    </button>
                                  </div>
                                </div>

                                <div class="enumerator-search-box">
                                  <mat-form-field appearance="outline" class="w-full">
                                    <mat-label>{{ 'projects.page.zones.searchEnumerator' | translate }}</mat-label>
                                    <input matInput [value]="enumeratorSearchQuery()" (input)="onSearchEnumerator($event)" [placeholder]="'projects.page.zones.searchEnumeratorPlaceholder' | translate" />
                                    <mat-icon matPrefix>search</mat-icon>
                                    @if (enumeratorSearchQuery()) {
                                      <button mat-icon-button matSuffix (click)="enumeratorSearchQuery.set('')" type="button" [attr.aria-label]="'projects.page.clearSearch' | translate">
                                        <mat-icon>close</mat-icon>
                                      </button>
                                    }
                                  </mat-form-field>
                                </div>

                                <div class="enumerators-chips">
                                  @for (enumUser of filteredEnumerators(); track enumUser.id) {
                                    <label class="enumerator-checkbox" [class.selected]="isEnumeratorSelected(enumUser.id)">
                                      <input
                                        type="checkbox"
                                        [checked]="isEnumeratorSelected(enumUser.id)"
                                        (change)="toggleEnumeratorSelection(enumUser.id, $event)"
                                      />
                                      <span>{{ enumUser.name }} <small class="muted">({{ enumUser.email }})</small></span>
                                    </label>
                                  } @empty {
                                    @if (allEnumerators().length === 0) {
                                      <p class="muted">{{ 'projects.page.zones.noActive' | translate }}</p>
                                    } @else {
                                      <p class="muted">{{ 'projects.page.zones.noSearchResults' | translate }}</p>
                                    }
                                  }
                                </div>
                              </div>

                              <!-- Mapa de Delimitación GPS: el supervisor solo reparte encuestadores. -->
                              @if (canLeadSelectedProject()) {
                              <div class="map-wrapper">
                                <h4>
                                  <mat-icon>location_searching</mat-icon>
                                  {{ 'projects.page.zones.mapTitle' | translate }}
                                </h4>
                                <app-map-geofence-selector
                                  [zoneName]="zoneForm.value.name || ''"
                                  [targetLat]="zoneForm.value.target_lat || null"
                                  [targetLng]="zoneForm.value.target_lng || null"
                                  [radiusMeters]="zoneForm.value.radius_meters || 500"
                                  [initialManzanas]="zoneManzanaCodes()"
                                  (geofenceChange)="onGeofenceChange($event)"
                                ></app-map-geofence-selector>
                              </div>
                              }
                            </form>
                          </mat-card-content>

                          <mat-card-actions align="end">
                            <button mat-stroked-button type="button" (click)="cancelZoneForm()">
                              {{ 'common.buttons.cancel' | translate }}
                            </button>
                            <button mat-flat-button color="primary" type="button" [disabled]="zoneForm.invalid || savingZone()" (click)="saveZone()">
                              <mat-icon>save</mat-icon>
                              {{ 'common.buttons.save' | translate }}
                            </button>
                          </mat-card-actions>
                        </mat-card>
                      }

                      <!-- Lista de Zonas Delimitadas -->
                      <div class="zones-grid">
                        @for (zone of zones(); track zone.id) {
                          <mat-card class="zone-card">
                            <mat-card-header>
                              <mat-icon mat-card-avatar color="primary">pin_drop</mat-icon>
                              <mat-card-title>{{ zone.name }}</mat-card-title>
                              <mat-card-subtitle>{{ zone.description || ('projects.page.zones.defaultDescription' | translate) }}</mat-card-subtitle>
                            </mat-card-header>

                            <mat-card-content class="zone-card-body">
                              <div class="zone-details">
                                <span class="badge" [class.polygon]="zone.geofence_type === 'manzana_polygon'">
                                  <mat-icon>{{ zone.geofence_type === 'manzana_polygon' ? 'polyline' : 'radar' }}</mat-icon>
                                  {{ zone.geofence_type === 'manzana_polygon' ? ((manzanaCount(zone) > 1 ? 'projects.page.zones.polygonBlocks' : 'projects.page.zones.polygon') | translate: { count: manzanaCount(zone) }) : ('projects.page.zones.radius' | translate: { meters: zone.radius_meters }) }}
                                </span>

                                @if (zone.target_responses) {
                                  <span class="quota">{{ 'projects.page.zones.target' | translate: { count: zone.target_responses } }}</span>
                                }
                                @if (zone.assigned_count) {
                                  <span class="quota">{{ 'projects.page.zones.quotaValue' | translate: { count: zone.assigned_count } }}</span>
                                }
                              </div>

                              @if (zone.supervisor) {
                                <p class="muted">{{ 'projects.page.zones.supervisorValue' | translate: { name: zone.supervisor.name } }}</p>
                              }
                              <div class="zone-users">
                                <strong>
                                  <mat-icon>groups</mat-icon>
                                  {{ 'projects.page.zones.assignedCount' | translate: { count: zone.assigned_users?.length ?? 0 } }}
                                </strong>
                                <div class="user-pills">
                                  @for (user of zone.assigned_users; track user.id) {
                                    <span class="user-pill">{{ user.name }}</span>
                                  } @empty {
                                    <em class="muted">{{ 'projects.page.zones.noAssigned' | translate }}</em>
                                  }
                                </div>
                              </div>
                            </mat-card-content>

                            @if (canLeadSelectedProject()) {
                              <mat-card-actions align="end">
                                <button mat-button type="button" (click)="editZone(zone)">
                                  <mat-icon>edit</mat-icon>
                                  {{ 'common.buttons.edit' | translate }}
                                </button>
                                <button mat-button color="warn" type="button" (click)="deleteZone(zone)">
                                  <mat-icon>delete</mat-icon>
                                  {{ 'common.buttons.delete' | translate }}
                                </button>
                              </mat-card-actions>
                            } @else if (authService.isSupervisor() && zone.supervisor?.id === currentUserId()) {
                              <mat-card-actions align="end">
                                <button mat-button type="button" (click)="editZone(zone)">
                                  <mat-icon>person_add</mat-icon>
                                  {{ 'projects.page.zones.assignCollectors' | translate }}
                                </button>
                              </mat-card-actions>
                            }
                          </mat-card>
                        } @empty {
                          @if (!showZoneForm()) {
                            <div class="empty-zones-banner">
                              <mat-icon>map_search</mat-icon>
                              <p>{{ 'projects.zones.noZones' | translate }}</p>
                            </div>
                          }
                        }
                      </div>
                      @if (canLeadSelectedProject() && selectedFormId() && zones().length > 0) {
                        <mat-card class="zone-builder-card">
                          <mat-card-content>
                            <h3>{{ 'projects.page.random.title' | translate }}</h3>
                            @if (zonesHaveAssignments()) {
                              <p class="random-note">{{ 'projects.page.random.alreadyAssigned' | translate }}</p>
                            } @else {
                              <p>{{ 'projects.page.random.intro' | translate: { active: activeTeamCount(), zones: zones().length } }}</p>
                              <div class="random-row">
                                <mat-form-field appearance="outline">
                                  <mat-label>{{ 'projects.page.random.count' | translate }}</mat-label>
                                  <input matInput type="number" min="1" [max]="randomMax()" [value]="randomCount()"
                                         (input)="setRandomCount($any($event.target).value)" />
                                  <mat-hint>{{ 'projects.page.random.max' | translate: { max: randomMax() } }}@if (zoneCapacity() !== null) { · {{ 'projects.page.random.capacity' | translate: { count: zoneCapacity() } }} }</mat-hint>
                                </mat-form-field>
                                <button mat-stroked-button type="button" [disabled]="!randomCountValid()" (click)="previewRandomAssignment()">
                                  <mat-icon aria-hidden="true">casino</mat-icon> {{ randomPreview() ? ('projects.page.random.redraw' | translate) : ('projects.page.random.draw' | translate) }}
                                </button>
                              </div>
                              @if (randomPreview(); as preview) {
                                <div class="random-preview" aria-live="polite">
                                  <p class="random-note">{{ 'projects.page.random.preview' | translate: { count: preview.users.length, pool: preview.pool_size } }}</p>
                                  @for (zone of zones(); track zone.id) {
                                    <div class="random-zone">
                                      <strong>{{ zone.name }}</strong>
                                      <span>{{ randomNames(preview, zone.id!) || ('projects.page.random.none' | translate) }}</span>
                                    </div>
                                  }
                                  <button mat-flat-button color="primary" type="button" (click)="confirmRandomAssignment()">{{ 'projects.page.random.confirm' | translate }}</button>
                                </div>
                              }
                            }
                          </mat-card-content>
                        </mat-card>
                      }
                      <!-- Las zonas son opcionales: se puede publicar sin delimitar ninguna. -->
                      @if (canLeadSelectedProject() && selectedForm()?.state === 'DRAFT') {
                        <button mat-flat-button color="primary" type="button" (click)="publishSelectedForm()">{{ 'projects.page.publish' | translate }}</button>
                      }
                    </div>
                  </mat-tab>
                  @if (authService.isSupervisor() || canLeadSelectedProject() || canManageProjects()) {
                    <mat-tab>
                      <ng-template mat-tab-label><mat-icon class="tab-icon">track_changes</mat-icon> {{ 'projects.page.tabs.supervision' | translate }}</ng-template>
                      <div class="tab-body">
                        <app-supervision-collectors [projectId]="project.id" [forms]="project.forms ?? []" [initialFormId]="selectedFormId()" />
                      </div>
                    </mat-tab>
                  }
                  <!-- Al final: las demás pestañas se abren por posición (zonas 2, supervisión 3). -->
                  @if (canLeadSelectedProject() || authService.isSuperAdmin()) {
                    <mat-tab>
                      <ng-template mat-tab-label><mat-icon class="tab-icon">forward_to_inbox</mat-icon> {{ 'projects.page.tabs.notifications' | translate }}</ng-template>
                      <!-- matTabContent: se carga al abrir la pestaña, no con cada proyecto. -->
                      <ng-template matTabContent>
                        <div class="tab-body">
                          <app-response-notifications target="project" [targetId]="project.id" [startExpanded]="true" />
                          <app-respondent-copy [projectId]="project.id" />
                        </div>
                      </ng-template>
                    </mat-tab>
                  }
                </mat-tab-group>
              </mat-card-content>

              @if (canEditSelectedProject()) {
                <mat-card-actions align="end" class="panel-footer">
                  <button mat-button type="button" (click)="editProject(project)">
                    <mat-icon>edit</mat-icon>
                    {{ 'projects.editProject' | translate }}
                  </button>

                  @if (canDeleteProjects()) {
                    <button mat-button color="warn" type="button" (click)="deleteProject(project)">
                      <mat-icon>delete</mat-icon>
                      {{ 'projects.deleteProjectButton' | translate }}
                    </button>
                  }
                </mat-card-actions>
              }
            </mat-card>
          }
          </ng-template>
        </div>
      }

      @if (showNewFormModal()) {
        <div class="modal-backdrop" (click)="closeNewFormModal()" (keydown.escape)="closeNewFormModal()">
          <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="new-form-title" cdkTrapFocus [cdkTrapFocusAutoCapture]="true" (click)="$event.stopPropagation()">
            <header class="modal-header">
              <div class="modal-header-icon">
                <mat-icon>assignment_add</mat-icon>
              </div>
              <div class="modal-header-text">
                <h3 id="new-form-title">{{ 'projects.page.newForm.title' | translate }}</h3>
                <p>{{ 'projects.page.newForm.project' | translate }} <strong>{{ newFormProjectName() }}</strong></p>
              </div>
              <button type="button" class="close-icon-btn" [attr.aria-label]="'common.buttons.close' | translate" (click)="closeNewFormModal()">
                <mat-icon>close</mat-icon>
              </button>
            </header>

            <form [formGroup]="newFormForm" (ngSubmit)="submitNewForm()" class="modal-body-form">
              <mat-form-field appearance="outline" class="full-width">
                <mat-label>{{ 'projects.page.newForm.titleLabel' | translate }}</mat-label>
                <input matInput formControlName="title" [placeholder]="'projects.page.newForm.titlePlaceholder' | translate" required />
                <mat-icon matPrefix>title</mat-icon>
                @if (newFormForm.get('title')?.hasError('required') && newFormForm.get('title')?.touched) {
                  <mat-error>{{ 'projects.page.newForm.titleRequired' | translate }}</mat-error>
                }
              </mat-form-field>

              <mat-form-field appearance="outline" class="full-width">
                <mat-label>{{ 'projects.page.newForm.description' | translate }}</mat-label>
                <textarea matInput formControlName="description" rows="2" [placeholder]="'projects.page.newForm.descriptionPlaceholder' | translate"></textarea>
                <mat-icon matPrefix>description</mat-icon>
              </mat-form-field>

              <div class="date-row">
                <mat-form-field appearance="outline">
                  <mat-label>{{ 'projects.page.newForm.start' | translate }}</mat-label>
                  <input matInput type="date" formControlName="start_date"
                    [min]="technicalSheet()?.start_date || null" [max]="technicalSheet()?.end_date || null" />
                </mat-form-field>
                <mat-form-field appearance="outline">
                  <mat-label>{{ 'projects.page.newForm.end' | translate }}</mat-label>
                  <input matInput type="date" formControlName="end_date"
                    [min]="newFormForm.value.start_date || technicalSheet()?.start_date || null" [max]="technicalSheet()?.end_date || null" />
                </mat-form-field>
              </div>

              <p>{{ 'projects.page.newForm.note' | translate }}</p>

              <footer class="modal-actions">
                <button mat-button type="button" (click)="closeNewFormModal()" [disabled]="savingNewForm()">
                  {{ 'common.buttons.cancel' | translate }}
                </button>
                <button mat-flat-button color="primary" type="submit" [disabled]="savingNewForm() || newFormForm.invalid">
                  <mat-icon>arrow_forward</mat-icon>
                  <span>{{ savingNewForm() ? ('projects.page.newForm.creating' | translate) : ('common.buttons.createForm' | translate) }}</span>
                </button>
              </footer>
            </form>
          </div>
        </div>
      }
    </section>
  `,
  styles: [
    `
      .projects-page {
        padding: 2rem;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        min-width: 0;
        gap: 1.4rem;
        background:
          linear-gradient(180deg, rgba(0, 89, 168, 0.05), transparent 280px),
          var(--bg-primary);
        min-height: 100%;
      }

      .page-header {
        display: flex;
        align-items: end;
        justify-content: space-between;
        gap: 1.5rem;
        flex-wrap: wrap;
      }

      .page-header h1 {
        margin: 0.1rem 0 0.35rem;
        font-size: 1.875rem;
        color: var(--text-primary);
      }

      .page-header p,
      .muted {
        color: var(--text-secondary);
      }

      .eyebrow {
        color: var(--primary-text-600);
        font-size: 0.75rem;
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
      }

      .page-kpis {
        display: grid;
        grid-template-columns: repeat(3, minmax(120px, 1fr));
        gap: 0.75rem;
      }

      .page-kpis article {
        min-width: 130px;
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 0.15rem 0.55rem;
        align-items: center;
        padding: 0.75rem 0.85rem;
        border: 1px solid var(--card-border);
        border-radius: var(--radius-lg);
        background: var(--card-bg);
        box-shadow: 0 10px 28px var(--shadow-color);
      }

      .page-kpis mat-icon {
        grid-row: span 2;
        color: var(--primary-text-600);
        font-size: 20px;
        width: 20px;
        height: 20px;
      }

      .page-kpis span {
        color: var(--text-secondary);
        font-size: 0.72rem;
        font-weight: 700;
        text-transform: uppercase;
      }

      .page-kpis strong {
        color: var(--text-primary);
        font-size: 1.1rem;
      }

      .new-project-btn {
        margin-top: 0.9rem;
      }

      .editor-note {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        margin: 0.25rem 0 1.1rem;
        color: var(--text-secondary);
        font-size: 0.82rem;
        line-height: 1.4;
      }

      .editor-note mat-icon {
        flex: none;
        width: 18px;
        height: 18px;
        font-size: 18px;
        color: var(--primary-text-600);
      }

      /* ---- Editor de proyecto ---- */
      .project-editor {
        /* Deja visible la barra superior al desplazarse hasta el editor. */
        scroll-margin-top: 5.5rem;
        border: 1px solid var(--card-border);
        border-radius: var(--radius-lg);
        background: var(--card-bg);
        box-shadow: 0 12px 30px var(--shadow-color);
      }

      .editor-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 1rem;
        padding: 1.25rem 1.5rem 1rem;
        border-bottom: 1px solid var(--card-border);
      }

      .editor-title { min-width: 0; }

      .editor-title h2 {
        margin: 0;
        color: var(--text-primary);
        font-size: 1.15rem;
        font-weight: 700;
        letter-spacing: -0.01em;
      }

      .editor-title p {
        margin: 0.25rem 0 0;
        color: var(--text-secondary);
        font-size: 0.9rem;
        overflow-wrap: anywhere;
      }

      .editor-body {
        display: grid;
        grid-template-columns: minmax(0, 0.85fr) minmax(0, 1.15fr);
        gap: 0 2rem;
        padding: 1.25rem 1.5rem 0;
      }

      .editor-section {
        display: grid;
        align-content: start;
        gap: 0.35rem;
        min-width: 0;
        margin: 0;
        padding: 0;
        border: 0;
      }

      .editor-section legend {
        float: left;
        width: 100%;
        margin-bottom: 0.85rem;
        padding: 0;
        color: var(--text-primary);
        font-size: 0.95rem;
        font-weight: 700;
      }

      .editor-section + .editor-section { border-left: 1px solid var(--card-border); padding-left: 2rem; }

      .member-slot {
        display: grid;
        gap: 0.5rem;
        min-width: 0;
        padding-bottom: 1.1rem;
      }

      .member-slot + .member-slot {
        padding-top: 1.1rem;
        border-top: 1px dashed var(--card-border);
      }

      .member-slot-head {
        display: grid;
        gap: 0.15rem;
      }

      .member-slot-label {
        color: var(--text-primary);
        font-size: 0.9rem;
        font-weight: 650;
      }

      .member-slot-help {
        color: var(--text-secondary);
        font-size: 0.82rem;
        line-height: 1.4;
      }

      .people-list {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin: 0;
        padding: 0;
        list-style: none;
      }

      .person-chip {
        display: flex;
        align-items: center;
        gap: 0.55rem;
        max-width: 100%;
        min-width: 0;
        padding: 0.3rem 0.2rem 0.3rem 0.35rem;
        border: 1px solid var(--primary-100);
        border-radius: 12px;
        background: var(--primary-50);
      }

      .person-initial {
        display: inline-grid;
        place-items: center;
        flex: none;
        width: 1.9rem;
        height: 1.9rem;
        border-radius: 50%;
        background: var(--primary-600);
        color: #fff;
        font-size: 0.8rem;
        font-weight: 700;
        text-transform: uppercase;
      }

      .person-text {
        display: grid;
        min-width: 0;
        line-height: 1.25;
      }

      .person-you {
        font-weight: 400;
        color: var(--text-secondary);
      }

      .person-text .person-name {
        color: var(--text-primary);
        font-size: 0.85rem;
        font-weight: 600;
        overflow-wrap: anywhere;
      }

      .person-text .person-email {
        color: var(--text-secondary);
        font-size: 0.76rem;
        overflow-wrap: anywhere;
      }

      .person-remove {
        flex: none;
        width: 32px;
        height: 32px;
        padding: 4px;
        color: var(--text-secondary);
      }

      .person-remove mat-icon { font-size: 18px; width: 18px; height: 18px; }

      .people-empty {
        margin: 0;
        color: var(--text-secondary);
        font-size: 0.82rem;
        font-style: italic;
      }

      .editor-actions {
        grid-column: 1 / -1;
        display: flex;
        flex-wrap: wrap;
        justify-content: flex-end;
        gap: 0.6rem;
        margin: 0 -1.5rem;
        padding: 1rem 1.5rem;
        border-top: 1px solid var(--card-border);
      }

      @media (max-width: 1100px) {
        .editor-body { grid-template-columns: minmax(0, 1fr); }
        .editor-section + .editor-section { border-left: 0; padding-left: 0; padding-top: 0.5rem; }
      }

      @media (max-width: 600px) {
        .editor-head, .editor-body { padding-left: 1rem; padding-right: 1rem; }
        .editor-actions { margin: 0 -1rem; padding: 1rem; }
        .editor-actions button { flex: 1 1 auto; }
      }

      .loading-state,
      .empty-state,
      .empty-panel {
        display: grid;
        place-items: center;
        min-height: 220px;
        color: var(--text-secondary);
      }

      .project-list-title {
        margin: 0;
        font-size: 1.1rem;
      }

      .projects-layout {
        min-width: 0;
      }

      .projects-layout > * {
        min-width: 0;
      }

      .project-list {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 0.5rem;
        padding: 0.75rem;
        border: 1px solid var(--card-border);
        border-radius: var(--radius-lg);
        background: var(--card-bg);
      }

      .project-row {
        width: 100%;
        border: 1px solid transparent;
        background: var(--bg-secondary);
        color: var(--text-primary);
        border-radius: var(--radius-md);
        padding: 0.85rem;
        display: flex;
        justify-content: space-between;
        gap: 1rem;
        text-align: left;
        cursor: pointer;
        transition: border-color var(--transition-fast), background var(--transition-fast), box-shadow var(--transition-fast);
      }

      .project-row > span { flex: 1; }
      .project-chevron { flex: none; transition: transform var(--transition-fast); }
      .project-row.active .project-chevron { transform: rotate(180deg); }

      .project-row.active,
      .project-row:hover {
        border-color: var(--primary-300);
        background: var(--primary-50);
        box-shadow: 0 8px 18px var(--shadow-color);
      }

      .project-row span {
        display: grid;
        min-width: 0;
        gap: 0.2rem;
      }

      .project-row strong,
      .project-row small {
        overflow-wrap: anywhere;
      }

      .project-row small,
      .project-row em {
        color: var(--text-secondary);
        font-size: 0.8rem;
      }

      .project-panel {
        min-width: 0;
        border-radius: var(--radius-md);
        border: 1px solid var(--card-border);
        background: var(--card-bg);
        box-shadow: 0 12px 30px var(--shadow-color);
      }

      .panel-header {
        display: flex;
        flex-wrap: wrap;
        justify-content: space-between;
        align-items: flex-start;
        gap: 0.75rem;
        padding: 1.2rem 1.5rem 0.5rem;
        text-align: left;
      }

      .panel-heading {
        min-width: 0;
      }

      .panel-heading h2 {
        margin: 0;
        font-size: 1.25rem;
        font-weight: 600;
        overflow-wrap: anywhere;
      }

      .panel-heading p {
        margin: 0.25rem 0;
        color: var(--text-secondary);
        overflow-wrap: anywhere;
      }

      .panel-heading strong {
        color: var(--text-primary);
      }

      .panel-heading small {
        color: var(--text-secondary);
      }

      .status-badge {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        padding: 0.35rem 0.8rem;
        border-radius: 9999px;
        font-size: 0.78rem;
        font-weight: 700;
        background: rgba(100, 116, 139, 0.12);
        color: var(--text-secondary);
      }

      .status-badge mat-icon {
        font-size: 16px;
        width: 16px;
        height: 16px;
      }

      .status-badge.validated {
        background: rgba(16, 185, 129, 0.15);
        color: #047857;
      }

      :host-context(.dark) .status-badge.validated {
        color: #34d399;
      }

      .panel-content {
        min-width: 0;
        padding: 0 1.2rem 1.2rem;
      }

      .panel-content mat-tab-group {
        display: block;
        min-width: 0;
        max-width: 100%;
      }

      .tab-icon {
        margin-right: 0.4rem;
      }

      .tab-body {
        padding: 1.2rem 0;
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        min-width: 0;
        gap: 1.2rem;
      }

      .sheet-form {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 1.25rem;
        min-width: 0;
      }

      .sheet-banner {
        display: flex;
        align-items: flex-start;
        gap: 0.85rem;
        padding: 1rem;
        border-radius: var(--radius-md);
        background: var(--primary-50, rgba(0, 89, 168, 0.08));
        border: 1px solid var(--primary-200, rgba(0, 89, 168, 0.2));
        color: var(--text-primary);
      }

      .sheet-banner.validated {
        background: rgba(16, 185, 129, 0.08);
        border-color: rgba(16, 185, 129, 0.3);
      }

      .sheet-banner mat-icon {
        color: var(--primary-text-600);
      }

      .sheet-fields {
        display: grid;
        gap: 1rem;
      }

      .full-width {
        width: 100%;
      }

      .collector-panel { margin: 1rem 0; padding: 1rem; border: 1px solid var(--card-border); border-radius: var(--radius-md); }
      .collector-panel h3 { margin: 0 0 .75rem; font-size: .95rem; }
      .collector-actions, .collector-row { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; }
      .collector-row { padding: .6rem 0; border-bottom: 1px solid var(--card-border); }
      .collector-toolbar { display: flex; flex-wrap: wrap; gap: .6rem; align-items: center; margin: .75rem 0; }
      /* width: 0 quita el ancho intrínseco del input; el ancho lo da flex-basis */
      .collector-search { flex: 1 1 220px; width: 0; min-width: 0; max-width: 100%; padding: .55rem .7rem; border: 1px solid var(--card-border); border-radius: 6px; background: transparent; color: inherit; }
      .collector-pager { display: flex; flex-wrap: wrap; gap: .75rem; align-items: center; justify-content: center; margin-top: .75rem; }
      .collector-row span { flex: 1 1 200px; min-width: 0; overflow-wrap: anywhere; }
      .collector-row small { color: var(--text-secondary); }
      .collector-row button { border: 0; background: transparent; color: var(--primary-text-600); cursor: pointer; }
      .collector-row input:not([type=checkbox]) { max-width: 200px; padding: .4rem; border: 1px solid var(--card-border); border-radius: 4px; }
      .collector-invalid { color: #b91c1c; }
      .collector-preview { display: grid; gap: .6rem; margin: .8rem 0; padding: .75rem; background: var(--bg-secondary); border-radius: var(--radius-md); }
      .collector-preview button { justify-self: start; }
      .collector-preview .collector-search { width: 100%; }
      .collector-form { display: flex; gap: .5rem; align-items: center; }

      .sheet-subheading { margin: .75rem 0 0; font-size: 1rem; font-weight: 700; color: var(--text-primary); }
      .sheet-subnote { margin: .1rem 0 .6rem; }
      .sheet-fields mat-form-field.full-width { margin-bottom: .35rem; }

      .date-row {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
        gap: 1rem;
      }

      .sheet-actions {
        display: flex;
        gap: 0.8rem;
        justify-content: flex-end;
      }

      .sheet-actions a[mat-flat-button],
      .sheet-actions a[mat-flat-button]:visited {
        color: #ffffff !important;
      }

      .zone-prerequisite {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 0.5rem 1rem;
        padding: 0.8rem 1rem;
        border: 1px solid var(--card-border);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }

      .zone-prerequisite p {
        margin: 0;
        color: var(--text-secondary);
      }

      .zone-kpis {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 0.85rem;
      }

      .kpi-card {
        display: grid;
        grid-template-columns: auto 1fr;
        gap: 0.2rem 0.6rem;
        align-items: center;
        padding: 0.75rem 0.9rem;
        border: 1px solid var(--card-border);
        border-radius: var(--radius-md);
        background: var(--bg-secondary);
      }

      .kpi-card mat-icon {
        grid-row: span 2;
        color: var(--primary-text-600);
      }

      .kpi-card span {
        font-size: 0.75rem;
        color: var(--text-secondary);
        font-weight: 700;
        text-transform: uppercase;
      }

      .kpi-card strong {
        font-size: 1.15rem;
        color: var(--text-primary);
      }

      .zone-action-bar {
        display: flex;
        flex-wrap: wrap;
        gap: 0.75rem;
        justify-content: space-between;
        align-items: center;
      }

      .zone-action-bar h3 {
        margin: 0;
        font-size: 1.05rem;
      }

      .random-row { display: flex; gap: 0.75rem; align-items: flex-start; flex-wrap: wrap; }
      .random-row mat-form-field { flex: 0 1 260px; }
      .random-row button { margin-top: 0.6rem; }
      .random-note { color: var(--text-secondary); font-size: 0.88rem; }
      .random-preview { display: grid; gap: 0.5rem; margin-top: 0.75rem; }
      .random-zone { display: grid; gap: 0.15rem; padding: 0.6rem 0.8rem; border: 1px solid var(--card-border); border-radius: var(--radius-md); background: var(--bg-secondary); }
      .random-zone span { color: var(--text-secondary); font-size: 0.88rem; }
      .random-preview > button { justify-self: start; }
      .zone-builder-card {
        min-width: 0;
        border: 1px solid var(--primary-300);
        box-shadow: 0 12px 32px var(--shadow-color);
        background: var(--card-bg);
      }

      .zone-form-content {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        min-width: 0;
        gap: 1.2rem;
        padding-top: 0.5rem;
      }

      .zone-inputs,
      .enumerators-picker,
      .map-wrapper,
      app-map-geofence-selector {
        min-width: 0;
        max-width: 100%;
      }

      .form-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 0.8rem;
      }

      .form-grid mat-form-field {
        min-width: 0;
      }

      .col-span-2 {
        grid-column: span 2;
      }

      .picker-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 0.5rem;
        margin-bottom: 0.6rem;
      }

      .picker-header h4 {
        margin: 0;
      }

      .picker-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 0.4rem;
      }

      .enumerator-search-box {
        margin-bottom: 0.6rem;
      }

      .enumerator-search-box mat-form-field {
        width: 100%;
      }

      .enumerators-picker h4,
      .map-wrapper h4 {
        display: flex;
        align-items: center;
        gap: 0.4rem;
        margin: 0 0 0.6rem;
        font-size: 0.92rem;
        color: var(--text-primary);
      }

      .enumerators-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 0.6rem;
        padding: 0.8rem;
        background: var(--bg-secondary);
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
        max-height: 160px;
        overflow-y: auto;
      }

      .enumerator-checkbox {
        display: flex;
        min-width: 0;
        max-width: 100%;
        align-items: center;
        gap: 0.4rem;
        font-size: 0.82rem;
        padding: 0.35rem 0.6rem;
        background: var(--card-bg);
        border: 1px solid var(--border-color);
        border-radius: var(--radius-sm);
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease;
      }

      .enumerator-checkbox.selected {
        background: var(--primary-50);
        border-color: var(--primary-400);
        font-weight: 600;
      }

      .enumerator-checkbox span {
        min-width: 0;
        overflow-wrap: anywhere;
      }

      .map-wrapper {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: 0.5rem;
      }

      .zones-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr));
        gap: 1rem;
      }

      .zone-card {
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
      }

      .zone-details {
        display: flex;
        flex-wrap: wrap;
        gap: 0.5rem;
        align-items: center;
        margin-bottom: 0.75rem;
      }

      .badge {
        display: inline-flex;
        align-items: center;
        gap: 0.25rem;
        padding: 0.2rem 0.55rem;
        border-radius: var(--radius-full);
        font-size: 0.72rem;
        font-weight: 700;
        background: rgba(59, 130, 246, 0.12);
        color: #2563eb;
      }

      .badge mat-icon {
        font-size: 14px;
        width: 14px;
        height: 14px;
      }

      .badge.polygon {
        background: rgba(16, 185, 129, 0.12);
        color: #059669;
      }

      .quota {
        font-size: 0.78rem;
        color: var(--text-secondary);
        font-weight: 600;
      }

      .zone-users {
        display: grid;
        gap: 0.4rem;
        font-size: 0.82rem;
      }

      .zone-users strong {
        display: flex;
        align-items: center;
        gap: 0.3rem;
        font-size: 0.8rem;
      }

      .user-pills {
        display: flex;
        flex-wrap: wrap;
        gap: 0.35rem;
      }

      .user-pill {
        padding: 0.15rem 0.5rem;
        background: var(--bg-tertiary);
        border-radius: var(--radius-sm);
        font-size: 0.75rem;
      }

      .empty-zones-banner {
        grid-column: 1 / -1;
        display: grid;
        place-items: center;
        padding: 2.5rem;
        border: 2px dashed var(--border-color);
        border-radius: var(--radius-lg);
        color: var(--text-secondary);
        text-align: center;
      }

      .empty-zones-banner mat-icon {
        font-size: 36px;
        width: 36px;
        height: 36px;
        margin-bottom: 0.5rem;
      }

      .panel-section {
        display: grid;
        gap: 0.75rem;
        padding: 1rem 0;
        border-top: 1px solid var(--border-color);
      }

      .section-title {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
      }

      .section-title h2 {
        margin: 0;
        font-size: 1rem;
      }

      .form-list {
        display: grid;
        gap: 0.5rem;
      }

      .form-item {
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
        padding: 0.75rem;
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto auto;
        gap: 0.75rem;
        align-items: center;
        text-decoration: none;
        color: var(--text-primary);
        background: var(--bg-primary);
      }

      .form-item:hover {
        border-color: var(--primary-300);
        background: var(--hover-bg);
      }

      /* Equipo: responsables agrupados por rol, una línea por persona */
      .team-roles {
        display: grid;
        margin: 0.75rem 0 0;
        border: 1px solid var(--border-color);
        border-radius: var(--radius-md);
        background: var(--bg-primary);
      }
      .team-role {
        display: grid;
        grid-template-columns: minmax(140px, 0.3fr) 1fr;
        gap: 1rem;
        padding: 0.7rem 0.9rem;
      }
      .team-role + .team-role { border-top: 1px solid var(--border-color); }
      .team-role dt {
        color: var(--text-secondary);
        font-size: 0.8rem;
        font-weight: 700;
        padding-top: 0.1rem;
      }
      .team-role dd { margin: 0; min-width: 0; }
      .team-people,
      .roster-list {
        list-style: none;
        margin: 0;
        padding: 0;
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(240px, 100%), 1fr));
        gap: 0.5rem 1.25rem;
      }
      .team-people li,
      .roster-name {
        display: grid;
        min-width: 0;
        gap: 0.05rem;
      }
      .team-people strong,
      .roster-list strong { font-size: 0.9rem; overflow-wrap: anywhere; }
      .team-people small,
      .roster-list small {
        color: var(--text-secondary);
        font-size: 0.78rem;
        overflow-wrap: anywhere;
      }
      .team-forms { font-style: italic; }

      .roster { margin-top: 1rem; display: grid; gap: 0.6rem; }
      .roster-head {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 0.5rem 1rem;
      }
      .roster-head h3 { margin: 0; font-size: 0.95rem; }
      .roster-head .collector-search { flex: 0 1 320px; }
      .roster-list { gap: 0; grid-template-columns: 1fr; border: 1px solid var(--border-color); border-radius: var(--radius-md); }
      .roster-list li {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        gap: 0.25rem 1rem;
        align-items: center;
        padding: 0.5rem 0.8rem;
      }
      .roster-list li + li { border-top: 1px solid var(--border-color); }
      .roster > button { justify-self: start; }

      @media (max-width: 640px) {
        .team-role,
        .roster-list li { grid-template-columns: 1fr; gap: 0.35rem; }
        .collector-panel { padding: .75rem; }
        .roster-head .collector-search { flex-basis: 100%; }
      }

      @media (max-width: 1600px) {
      }

      @media (max-width: 1250px) {
        .form-grid {
          grid-template-columns: minmax(0, 1fr);
        }

        .col-span-2 {
          grid-column: auto;
        }
      }

      @media (max-width: 900px) {
        .form-item {
          grid-template-columns: 1fr;
        }

        .col-span-2 {
          grid-column: span 1;
        }

        .page-kpis,
        .zone-kpis {
          width: 100%;
          grid-template-columns: repeat(auto-fit, minmax(130px, 1fr));
        }

        .new-project-btn {
          width: 100%;
        }
      }

      .modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 1100;
        background: rgba(15, 23, 42, 0.65);
        backdrop-filter: blur(4px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 1.25rem;
        animation: fadeIn 0.15s ease-out;
      }

      .modal-card {
        background: var(--card-bg, #ffffff);
        color: var(--text-primary);
        border: 1px solid var(--border-color);
        border-radius: var(--radius-xl, 16px);
        box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.25);
        width: 100%;
        max-width: 620px;
        max-height: 90vh;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
      }

      .modal-header {
        display: flex;
        align-items: center;
        gap: 0.85rem;
        padding: 1.25rem 1.5rem;
        border-bottom: 1px solid var(--border-color);
        background: var(--bg-secondary, #f8fafc);
      }

      .modal-header-icon {
        width: 44px;
        height: 44px;
        border-radius: var(--radius-lg, 12px);
        background: var(--primary-50, #f0fdf4);
        color: var(--primary-600, #16a34a);
        display: flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        border: 1px solid var(--primary-100, #dcfce7);
      }

      .modal-header-text {
        flex: 1;
        min-width: 0;
      }

      .modal-header-text h3 {
        margin: 0;
        font-size: 1.15rem;
        font-weight: 700;
        color: var(--text-primary);
      }

      .modal-header-text p {
        margin: 0.2rem 0 0;
        font-size: 0.85rem;
        color: var(--text-secondary);
      }

      .close-icon-btn {
        background: none;
        border: none;
        color: var(--text-secondary);
        cursor: pointer;
        padding: 0.35rem;
        border-radius: 8px;
        display: flex;
        align-items: center;
        justify-content: center;
      }

      .close-icon-btn:hover {
        background: var(--hover-bg, rgba(0, 0, 0, 0.05));
        color: var(--text-primary);
      }

      .modal-body-form {
        padding: 1.5rem;
        display: flex;
        flex-direction: column;
        gap: 1.1rem;
      }

      .full-width {
        width: 100%;
      }

      .consent-config-card {
        background: var(--bg-secondary, #f8fafc);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: var(--radius-lg, 12px);
        padding: 1.1rem;
        display: flex;
        flex-direction: column;
        gap: 0.9rem;
      }

      .consent-toggle-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 1rem;
      }

      .consent-toggle-info {
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
      }

      .consent-icon {
        color: var(--primary-600, #16a34a);
        font-size: 24px;
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        margin-top: 2px;
      }

      .consent-toggle-info strong {
        display: block;
        font-size: 0.95rem;
        color: var(--text-primary);
      }

      .consent-toggle-info p {
        margin: 0.2rem 0 0;
        font-size: 0.82rem;
        color: var(--text-secondary);
        line-height: 1.35;
      }

      .consent-text-section {
        display: flex;
        flex-direction: column;
        gap: 0.6rem;
        padding-top: 0.6rem;
        border-top: 1px dashed var(--border-color);
      }

      .consent-tip {
        display: flex;
        align-items: flex-start;
        gap: 0.5rem;
        background: rgba(14, 165, 233, 0.08);
        border: 1px solid rgba(14, 165, 233, 0.2);
        border-radius: var(--radius-md, 8px);
        padding: 0.65rem 0.85rem;
        font-size: 0.8rem;
        color: #0369a1;
      }

      .consent-tip mat-icon {
        font-size: 18px;
        width: 18px;
        height: 18px;
        flex-shrink: 0;
        margin-top: 1px;
      }

      .dates-config-card {
        background: var(--bg-secondary, #f8fafc);
        border: 1px solid var(--border-color, #e2e8f0);
        border-radius: var(--radius-lg, 12px);
        padding: 1.1rem;
        display: flex;
        flex-direction: column;
        gap: 0.9rem;
      }

      .dates-header {
        display: flex;
        align-items: flex-start;
        gap: 0.75rem;
      }

      .dates-icon {
        color: #2563eb;
        font-size: 24px;
        width: 24px;
        height: 24px;
        flex-shrink: 0;
        margin-top: 2px;
      }

      .dates-header strong {
        display: block;
        font-size: 0.95rem;
        color: var(--text-primary);
      }

      .dates-header p {
        margin: 0.2rem 0 0;
        font-size: 0.82rem;
        color: var(--text-secondary);
        line-height: 1.35;
      }

      .dates-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 1rem;
        margin-top: 0.25rem;
      }

      @media (max-width: 600px) {
        .dates-grid {
          grid-template-columns: 1fr;
        }
      }

      .form-item-info {
        display: flex;
        flex-direction: column;
        gap: 0.25rem;
      }

      .form-period-row {
        display: grid;
        grid-template-columns: minmax(180px, 2fr) minmax(150px, 1fr) minmax(150px, 1fr) auto;
        gap: 12px;
        align-items: center;
        padding: 8px 0;
        border-bottom: 1px solid rgba(0, 0, 0, 0.06);
      }

      .form-period-row mat-form-field {
        margin-bottom: -1.25em;
      }

      .form-period-title {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }

      @media (max-width: 760px) {
        .form-period-row {
          grid-template-columns: 1fr;
        }
      }

      .form-item-dates {
        display: inline-flex;
        align-items: center;
        gap: 0.35rem;
        font-size: 0.76rem;
        color: var(--text-secondary);
      }

      .form-item-dates mat-icon {
        font-size: 14px;
        width: 14px;
        height: 14px;
      }

      .form-state-badge {
        padding: 0.25rem 0.6rem;
        border-radius: 9999px;
        font-size: 0.75rem;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.03em;
      }

      .form-state-badge.deployed {
        background: rgba(22, 163, 74, 0.12);
        color: #16a34a;
      }

      .form-state-badge.draft {
        background: rgba(234, 179, 8, 0.15);
        color: #b45309;
      }

      .form-state-badge.archived {
        background: rgba(100, 116, 139, 0.15);
        color: #475569;
      }

      .modal-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 0.75rem;
        padding-top: 0.75rem;
        border-top: 1px solid var(--border-color);
      }
    `,
  ],
})
export class ProjectListComponent implements OnInit {
  private readonly fb = inject(FormBuilder);
  readonly authService = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly projectService = inject(ProjectService);
  private readonly formService = inject(FormService);
  private readonly notify = inject(NotificationService);
  private readonly translate = inject(TranslateService);
  private readonly language = inject(LanguageService);

  showNewFormModal = signal(false);
  newFormProjectId = signal<string | null>(null);
  newFormProjectName = signal('');
  savingNewForm = signal(false);

  newFormForm = this.fb.group({
    title: ['', [Validators.required, Validators.maxLength(255)]],
    description: [''],
    start_date: [new Date().toISOString().split('T')[0]],
    end_date: [''],
    require_consent: [true],
    consent_text: [
      'Buenos días/tardes. Somos de la Universidad Laica Eloy Alfaro de Manabí (ULEAM). Estamos realizando una investigación académica y comunitaria. Su participación es completamente voluntaria y sus respuestas serán tratadas de manera anónima y confidencial. ¿Acepta participar en esta encuesta?',
    ],
  });

  projects = signal<Project[]>([]);
  projectLeaders = signal<Array<{ id: number; name: string; email: string }>>([]);
  /**
   * Encuestadores que se pueden asignar a zonas: el equipo activo del proyecto (pestaña Encuestadores).
   * Al editar una zona se añaden quienes ya estaban en ella aunque no sean del equipo, para no perderlos.
   */
  allEnumerators = computed<Array<{ id: number; name: string; email: string; rol: string }>>(() => {
    const team = this.collectors()
      .filter((collector) => collector.is_active)
      .map((collector) => ({ id: collector.id, name: collector.name, email: collector.email, rol: 'RECOLECTOR' }));
    const teamIds = new Set(team.map((user) => user.id));
    const legacy = (this.editingZone()?.assigned_users ?? [])
      .filter((user) => !teamIds.has(user.id))
      .map((user) => ({ id: user.id, name: user.name, email: user.email, rol: this.translate.instant('projects.page.msg.outsideTeam') }));
    return [...team, ...legacy];
  });
  assignableUsers = signal<Array<{ id: number; name: string; email: string; rol: string }>>([]);
  selectedProject = signal<Project | null>(null);
  collectors = signal<ProjectCollector[]>([]);
  collectorFile = signal<File | null>(null);
  collectorPreview = signal<CollectorImportRow[]>([]);
  collectorPreviewValid = signal(false);
  collectorCredentials = signal<Array<{ name: string; email: string; password: string }>>([]);
  collectorBusy = signal(false);
  editingCollectorId = signal<number | null>(null);
  selectedCollectorIds = signal<number[]>([]);
  selectedCollectorFormIds = signal<string[]>([]);
  technicalSheet = signal<ProjectTechnicalSheet | null>(null);
  selectedFormId = signal<string | null>(null);
  selectedForm = computed(() => this.selectedProject()?.forms?.find((form) => form.id === this.selectedFormId()) ?? null);
  randomCount = signal<number | null>(null);
  randomPreview = signal<RandomAssignment | null>(null);
  activeTeamCount = computed(() => this.collectors().filter((collector) => collector.is_active).length);
  /** Suma de cupos de las zonas; null si alguna zona no tiene cupo definido. */
  zoneCapacity = computed(() => {
    const zones = this.zones();
    return zones.length && zones.every((zone) => !!zone.assigned_count)
      ? zones.reduce((total, zone) => total + (zone.assigned_count ?? 0), 0) : null;
  });
  randomMax = computed(() => Math.min(this.activeTeamCount(), this.zoneCapacity() ?? Number.MAX_SAFE_INTEGER));
  randomCountValid = computed(() => {
    const count = this.randomCount();
    return count !== null && Number.isInteger(count) && count >= 1 && count <= this.randomMax();
  });
  zonesHaveAssignments = computed(() => this.zones().some((zone) => (zone.assigned_users?.length ?? 0) > 0));
  editingSheet = signal(false);
  zones = signal<ProjectZone[]>([]);

  loading = signal(true);
  saving = signal(false);
  editingProject = signal<Project | null>(null);
  /** Panel abierto en modo "Nuevo proyecto". */
  creatingProject = signal(false);
  readonly projectEditor = viewChild<ElementRef<HTMLElement>>('projectEditor');
  readonly projectNameInput = viewChild<ElementRef<HTMLInputElement>>('projectNameInput');
  private editTrigger: HTMLElement | null = null;

  selectedTabIndex = 0;
  savingSheet = signal(false);
  validatingSheet = signal(false);

  showZoneForm = signal(false);
  editingZone = signal<ProjectZone | null>(null);
  savingZone = signal(false);
  selectedEnumeratorIds = signal<number[]>([]);
  enumeratorSearchQuery = signal<string>('');

  filteredEnumerators = computed(() => {
    const query = this.enumeratorSearchQuery().toLowerCase().trim();
    const all = this.allEnumerators();
    if (!query) return all;
    return all.filter(
      (u) =>
        u.name.toLowerCase().includes(query) ||
        u.email.toLowerCase().includes(query) ||
        u.rol?.toLowerCase().includes(query),
    );
  });

  canManageProjects = computed(() => this.authService.isAdmin());
  canAssignMembers = computed(() => {
    const project = this.selectedProject();
    const id = this.authService.user()?.id;
    return this.authService.isAdmin() || !!project?.leaders?.some((leader) => leader.id === id);
  });
  /**
   * Equipo del proyecto agrupado por persona. La lista de miembros trae una fila por asignación
   * (un encuestador en 3 formularios = 3 filas); aquí cada persona aparece una sola vez.
   */
  readonly teamSummary = computed(() => {
    const members = this.selectedProject()?.members ?? [];
    type Person = { user_id: number; name: string; email: string; forms: string[] };
    const group = (rows: ProjectMember[]): Person[] => {
      const people = new Map<number, Person>();
      for (const row of rows) {
        const person = people.get(row.user_id) ?? { user_id: row.user_id, name: row.name, email: row.email, forms: [] };
        if (row.form_title && !person.forms.includes(row.form_title)) person.forms.push(row.form_title);
        people.set(row.user_id, person);
      }
      return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
    };
    const staff = [
      { key: 'LEADER', people: group(members.filter((m) => m.role === 'PROJECT' && !m.form_id)) },
      { key: 'DELEGADO', people: group(members.filter((m) => m.role === 'DELEGADO')) },
      { key: 'SUPERVISOR', people: group(members.filter((m) => m.role === 'SUPERVISOR')) },
      { key: 'PROJECT', people: group(members.filter((m) => m.role === 'PROJECT' && !!m.form_id)) },
    ].filter((entry) => entry.people.length > 0);
    const collectors = group(members.filter((m) => m.role === 'RECOLECTOR'));
    const collectorsByForm = new Map<string, number>();
    for (const m of members) {
      if (m.role === 'RECOLECTOR' && m.form_id) collectorsByForm.set(m.form_id, (collectorsByForm.get(m.form_id) ?? 0) + 1);
    }
    const people = new Set(members.map((m) => m.user_id)).size;
    return { staff, collectors, collectorsByForm, people };
  });

  /** Vista de solo lectura de los encuestadores (para quien no gestiona el equipo). */
  readonly rosterSearch = signal('');
  readonly rosterExpanded = signal(false);
  readonly rosterPreviewSize = 12;
  readonly filteredRoster = computed(() => {
    const query = this.rosterSearch().trim().toLowerCase();
    const collectors = this.teamSummary().collectors;
    return query
      ? collectors.filter((c) => `${c.name} ${c.email} ${c.forms.join(' ')}`.toLowerCase().includes(query))
      : collectors;
  });
  readonly visibleRoster = computed(() =>
    this.rosterExpanded() || this.rosterSearch() ? this.filteredRoster() : this.filteredRoster().slice(0, this.rosterPreviewSize),
  );

  onRosterSearch(event: Event): void {
    this.rosterSearch.set((event.target as HTMLInputElement).value);
  }

  canLeadSelectedProject = computed(() => {
    const project = this.selectedProject();
    const id = this.authService.user()?.id;
    return !!project?.leaders?.some((leader) => leader.id === id);
  });
  canEditSelectedProject = computed(() => {
    const project = this.selectedProject();
    const id = this.authService.user()?.id;
    return this.authService.isAdmin() || !!project?.leaders?.some((leader) => leader.id === id)
      || !!project?.delegates?.some((delegate) => delegate.id === id);
  });
  canDeleteProjects = computed(() => this.authService.isSuperAdmin());
  readonly currentUserId = computed(() => this.authService.user()?.id ?? null);
  /** Personas que lideran al menos un proyecto (no los candidatos posibles). */
  totalLeaders = computed(() =>
    new Set(this.projects().flatMap((project) => (project.leaders ?? []).map((leader) => leader.id))).size,
  );
  totalForms = computed(() =>
    this.projects().reduce((total, project) => total + (project.forms?.length ?? project.forms_count ?? 0), 0),
  );

  totalAssignedCount = computed(() => {
    const assignedSet = new Set<number>();
    for (const z of this.zones()) {
      for (const u of z.assigned_users ?? []) {
        assignedSet.add(u.id);
      }
    }
    return assignedSet.size;
  });

  projectForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    description: [''],
    leader_ids: [[] as number[]],
    delegate_ids: [[] as number[]],
    supervisor_ids: [[] as number[]],
  });

  /** Campos de la ficha metodológica del proyecto, en orden; todos obligatorios para validar. */
  readonly methodologyFields = METHODOLOGY_FIELDS;

  technicalSheetForm = this.fb.group({
    general_objective: [''],
    specific_objectives: [''],
    study_population: [''],
    geographic_coverage: [''],
    technique_instrument: [''],
    start_date: [''],
    end_date: [''],
    target_sample_size: [null as number | null],
  }, { validators: [endDateNotBeforeStart] });

  zoneForm = this.fb.group({
    name: ['', [Validators.required, Validators.maxLength(255)]],
    description: [''],
    geofence_type: ['radius' as 'radius' | 'manzana_polygon' | 'custom_polygon'],
    target_lat: [null as number | null],
    target_lng: [null as number | null],
    radius_meters: [500],
    hierarchy_json: [null as any],
    geometry_json: [null as any],
    target_responses: [null as number | null],
    assigned_count: [null as number | null],
    supervisor_id: [null as number | null],
  });

  ngOnInit(): void {
    this.selectedFormId.set(this.route.snapshot.queryParamMap.get('form'));
    this.selectedTabIndex = this.authService.isSupervisor() ? 3
      : this.route.snapshot.queryParamMap.get('tab') === 'zones' ? 2
      : this.route.snapshot.queryParamMap.get('tab') === 'supervision' ? 3 : 0;
    this.loadProjects();
    if (this.canManageProjects()) {
      this.loadProjectLeaders();
    }
  }

  loadProjects(): void {
    this.loading.set(true);
    this.projectService.getProjects().subscribe({
      next: (projects) => {
        this.projects.set(projects);
        this.loading.set(false);
        if (projects.length > 0 && !this.selectedProject()) {
          // La lista empieza plegada: solo se abre el proyecto del enlace o el único que hay.
          const requestedProject = projects.find((project) => project.id === this.route.snapshot.queryParamMap.get('project'));
          const initial = requestedProject ?? (projects.length === 1 ? projects[0] : null);
          if (initial) this.selectProject(initial);
        }
      },
      error: () => {
        this.notify.error(this.translate.instant('projects.errors.load'));
        this.loading.set(false);
      },
    });
  }

  loadProjectLeaders(): void {
    this.projectService.getProjectLeaders().subscribe({
      next: (leaders) => {
        this.projectLeaders.set(leaders.map((leader) => ({ id: leader.id, name: leader.name, email: leader.email })));
      },
    });
  }

  loadAllEnumerators(projectId: string): void {
    this.projectService.getAssignableUsers(projectId).subscribe({
      next: (users) => {
        this.assignableUsers.set(users);
      },
      error: () => { this.assignableUsers.set([]); },
    });
  }

  private loadCollectors(projectId: string): void {
    // Lista completa: la usa el selector de encuestadores de las zonas.
    this.projectService.getCollectors(projectId).subscribe({
      next: (collectors) => this.collectors.set(collectors),
      error: () => this.notify.error(this.translate.instant('projects.page.msg.loadCollectorsFailed')),
    });
    this.loadCollectorPage(projectId);
  }

  // --- Equipo de encuestadores: página visible, búsqueda y selección masiva ---
  collectorPageItems = signal<ProjectCollector[]>([]);
  collectorPagination = signal<{ current_page: number; last_page: number; per_page: number; total: number } | null>(null);
  collectorSearch = signal('');
  private collectorPageNumber = 1;
  private collectorSearchTimer: ReturnType<typeof setTimeout> | null = null;

  private loadCollectorPage(projectId: string): void {
    this.projectService.getCollectorPage(projectId, this.collectorPageNumber, this.collectorSearch()).subscribe({
      next: (page) => {
        // Si la página quedó vacía (por ejemplo tras quitar al último), volver a la anterior.
        if (!page.data.length && page.pagination.current_page > 1) {
          this.collectorPageNumber = page.pagination.last_page;
          this.loadCollectorPage(projectId);
          return;
        }
        this.collectorPageItems.set(page.data);
        this.collectorPagination.set(page.pagination);
      },
      error: () => this.notify.error(this.translate.instant('projects.page.msg.loadCollectorsFailed')),
    });
  }

  goToCollectorPage(page: number): void {
    const project = this.selectedProject();
    if (!project) return;
    this.collectorPageNumber = page;
    this.loadCollectorPage(project.id);
  }

  onCollectorSearch(event: Event): void {
    this.collectorSearch.set((event.target as HTMLInputElement).value);
    if (this.collectorSearchTimer) clearTimeout(this.collectorSearchTimer);
    this.collectorSearchTimer = setTimeout(() => this.goToCollectorPage(1), 300);
  }

  /** Selecciona a todos los encuestadores activos (todas las páginas), respetando la búsqueda. */
  selectAllCollectors(): void {
    const project = this.selectedProject();
    if (!project) return;
    this.collectorBusy.set(true);
    this.projectService.getCollectorIds(project.id, this.collectorSearch()).subscribe({
      next: (ids) => {
        this.collectorBusy.set(false);
        this.selectedCollectorIds.set(ids);
        this.notify.success(this.translate.instant('projects.page.msg.selectedActive', { count: ids.length }));
      },
      error: () => {
        this.collectorBusy.set(false);
        this.notify.error(this.translate.instant('projects.page.msg.selectAllFailed'));
      },
    });
  }

  selectCollectorPage(): void {
    const pageIds = this.collectorPageItems().filter((c) => c.is_active).map((c) => c.id);
    this.selectedCollectorIds.update((ids) => [...new Set([...ids, ...pageIds])]);
  }

  // --- Agregar usuarios existentes al equipo ---
  showAddExisting = signal(false);
  candidates = signal<CollectorCandidate[]>([]);
  candidateSearch = signal('');
  selectedCandidateIds = signal<number[]>([]);
  private candidateSearchTimer: ReturnType<typeof setTimeout> | null = null;

  toggleAddExisting(): void {
    this.showAddExisting.update((open) => !open);
    if (this.showAddExisting()) this.loadCandidates();
  }

  private loadCandidates(): void {
    const project = this.selectedProject();
    if (!project) return;
    this.projectService.getCollectorCandidates(project.id, this.candidateSearch()).subscribe({
      next: (users) => this.candidates.set(users),
      error: () => this.notify.error(this.translate.instant('projects.page.msg.searchFailed')),
    });
  }

  onCandidateSearch(event: Event): void {
    this.candidateSearch.set((event.target as HTMLInputElement).value);
    if (this.candidateSearchTimer) clearTimeout(this.candidateSearchTimer);
    this.candidateSearchTimer = setTimeout(() => this.loadCandidates(), 300);
  }

  toggleCandidate(id: number): void {
    this.selectedCandidateIds.update((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  }

  addExistingCollectors(): void {
    const project = this.selectedProject();
    const ids = this.selectedCandidateIds();
    if (!project || !ids.length) return;
    this.collectorBusy.set(true);
    this.projectService.attachCollectors(project.id, ids).subscribe({
      next: (result) => {
        this.collectorBusy.set(false);
        this.selectedCandidateIds.set([]);
        this.loadCandidates();
        this.loadCollectors(project.id);
        this.notify.success(this.translate.instant('projects.page.msg.added', { count: result.added }));
      },
      error: (error) => {
        this.collectorBusy.set(false);
        this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.addFailed'));
      },
    });
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  downloadCollectorTemplate(): void {
    const project = this.selectedProject();
    if (!project) return;
    this.projectService.getCollectorTemplate(project.id).subscribe({
      next: (blob) => this.downloadBlob(blob, 'plantilla-encuestadores.xlsx'),
      error: () => this.notify.error(this.translate.instant('projects.page.msg.templateFailed')),
    });
  }

  chooseCollectorFile(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    const project = this.selectedProject();
    if (!file || !project) return;
    this.collectorFile.set(file);
    this.collectorPreview.set([]);
    this.collectorCredentials.set([]);
    this.collectorBusy.set(true);
    this.projectService.importCollectors(project.id, file, true).subscribe({
      next: (result) => {
        this.collectorPreview.set(result.rows ?? []);
        this.collectorPreviewValid.set(!!result.valid);
        this.collectorBusy.set(false);
      },
      error: (error) => {
        this.collectorBusy.set(false);
        this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.readFailed'));
      },
    });
    (event.target as HTMLInputElement).value = '';
  }

  confirmCollectorImport(): void {
    const project = this.selectedProject();
    const file = this.collectorFile();
    if (!project || !file || !this.collectorPreviewValid()) return;
    this.collectorBusy.set(true);
    this.projectService.importCollectors(project.id, file, false).subscribe({
      next: (result) => {
        this.collectorBusy.set(false);
        this.collectorCredentials.set(result.credentials ?? []);
        this.collectorPreview.set([]);
        this.collectorFile.set(null);
        this.loadCollectors(project.id);
        this.loadAllEnumerators(project.id);
        const invited = result.invited?.length ?? 0;
        this.notify.success(this.translate.instant('projects.page.msg.imported', { count: result.imported })
          + (invited ? ' ' + this.translate.instant('projects.page.msg.invited', { count: invited }) : ''));
      },
      error: (error) => {
        this.collectorBusy.set(false);
        this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.importFailed'));
      },
    });
  }

  downloadCollectorCredentials(): void {
    const rows = [['Nombre', 'Correo', 'Contrasena temporal'], ...this.collectorCredentials().map((item) => [item.name, item.email, item.password])];
    const csv = '\uFEFF' + rows.map((row) => row.map((value) => {
      const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
      return `"${safe.replaceAll('"', '""')}"`;
    }).join(',')).join('\r\n');
    this.downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'credenciales-encuestadores.csv');
    this.collectorCredentials.set([]);
  }

  toggleCollectorSelection(id: number): void {
    this.selectedCollectorIds.update((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  }

  toggleCollectorFormSelection(id: string): void {
    this.selectedCollectorFormIds.update((ids) => ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
  }

  saveCollector(collector: ProjectCollector, name: string, email: string, cedula: string): void {
    const project = this.selectedProject();
    if (!project) return;
    this.projectService.updateCollector(project.id, collector.id, { name: name.trim(), email: email.trim(), cedula: cedula.trim() }).subscribe({
      next: () => { this.editingCollectorId.set(null); this.loadCollectors(project.id); this.notify.success(this.translate.instant('projects.page.msg.collectorUpdated')); },
      error: (error) => this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.updateFailed')),
    });
  }

  setCollectorActive(collector: ProjectCollector, active: boolean): void {
    const project = this.selectedProject();
    if (!project) return;
    this.projectService.updateCollector(project.id, collector.id, { is_active: active }).subscribe({
      next: () => { this.selectedCollectorIds.update((ids) => ids.filter((id) => id !== collector.id)); this.loadCollectors(project.id); },
      error: (error) => this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.statusFailed')),
    });
  }

  async removeCollector(collector: ProjectCollector): Promise<void> {
    const project = this.selectedProject();
    if (!project) return;
    const accepted = await this.notify.confirm({
      title: this.translate.instant('projects.page.msg.removeCollectorTitle'),
      message: this.translate.instant('projects.page.msg.removeCollectorMessage', { name: collector.name }),
      confirmText: this.translate.instant('projects.page.collectors.remove'),
      tone: 'danger',
    });
    if (!accepted) return;
    this.projectService.removeCollector(project.id, collector.id).subscribe({
      next: () => { this.selectedCollectorIds.update((ids) => ids.filter((id) => id !== collector.id)); this.loadCollectors(project.id); this.selectProject(project); },
      error: (error) => this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.removeFailed')),
    });
  }

  assignCollectorForms(): void {
    const project = this.selectedProject();
    if (!project) return;
    this.collectorBusy.set(true);
    this.projectService.assignCollectorForms(project.id, this.selectedCollectorIds(), this.selectedCollectorFormIds()).subscribe({
      next: (result) => { this.collectorBusy.set(false); this.loadCollectors(project.id); this.selectProject(project); this.notify.success(this.translate.instant('projects.page.msg.assigned', { count: result.assigned })); },
      error: (error) => { this.collectorBusy.set(false); this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.assignFailed')); },
    });
  }

  /** Clic en la lista: despliega el proyecto o lo pliega si ya estaba abierto. */
  toggleProject(project: Project): void {
    if (this.selectedProject()?.id !== project.id) {
      this.selectProject(project);
      return;
    }
    this.cancelZoneForm();
    this.selectedProject.set(null);
  }

  selectProject(project: Project): void {
    const changedProject = this.selectedProject()?.id !== project.id;
    this.collectorFile.set(null);
    this.collectorPreview.set([]);
    if (changedProject) this.collectorCredentials.set([]);
    this.selectedCollectorIds.set([]);
    this.selectedCollectorFormIds.set([]);
    if (changedProject) {
      this.collectorPageNumber = 1;
      this.collectorSearch.set('');
      this.showAddExisting.set(false);
      this.selectedCandidateIds.set([]);
      this.cancelZoneForm();
    }
    this.projectService.getProject(project.id).subscribe({
      next: (detail) => {
        this.selectedProject.set(detail);
        // Al plegarse el proyecto anterior la fila puede quedar fuera de la pantalla.
        if (changedProject) setTimeout(() => document.getElementById(`project-row-${detail.id}`)?.scrollIntoView({ block: 'nearest' }));
        if (this.canAssignMembers() || this.authService.isSupervisor()) this.loadCollectors(detail.id);
        else this.collectors.set([]);
        this.loadAllEnumerators(detail.id);
        this.loadTechnicalSheet(detail.id);
        const firstForm = detail.forms?.find((form) => form.id === this.selectedFormId()) ?? detail.forms?.[0];
        this.selectForm(firstForm?.id ?? null);
      },
      error: () => this.notify.error(this.translate.instant('projects.errors.loadProject')),
    });
  }

  selectForm(formId: string | null): void {
    this.selectedFormId.set(formId);
    this.randomPreview.set(null);
    this.zones.set([]);
    if (!formId) return;
    const project = this.selectedProject();
    if (project) this.loadZones(project.id);
  }

  previewRandomAssignment(): void {
    const project = this.selectedProject();
    const formId = this.selectedFormId();
    if (!project || !formId) return;
    const count = this.randomCount();
    if (count === null) return;
    this.projectService.randomAssignZones(project.id, formId, count, null, true).subscribe({
      next: (result) => this.randomPreview.set(result),
      error: (err) => this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.previewFailed')),
    });
  }

  setRandomCount(value: string): void {
    const count = value === '' ? null : Number(value);
    this.randomCount.set(count !== null && Number.isFinite(count) ? Math.trunc(count) : null);
    this.randomPreview.set(null);
  }

  randomNames(preview: RandomAssignment, zoneId: string): string {
    const names = new Map(preview.users.map((user) => [user.id, user.name]));
    return (preview.assignments[zoneId] ?? []).map((id) => names.get(id) ?? `#${id}`).join(', ');
  }

  confirmRandomAssignment(): void {
    const project = this.selectedProject();
    const formId = this.selectedFormId();
    const preview = this.randomPreview();
    if (!project || !formId || !preview) return;
    this.projectService.randomAssignZones(project.id, formId, preview.users.length, preview.seed, false, preview.users.map((user) => user.id)).subscribe({
      next: () => { this.randomPreview.set(null); this.randomCount.set(null); this.loadZones(project.id); this.notify.success(this.translate.instant('projects.page.msg.assignmentConfirmed')); },
      error: (err) => {
        if (err?.status === 409) this.randomPreview.set(null);
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.confirmFailed'));
      },
    });
  }

  publishSelectedForm(): void {
    const formId = this.selectedFormId();
    const project = this.selectedProject();
    if (!formId || !project) return;
    this.formService.deployForm(formId).subscribe({
      next: () => { this.notify.success(this.translate.instant('projects.page.msg.published')); this.selectProject(project); },
      error: (err) => this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.publishFailed')),
    });
  }

  selectFormAndSheet(formId: string): void {
    this.selectForm(formId);
    this.selectedTabIndex = 0;
  }

  /** Ficha técnica única del proyecto. */
  loadTechnicalSheet(projectId: string): void {
    this.projectService.getProjectTechnicalSheet(projectId).subscribe({
      next: (sheet) => {
        this.technicalSheet.set(sheet);
        this.editingSheet.set(!sheet.id);
        if (sheet) {
          this.technicalSheetForm.patchValue({
            ...Object.fromEntries(METHODOLOGY_FIELDS.map((field) => [field, sheet[field] ?? ''])),
            start_date: sheet.start_date ?? '',
            end_date: sheet.end_date ?? '',
            target_sample_size: sheet.target_sample_size ?? null,
          });
        } else {
          this.technicalSheetForm.reset();
        }
      },
      error: () => {
        this.technicalSheet.set(null);
        this.editingSheet.set(true);
        this.technicalSheetForm.reset();
      },
    });
  }

  loadZones(projectId: string): void {
    this.projectService.getProjectZones(projectId, this.selectedFormId() ?? undefined).subscribe({
      next: (zones) => {
        this.zones.set(zones);
      },
      error: () => {
        this.zones.set([]);
      },
    });
  }

  saveProject(): void {
    if (this.projectForm.invalid || this.saving()) return;

    this.saving.set(true);
    const payload = {
      name: this.projectForm.value.name ?? '',
      description: this.projectForm.value.description ?? null,
      ...(this.canManageProjects() ? { leader_ids: this.projectForm.value.leader_ids ?? [] } : {}),
      ...(this.canAssignMembers() && this.editingProject() ? {
        delegate_ids: this.projectForm.value.delegate_ids ?? [],
        supervisor_ids: this.projectForm.value.supervisor_ids ?? [],
      } : {}),
    };
    const current = this.editingProject();
    const request = current
      ? this.projectService.updateProject(current.id, payload)
      : this.projectService.createProject(payload);

    request.subscribe({
      next: (project) => {
        this.notify.success(this.translate.instant(current ? 'projects.messages.updated' : 'projects.messages.created'));
        this.cancelEdit();
        this.loadProjects();
        this.selectProject(project);
        this.saving.set(false);
      },
      error: (error) => {
        this.notify.error(error?.error?.message || this.translate.instant('projects.errors.save'));
        this.saving.set(false);
      },
    });
  }

  saveTechnicalSheet(): void {
    const projectId = this.selectedProject()?.id;
    if (!projectId || this.savingSheet() || !this.editingSheet()) return;
    if (this.technicalSheetForm.invalid) {
      this.technicalSheetForm.markAllAsTouched();
      return;
    }

    this.savingSheet.set(true);
    const payload = {
      ...Object.fromEntries(METHODOLOGY_FIELDS.map((field) => [field, this.technicalSheetForm.value[field]?.trim() || null])),
      start_date: this.technicalSheetForm.value.start_date ?? null,
      end_date: this.technicalSheetForm.value.end_date ?? null,
      target_sample_size: this.technicalSheetForm.value.target_sample_size ?? null,
    };

    this.projectService.saveProjectTechnicalSheet(projectId, payload).subscribe({
      next: (sheet) => {
        this.technicalSheet.set(sheet);
        this.editingSheet.set(false);
        this.savingSheet.set(false);
        this.notify.success(this.translate.instant('projects.page.msg.sheetSaved'));
      },
      error: (err) => {
        this.savingSheet.set(false);
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.sheetSaveFailed'));
      },
    });
  }

  /** La ficha guardada tiene todo lo que el backend exige para validarla. */
  sheetReadyToValidate(): boolean {
    const sheet = this.technicalSheet();
    return !!sheet?.start_date && !!sheet.end_date && METHODOLOGY_FIELDS.every((field) => !!sheet[field]?.trim());
  }

  validateTechnicalSheet(): void {
    const projectId = this.selectedProject()?.id;
    if (!projectId || this.validatingSheet() || this.editingSheet()) return;

    this.validatingSheet.set(true);
    this.projectService.validateProjectTechnicalSheet(projectId).subscribe({
      next: (sheet) => {
        this.technicalSheet.set(sheet);
        this.validatingSheet.set(false);
        this.notify.success(this.translate.instant('projects.page.msg.sheetValidated'));
      },
      error: (err) => {
        this.validatingSheet.set(false);
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.sheetDatesRequired'));
      },
    });
  }

  /** Fechas en edición por formulario (aún sin guardar). */
  formPeriodDrafts = signal<Record<string, { start_date: string; end_date: string }>>({});
  savingFormPeriodId = signal<string | null>(null);

  private savedFormPeriod(form: Form): { start_date: string; end_date: string } {
    return { start_date: (form.start_date ?? '').slice(0, 10), end_date: (form.end_date ?? '').slice(0, 10) };
  }

  formPeriodValue(form: Form, field: 'start_date' | 'end_date'): string {
    return (this.formPeriodDrafts()[form.id] ?? this.savedFormPeriod(form))[field];
  }

  setFormPeriod(form: Form, field: 'start_date' | 'end_date', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    const current = this.formPeriodDrafts()[form.id] ?? this.savedFormPeriod(form);
    this.formPeriodDrafts.update((drafts) => ({ ...drafts, [form.id]: { ...current, [field]: value } }));
  }

  formPeriodDirty(form: Form): boolean {
    const draft = this.formPeriodDrafts()[form.id];
    const saved = this.savedFormPeriod(form);
    return !!draft && (draft.start_date !== saved.start_date || draft.end_date !== saved.end_date);
  }

  saveFormPeriod(form: Form): void {
    const draft = this.formPeriodDrafts()[form.id];
    const project = this.selectedProject();
    if (!draft || !project || this.savingFormPeriodId()) return;
    if (draft.start_date && draft.end_date && draft.end_date < draft.start_date) {
      this.notify.warning(this.translate.instant('projects.page.msg.endBeforeStart'));
      return;
    }
    this.savingFormPeriodId.set(form.id);
    this.formService.updateForm(form.id, { start_date: draft.start_date || null, end_date: draft.end_date || null }).subscribe({
      next: () => {
        this.savingFormPeriodId.set(null);
        this.formPeriodDrafts.update(({ [form.id]: _saved, ...rest }) => rest);
        this.notify.success(this.translate.instant('projects.page.msg.datesSaved', { title: form.title }));
        this.selectProject(project);
      },
      error: (err) => {
        this.savingFormPeriodId.set(null);
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.datesFailed'));
      },
    });
  }

  openCreateZoneForm(): void {
    this.editingZone.set(null);
    this.selectedEnumeratorIds.set([]);
    this.enumeratorSearchQuery.set('');
    this.zoneForm.reset({
      name: '',
      description: '',
      geofence_type: 'radius',
      target_lat: -0.95382,
      target_lng: -80.74561,
      radius_meters: 500,
      hierarchy_json: null,
      geometry_json: null,
      target_responses: null,
      assigned_count: null,
      supervisor_id: null,
    });
    this.showZoneForm.set(true);
  }

  editZone(zone: ProjectZone): void {
    this.editingZone.set(zone);
    const assignedIds = (zone.assigned_users ?? []).map((u) => u.id);
    this.selectedEnumeratorIds.set(assignedIds);
    this.enumeratorSearchQuery.set('');

    this.zoneForm.patchValue({
      name: zone.name,
      description: zone.description ?? '',
      geofence_type: zone.geofence_type ?? 'radius',
      target_lat: zone.target_lat ?? null,
      target_lng: zone.target_lng ?? null,
      radius_meters: zone.radius_meters ?? 500,
      hierarchy_json: zone.hierarchy_json ?? null,
      geometry_json: zone.geometry_json ?? null,
      target_responses: zone.target_responses ?? null,
      assigned_count: zone.assigned_count ?? (assignedIds.length || null),
      supervisor_id: zone.supervisor?.id ?? null,
    });

    this.showZoneForm.set(true);
  }

  cancelZoneForm(): void {
    this.showZoneForm.set(false);
    this.editingZone.set(null);
    this.selectedEnumeratorIds.set([]);
    this.enumeratorSearchQuery.set('');
  }

  /** Cuota de encuestadores escrita en la zona (null = sin límite). */
  private zoneEnumeratorQuota(): number | null {
    const quota = Number(this.zoneForm.value.assigned_count);
    return Number.isFinite(quota) && quota > 0 ? Math.floor(quota) : null;
  }

  /** Marca los encuestadores visibles (respeta la búsqueda) sin pasar de la cuota de la zona. */
  selectAllEnumerators(): void {
    const current = this.selectedEnumeratorIds();
    const visible = this.filteredEnumerators().map((u) => u.id).filter((id) => !current.includes(id));
    const quota = this.zoneEnumeratorQuota();
    const room = quota === null ? visible.length : Math.max(0, quota - current.length);
    this.selectedEnumeratorIds.set([...current, ...visible.slice(0, room)]);
    if (visible.length > room) {
      this.notify.info(this.translate.instant('projects.page.msg.quotaReached', { count: current.length + room }));
    }
  }

  clearSelectedEnumerators(): void {
    this.selectedEnumeratorIds.set([]);
  }

  onSearchEnumerator(event: Event): void {
    const val = (event.target as HTMLInputElement).value;
    this.enumeratorSearchQuery.set(val);
  }

  isEnumeratorSelected(userId: number): boolean {
    return this.selectedEnumeratorIds().includes(userId);
  }

  toggleEnumeratorSelection(userId: number, event?: Event): void {
    const current = this.selectedEnumeratorIds();
    if (current.includes(userId)) {
      this.selectedEnumeratorIds.set(current.filter((id) => id !== userId));
      return;
    }
    const quota = this.zoneEnumeratorQuota();
    if (quota !== null && current.length >= quota) {
      // Deshacer la marca del checkbox: la selección no cambió.
      if (event?.target instanceof HTMLInputElement) event.target.checked = false;
      this.notify.warning(this.translate.instant('projects.page.msg.quotaFull', { count: quota }));
      return;
    }
    this.selectedEnumeratorIds.set([...current, userId]);
  }

  /** Manzanas de la zona en edición (zonas antiguas guardaban solo `manzana`). */
  zoneManzanaCodes(): string[] {
    const hierarchy = this.zoneForm.value.hierarchy_json as { manzana?: string; manzanas?: string[] } | null | undefined;
    if (this.zoneForm.value.geofence_type !== 'manzana_polygon' || !hierarchy) return [];
    if (Array.isArray(hierarchy.manzanas) && hierarchy.manzanas.length) return hierarchy.manzanas;
    return hierarchy.manzana ? [hierarchy.manzana] : [];
  }

  manzanaCount(zone: { hierarchy_json?: { manzana?: string; manzanas?: string[] } | null }): number {
    const hierarchy = zone.hierarchy_json;
    if (Array.isArray(hierarchy?.manzanas) && hierarchy.manzanas.length) return hierarchy.manzanas.length;
    return hierarchy?.manzana ? 1 : 0;
  }

  onGeofenceChange(event: GeofenceSelectionEvent): void {
    const isManzana = event.properties?.['geofence_type'] === 'manzana_polygon';
    this.zoneForm.patchValue({
      geofence_type: isManzana ? 'manzana_polygon' : 'radius',
      target_lat: event.target_lat,
      target_lng: event.target_lng,
      radius_meters: event.radius_meters || 500,
      hierarchy_json: event.hierarchy ?? null,
      geometry_json: event.properties?.['polygon_geometry'] ?? null,
    });
  }

  saveZone(): void {
    const project = this.selectedProject();
    const formId = this.selectedFormId();
    if (!project || !formId || this.zoneForm.invalid || this.savingZone()) return;

    this.savingZone.set(true);
    const val = this.zoneForm.value;
    const payload: ProjectZonePayload = {
      form_id: formId,
      name: val.name ?? '',
      description: val.description ?? null,
      geofence_type: val.geofence_type ?? 'radius',
      target_lat: val.target_lat ?? null,
      target_lng: val.target_lng ?? null,
      radius_meters: val.radius_meters ?? 500,
      hierarchy_json: val.hierarchy_json ?? null,
      geometry_json: val.geometry_json ?? null,
      target_responses: val.target_responses ?? null,
      assigned_count: val.assigned_count ?? (this.selectedEnumeratorIds().length || null),
      assigned_user_ids: this.selectedEnumeratorIds(),
      supervisor_id: val.supervisor_id ?? null,
    };

    const currentZone = this.editingZone();
    const req: Observable<unknown> = currentZone && !this.canLeadSelectedProject()
      ? this.projectService.bulkAssignZones(project.id, [{ zone_id: currentZone.id!, user_ids: this.selectedEnumeratorIds() }])
      : currentZone
      ? this.projectService.updateProjectZone(project.id, currentZone.id!, payload)
      : this.projectService.createProjectZone(project.id, payload);

    req.subscribe({
      next: () => {
        this.savingZone.set(false);
        this.notify.success(this.translate.instant(currentZone ? 'projects.page.msg.zoneUpdated' : 'projects.page.msg.zoneCreated'));
        this.cancelZoneForm();
        this.loadZones(project.id);
      },
      error: (err) => {
        this.savingZone.set(false);
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.zoneSaveFailed'));
      },
    });
  }

  async deleteZone(zone: ProjectZone): Promise<void> {
    const project = this.selectedProject();
    if (!project || !zone.id) return;

    const confirmed = await this.notify.confirm({
      title: this.translate.instant('projects.page.msg.deleteZone'),
      message: this.translate.instant('projects.page.msg.deleteZoneMessage', { name: zone.name }),
      confirmText: this.translate.instant('projects.page.msg.deleteZone'),
      tone: 'danger',
    });
    if (!confirmed) return;

    this.projectService.deleteProjectZone(project.id, zone.id).subscribe({
      next: () => {
        this.notify.success(this.translate.instant('projects.page.msg.zoneDeleted'));
        this.loadZones(project.id);
      },
      error: (err) => {
        this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.zoneDeleteFailed'));
      },
    });
  }

  /** Abre el panel en modo creación (mismo panel que la edición). */
  openCreateProject(): void {
    this.editTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.editingProject.set(null);
    this.creatingProject.set(true);
    this.projectForm.reset({ name: '', description: '', leader_ids: [], delegate_ids: [], supervisor_ids: [] });
    this.revealProjectEditor();
  }

  editProject(project: Project): void {
    // Se recuerda el botón que abrió la edición para devolverle el foco al cerrar.
    this.editTrigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.creatingProject.set(false);
    this.editingProject.set(project);
    this.projectForm.reset({
      name: project.name,
      description: project.description ?? '',
      leader_ids: (project.leaders ?? []).map((leader) => leader.id),
      delegate_ids: (project.delegates ?? []).map((user) => user.id),
      supervisor_ids: (project.supervisors ?? []).map((user) => user.id),
    });
    this.revealProjectEditor();
  }

  /** El panel está arriba de la página: se lleva al usuario hasta él y al campo Nombre. */
  private revealProjectEditor(): void {
    setTimeout(() => {
      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      this.projectEditor()?.nativeElement.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
      this.projectNameInput()?.nativeElement.focus({ preventScroll: true });
    });
  }

  cancelEdit(): void {
    this.editingProject.set(null);
    this.creatingProject.set(false);
    this.projectForm.reset({
      name: '',
      description: '',
      leader_ids: [],
      delegate_ids: [],
      supervisor_ids: [],
    });
    // Vuelve al punto de la página desde donde se abrió la edición.
    const trigger = this.editTrigger;
    this.editTrigger = null;
    if (trigger?.isConnected) setTimeout(() => trigger.focus());
  }

  /** Bloques de responsables del editor, según lo que puede asignar quien edita. */
  readonly memberSlots = computed<MemberSlot[]>(() => {
    const creating = this.creatingProject();
    const project = this.editingProject() ?? (creating ? ({} as Partial<Project>) : null);
    if (!project) return [];
    const withCurrent = (options: EditorPerson[], current: EditorPerson[] | undefined) => {
      const ids = new Set(options.map((person) => person.id));
      return [...options, ...(current ?? []).filter((person) => !ids.has(person.id))];
    };
    this.language.loadedLang(); // recalcula los textos al cambiar de idioma
    const t = (key: string) => this.translate.instant(key);
    const slots: MemberSlot[] = [];
    if (this.canManageProjects()) {
      slots.push({
        key: 'leader_ids', label: t('projects.page.msg.slots.leader'), noun: t('projects.page.msg.slots.leaderNoun'),
        help: t('projects.page.msg.slots.leaderHelp'),
        empty: t('projects.page.msg.slots.leaderEmpty'),
        options: withCurrent(this.projectLeaders() as EditorPerson[], project.leaders as EditorPerson[] | undefined),
      });
    }
    // Delegados y supervisores dependen de los usuarios asignables del proyecto: solo al editar.
    if (!creating && this.canAssignMembers()) {
      slots.push({
        key: 'delegate_ids', label: t('projects.page.msg.slots.delegates'), noun: t('projects.page.msg.slots.delegateNoun'),
        help: t('projects.page.msg.slots.delegatesHelp'),
        empty: t('projects.page.msg.slots.delegatesEmpty'),
        options: withCurrent(this.assignableUsers().filter((user) => user.rol === 'PROJECT') as EditorPerson[], project.delegates as EditorPerson[] | undefined),
      });
      slots.push({
        key: 'supervisor_ids', label: t('projects.page.msg.slots.supervisors'), noun: t('projects.page.msg.slots.supervisorNoun'),
        help: t('projects.page.msg.slots.supervisorsHelp'),
        empty: t('projects.page.msg.slots.supervisorsEmpty'),
        options: withCurrent(this.assignableUsers().filter((user) => user.rol === 'SUPERVISOR') as EditorPerson[], project.supervisors as EditorPerson[] | undefined),
      });
    }
    return slots;
  });

  /** Personas elegidas en un bloque, en el orden en que se seleccionaron. */
  selectedPeople(key: MemberSlot['key'], options: EditorPerson[]): EditorPerson[] {
    const ids: number[] = this.projectForm.controls[key].value ?? [];
    return ids.map((id) => options.find((person) => person.id === id)).filter((person): person is EditorPerson => !!person);
  }

  selectionSummary(key: MemberSlot['key']): string {
    const count = (this.projectForm.controls[key].value ?? []).length;
    return count === 0 ? '' : this.translate.instant(count === 1 ? 'projects.page.msg.selectedOne' : 'projects.page.msg.selectedMany', { count });
  }

  removeMember(key: MemberSlot['key'], id: number): void {
    const control = this.projectForm.controls[key];
    control.setValue((control.value ?? []).filter((value: number) => value !== id));
    control.markAsDirty();
  }

  canCreateFormsInProject(project: Project): boolean {
    const id = this.authService.user()?.id;
    return this.authService.isAdmin() || !!project.leaders?.some((user) => user.id === id)
      || !!project.delegates?.some((user) => user.id === id);
  }

  openNewFormModal(project: Project): void {
    this.newFormProjectId.set(project.id);
    this.newFormProjectName.set(project.name);
    this.newFormForm.reset({
      title: '',
      description: '',
      start_date: '',
      end_date: '',
      require_consent: true,
      consent_text:
        'Buenos días/tardes. Somos de la Universidad Laica Eloy Alfaro de Manabí (ULEAM). Estamos realizando una investigación académica y comunitaria. Su participación es completamente voluntaria y sus respuestas serán tratadas de manera anónima y confidencial. ¿Acepta participar en esta encuesta?',
    });
    this.showNewFormModal.set(true);
  }

  closeNewFormModal(): void {
    this.showNewFormModal.set(false);
  }

  submitNewForm(): void {
    if (this.newFormForm.invalid) {
      this.newFormForm.markAllAsTouched();
      return;
    }
    const projectId = this.newFormProjectId();
    if (!projectId) return;

    const raw = this.newFormForm.getRawValue();

    if (raw.start_date && raw.end_date && raw.start_date > raw.end_date) {
      this.notify.warning(this.translate.instant('projects.page.msg.endBeforeStart'));
      return;
    }

    this.savingNewForm.set(true);
    this.formService
      .createForm({
        title: (raw.title || '').trim(),
        description: (raw.description || '').trim() || undefined,
        project_id: projectId,
        step_by_step: true,
        start_date: raw.start_date || null,
        end_date: raw.end_date || null,
        require_consent: true,
        consent_text: (raw.consent_text || '').trim(),
      })
      .subscribe({
        next: (createdForm) => {
          this.savingNewForm.set(false);
          this.showNewFormModal.set(false);
          this.notify.success(this.technicalSheet()?.status === 'VALIDATED'
              ? this.translate.instant('projects.page.msg.formCreated')
              : this.translate.instant('projects.page.msg.formCreatedNeedsSheet'));
          this.selectedFormId.set(createdForm.id);
          this.selectedTabIndex = 0;
          const project = this.selectedProject();
          if (project) this.selectProject(project);
        },
        error: (err) => {
          this.savingNewForm.set(false);
          this.notify.error(err?.error?.message || this.translate.instant('projects.page.msg.formCreateFailed'));
        },
      });
  }

  async deleteProject(project: Project): Promise<void> {
    if (!this.canDeleteProjects()) {
      return;
    }

    const confirmed = await this.notify.confirm({
      title: this.translate.instant('projects.page.msg.deleteProject'),
      message: this.translate.instant('projects.page.msg.deleteProjectMessage', { name: project.name }),
      confirmText: this.translate.instant('projects.page.msg.deleteProject'),
      tone: 'danger',
    });
    if (!confirmed) {
      return;
    }

    this.projectService.deleteProject(project.id).subscribe({
      next: () => {
        this.notify.success(this.translate.instant('projects.page.msg.projectDeleted'));

        if (this.selectedProject()?.id === project.id) {
          this.selectedProject.set(null);
        }

        this.cancelEdit();
        this.loadProjects();
      },
      error: (error) => {
        this.notify.error(error?.error?.message || this.translate.instant('projects.page.msg.projectDeleteFailed'));
      },
    });
  }

  formStateLabel(state: string): string {
    const labels: Record<string, string> = {
      DRAFT: this.translate.instant('projects.formStates.DRAFT'),
      DEPLOYED: this.translate.instant('projects.formStates.DEPLOYED'),
      ARCHIVED: this.translate.instant('projects.formStates.ARCHIVED'),
    };

    return labels[state] ?? state;
  }
}
