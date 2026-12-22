import { Injectable, computed, inject, signal } from '@angular/core';
import { AuthService } from '@core/services/auth.service';
import { Form, FormService, FormShare, ShareCredential } from '@core/services/form.service';
import { User } from '@core/models/user/user.interface';
import { UserService } from '@core/services/user.service';
import { NotificationService } from '@core/services/notification.service';
import { TranslateService } from '@ngx-translate/core';
import { firstValueFrom } from 'rxjs';

export type FormTab = 'DRAFT' | 'DEPLOYED' | 'ARCHIVED';

export interface ProjectFormGroup {
  projectId: string | null;
  projectName: string;
  forms: Form[];
}

function normalizeText(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}


@Injectable()
export class FormDashboardViewModel {
  private formService = inject(FormService);
  private authService = inject(AuthService);
  private userService = inject(UserService);
  private notify = inject(NotificationService);
  private translate = inject(TranslateService);

  activeTab = signal<FormTab>('DRAFT');
  searchQuery = signal('');
  selectedProjectCategory = signal<string>('ALL');
  myForms = signal<Form[]>([]);
  sharedForms = signal<Form[]>([]);
  isLoading = signal(false);
  errorMessage = signal('');
  actionLoading = signal<string | null>(null);

  /** Proyectos de los formularios visibles, con cuántos formularios tiene cada uno (orden alfabético). */
  projectCategories = computed(() => {
    const all = [...this.myForms(), ...this.sharedForms()];
    const map = new Map<string, { id: string; name: string; count: number }>();
    for (const f of all) {
      const pId = f.project?.id || f.project_id || null;
      if (!pId) continue;
      const entry = map.get(pId) ?? { id: pId, name: f.project?.name || this.translate.instant('forms.dashboard.noProject'), count: 0 };
      entry.count++;
      map.set(pId, entry);
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
  });

  /** Nombre del proyecto elegido en el filtro (los textos "todos" y "sin proyecto" se traducen en la plantilla). */
  selectedProjectLabel = computed(() =>
    this.projectCategories().find((project) => project.id === this.selectedProjectCategory())?.name ?? '');

  /** Formularios sin proyecto: la opción "Sin proyecto" solo aparece si hay alguno. */
  unassignedCount = computed(() =>
    [...this.myForms(), ...this.sharedForms()].filter((f) => !f.project_id && !f.project?.id).length);

  shareModalOpen = signal(false);
  shareFormId = signal<string | null>(null);
  shareEmail = signal('');
  shareRole = signal<'PROJECT' | 'RECOLECTOR'>('RECOLECTOR');
  shareTarget = signal<number | null>(null);
  shareError = signal('');
  shares = signal<FormShare[]>([]);
  loadingShares = signal(false);
  addingShare = signal(false);
  matchedUser = signal<User | null>(null);
  lookingUpUser = signal(false);
  editingShareId = signal<string | null>(null);
  editTargetValue = signal<number | null>(null);
  savingTarget = signal(false);
  /** Una persona o varias desde Excel. */
  shareMode = signal<'single' | 'bulk'>('single');
  /** Datos para crear la cuenta cuando el correo no está registrado. */
  shareName = signal('');
  shareCedula = signal('');
  shareNotice = signal('');
  shareCredentials = signal<ShareCredential[]>([]);
  /** El correo es válido y no corresponde a ninguna cuenta: se piden nombres y cédula para crearla. */
  needsNewAccount = computed(() => !this.lookingUpUser() && !this.matchedUser()
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.shareEmail().trim()));

  linkModalOpen = signal(false);
  linkUrl = signal('');
  linkAvailableFrom = signal<string | null>(null);

  private usersCache: User[] | null = null;
  private lookupTimer: ReturnType<typeof setTimeout> | null = null;

  allForms = computed(() => {
    const map = new Map<string, Form>();
    for (const f of this.myForms()) {
      map.set(f.id, f);
    }
    for (const f of this.sharedForms()) {
      if (!map.has(f.id)) {
        map.set(f.id, f);
      }
    }
    return Array.from(map.values());
  });

  filteredForms = computed(() => {
    const rawQuery = this.searchQuery();
    const query = normalizeText(rawQuery);
    const tab = this.activeTab();
    const selectedCategory = this.selectedProjectCategory();
    const all = this.allForms();

    let byState = all.filter((f) => f.state === tab);

    if (selectedCategory !== 'ALL') {
      if (selectedCategory === 'UNASSIGNED') {
        byState = byState.filter((f) => !f.project_id && !f.project?.id);
      } else {
        byState = byState.filter((f) => (f.project?.id || f.project_id) === selectedCategory);
      }
    }

    if (!query) return byState;

    return byState.filter((f) => {
      const title = normalizeText(f.title);
      const desc = normalizeText(f.description);
      const projName = normalizeText(f.project?.name);
      const ownerName = normalizeText(f.owner?.name);
      const ownerEmail = normalizeText(f.owner?.email);

      return (
        title.includes(query) ||
        desc.includes(query) ||
        projName.includes(query) ||
        ownerName.includes(query) ||
        ownerEmail.includes(query)
      );
    });
  });

  archivedFormsByProject = computed<ProjectFormGroup[]>(() => {
    const archived = this.filteredForms();
    if (this.activeTab() !== 'ARCHIVED') return [];

    const map = new Map<string, { id: string | null; name: string; forms: Form[] }>();

    for (const form of archived) {
      const pId = form.project?.id || form.project_id || null;
      const pName = form.project?.name || this.translate.instant('forms.dashboard.noProject');
      const key = pId ?? 'unassigned';

      if (!map.has(key)) {
        map.set(key, { id: pId, name: pName, forms: [] });
      }
      map.get(key)!.forms.push(form);
    }

    return Array.from(map.values()).map((group) => ({
      projectId: group.id,
      projectName: group.name,
      forms: group.forms,
    }));
  });

  tabCounts = computed(() => {
    const all = this.allForms();
    return {
      DRAFT: all.filter((f) => f.state === 'DRAFT').length,
      DEPLOYED: all.filter((f) => f.state === 'DEPLOYED').length,
      ARCHIVED: all.filter((f) => f.state === 'ARCHIVED').length,
    };
  });

  onSearchInput(event: Event): void {
    const value = (event.target as HTMLInputElement)?.value ?? '';
    this.searchQuery.set(value);
  }



  async loadForms(): Promise<void> {
    this.isLoading.set(true);
    this.errorMessage.set('');

    try {
      const data = await firstValueFrom(this.formService.getForms());
      this.myForms.set(data.my_forms);
      this.sharedForms.set(data.shared_forms);
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.load'));
    } finally {
      this.isLoading.set(false);
    }
  }

  setTab(tab: FormTab): void {
    this.activeTab.set(tab);
  }

  canCreateForms(): boolean {
    return this.authService.isAdmin() || this.authService.isProjectLeader();
  }

  canManageForm(_form: Form): boolean {
    return this.authService.isAdmin() || this.authService.isProjectLeader();
  }

  canEditForm(form: Form): boolean {
    return this.canManageForm(form) || (this.authService.isRecolector() && form.access_role === 'PROJECT');
  }

  canViewResults(): boolean {
    return this.authService.isAdmin() || this.authService.isProjectLeader();
  }

  async deployForm(id: string): Promise<void> {
    this.actionLoading.set(id);
    try {
      await firstValueFrom(this.formService.deployForm(id));
      await this.loadForms();
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.deploy'));
    } finally {
      this.actionLoading.set(null);
    }
  }

  async archiveForm(id: string): Promise<void> {
    this.actionLoading.set(id);
    try {
      await firstValueFrom(this.formService.archiveForm(id));
      await this.loadForms();
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.archive'));
    } finally {
      this.actionLoading.set(null);
    }
  }

  /** Archivado sin respuestas → borrador editable (con respuestas, el servidor pide clonarlo). */
  async returnToDraft(form: Form): Promise<void> {
    const confirmed = await this.notify.confirm({
      title: this.translate.instant('forms.dashboard.actions.returnToDraft'),
      message: this.translate.instant('forms.dashboard.returnToDraftWarning', { title: form.title }),
      confirmText: this.translate.instant('forms.dashboard.actions.returnToDraft'),
    });
    if (!confirmed) return;

    this.actionLoading.set(form.id);
    try {
      await firstValueFrom(this.formService.returnToDraft(form.id));
      this.activeTab.set('DRAFT');
      await this.loadForms();
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.returnToDraft'));
    } finally {
      this.actionLoading.set(null);
    }
  }

  async deleteForm(form: Form): Promise<void> {
    const confirmed = await this.notify.confirm({
      title: this.translate.instant('forms.dashboard.deleteTitle'),
      message: this.translate.instant('forms.dashboard.deletePermanentWarning', { title: form.title }),
      confirmText: this.translate.instant('dataCenter.purge'),
      tone: 'danger',
    });

    if (!confirmed) {
      return;
    }

    this.actionLoading.set(form.id);
    try {
      await firstValueFrom(this.formService.deleteForm(form.id));
      await this.loadForms();
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.delete'));
    } finally {
      this.actionLoading.set(null);
    }
  }

  async cloneForm(form: Form): Promise<void> {
    this.actionLoading.set(form.id);
    try {
      await firstValueFrom(this.formService.cloneForm(form.id));
      this.activeTab.set('DRAFT');
      await this.loadForms();
    } catch (error: any) {
      this.errorMessage.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.clone'));
    } finally {
      this.actionLoading.set(null);
    }
  }

  openShareModal(formId: string): void {
    this.shareFormId.set(formId);
    this.shareEmail.set('');
    this.shareRole.set('RECOLECTOR');
    this.shareTarget.set(null);
    this.shareError.set('');
    this.matchedUser.set(null);
    this.editingShareId.set(null);
    this.resetShareExtras();
    this.shareModalOpen.set(true);
    void this.loadShares(formId);
  }

  closeShareModal(): void {
    this.shareModalOpen.set(false);
    this.shareFormId.set(null);
    this.shares.set([]);
    this.shareError.set('');
    this.matchedUser.set(null);
    this.resetShareExtras();
    this.clearLookupTimer();
  }

  private resetShareExtras(): void {
    this.shareMode.set('single');
    this.shareName.set('');
    this.shareCedula.set('');
    this.shareNotice.set('');
    this.shareCredentials.set([]);
  }

  setShareMode(mode: 'single' | 'bulk'): void {
    this.shareMode.set(mode);
    this.shareError.set('');
    this.shareNotice.set('');
  }

  /** Importación masiva (componente hijo): limpiar avisos al empezar y mostrar el resultado al terminar. */
  onBulkStarted(): void {
    this.shareError.set('');
    this.shareNotice.set('');
    this.shareCredentials.set([]);
  }

  onBulkImported(result: { notice: string; credentials: ShareCredential[] }): void {
    this.usersCache = null;
    this.shareNotice.set(result.notice);
    this.shareCredentials.set(result.credentials);
    const formId = this.shareFormId();
    if (formId) void this.loadShares(formId);
  }

  /** Las contraseñas temporales se muestran una sola vez. */
  takeShareCredentials(): ShareCredential[] {
    const credentials = this.shareCredentials();
    this.shareCredentials.set([]);
    return credentials;
  }

  async loadShares(formId: string): Promise<void> {
    this.loadingShares.set(true);
    try {
      const data = await firstValueFrom(this.formService.getShares(formId));
      this.shares.set(data);
    } catch {
      this.shares.set([]);
    } finally {
      this.loadingShares.set(false);
    }
  }

  setShareRole(role: 'PROJECT' | 'RECOLECTOR'): void {
    this.shareRole.set(role);
    if (role === 'PROJECT') {
      this.shareTarget.set(null);
    }
  }

  setShareTargetFromInput(value: string | number | null): void {
    const parsed = Number(value);
    this.shareTarget.set(Number.isInteger(parsed) && parsed > 0 ? parsed : null);
  }

  lookupUser(): void {
    const email = this.shareEmail().trim().toLowerCase();
    this.clearLookupTimer();

    if (email.length < 3) {
      this.matchedUser.set(null);
      this.lookingUpUser.set(false);
      return;
    }

    this.lookingUpUser.set(true);
    this.lookupTimer = setTimeout(() => {
      void this.resolveUserLookup(email);
    }, 250);
  }

  private async resolveUserLookup(email: string): Promise<void> {
    try {
      const users = await this.getCachedUsers();
      this.matchedUser.set(users.find((user) => user.email.toLowerCase() === email) ?? null);
    } catch {
      this.matchedUser.set(null);
    } finally {
      this.lookingUpUser.set(false);
    }
  }

  private async getCachedUsers(): Promise<User[]> {
    if (this.usersCache) return this.usersCache;

    const response = await firstValueFrom(this.userService.getUsers(100, 1));
    this.usersCache = response.data;
    return this.usersCache;
  }

  async submitShare(): Promise<void> {
    const formId = this.shareFormId();
    if (!formId || !this.shareEmail().trim()) {
      this.shareError.set(this.translate.instant('forms.dashboard.errors.shareEmail'));
      return;
    }

    const creating = this.needsNewAccount();
    if (creating && (!this.shareName().trim() || !/^\d{10}$/.test(this.shareCedula().trim()))) {
      this.shareError.set(this.translate.instant('forms.builder.page.share.newAccountRequired'));
      return;
    }

    this.addingShare.set(true);
    this.shareError.set('');
    this.shareNotice.set('');
    this.shareCredentials.set([]);
    try {
      const email = this.shareEmail().trim();
      // «Respuestas objetivo» es opcional: null = sin límite.
      const result = await firstValueFrom(
        this.formService.createShare(formId, {
          email,
          role: this.shareRole(),
          target_responses: this.shareRole() === 'RECOLECTOR' ? this.shareTarget() : null,
          ...(creating ? { name: this.shareName().trim(), cedula: this.shareCedula().trim() } : {}),
        }),
      );
      this.shareEmail.set('');
      this.shareName.set('');
      this.shareCedula.set('');
      this.shareRole.set('RECOLECTOR');
      this.shareTarget.set(null);
      this.matchedUser.set(null);
      if (result.account_created) {
        this.usersCache = null;
        this.shareCredentials.set(result.credentials ?? []);
        this.shareNotice.set(this.translate.instant(
          result.invited ? 'forms.builder.page.share.createdInvited' : 'forms.builder.page.share.createdOnly', { email }));
      } else {
        this.shareNotice.set(this.translate.instant('forms.builder.page.share.assignedOne', { email }));
      }
      await this.loadShares(formId);
    } catch (error: any) {
      this.shareError.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.share'));
    } finally {
      this.addingShare.set(false);
    }
  }

  async removeShare(shareId: string): Promise<void> {
    const formId = this.shareFormId();
    if (!formId) return;

    try {
      await firstValueFrom(this.formService.deleteShare(formId, shareId));
      await this.loadShares(formId);
    } catch (error: any) {
      this.shareError.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.removeShare'));
    }
  }

  startEditTarget(share: FormShare): void {
    if (share.role !== 'RECOLECTOR') return;
    this.editingShareId.set(share.id);
    this.editTargetValue.set(share.target_responses ?? null);
  }

  cancelEditTarget(): void {
    this.editingShareId.set(null);
    this.editTargetValue.set(null);
  }

  setEditTargetFromInput(value: string | number | null): void {
    const parsed = Number(value);
    this.editTargetValue.set(Number.isInteger(parsed) && parsed > 0 ? parsed : null);
  }

  async saveEditTarget(shareId: string): Promise<void> {
    const formId = this.shareFormId();
    if (!formId) return;

    this.savingTarget.set(true);
    this.shareError.set('');
    try {
      await firstValueFrom(this.formService.updateShareTarget(formId, shareId, this.editTargetValue()));
      this.editingShareId.set(null);
      this.editTargetValue.set(null);
      await this.loadShares(formId);
    } catch (error: any) {
      this.shareError.set(error?.error?.message || this.translate.instant('forms.dashboard.errors.updateShare'));
    } finally {
      this.savingTarget.set(false);
    }
  }

  progressPercent(share: FormShare): number {
    if (!share.target_responses || share.target_responses <= 0) return 0;
    return Math.min(100, Math.round(((share.responses_count ?? 0) / share.target_responses) * 100));
  }

  showPublicLink(form: Form): void {
    if (!form.link_uuid) return;
    const today = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'America/Guayaquil', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    this.linkAvailableFrom.set(form.start_date && form.start_date.slice(0, 10) > today ? form.start_date.slice(0, 10) : null);
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    this.linkUrl.set(`${origin}/collect/${form.link_uuid}`);
    this.linkModalOpen.set(true);
  }

  closeLinkModal(): void {
    this.linkModalOpen.set(false);
    this.linkUrl.set('');
    this.linkAvailableFrom.set(null);
  }

  getStateLabel(state: Form['state']): string {
    const labels: Record<Form['state'], string> = {
      DRAFT: this.translate.instant('forms.dashboard.tabs.DRAFT'),
      DEPLOYED: this.translate.instant('forms.dashboard.tabs.DEPLOYED'),
      ARCHIVED: this.translate.instant('forms.dashboard.tabs.ARCHIVED'),
    };
    return labels[state];
  }

  private clearLookupTimer(): void {
    if (!this.lookupTimer) return;
    clearTimeout(this.lookupTimer);
    this.lookupTimer = null;
  }
}

