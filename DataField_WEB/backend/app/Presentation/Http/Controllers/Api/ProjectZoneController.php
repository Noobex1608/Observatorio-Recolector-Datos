<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api;

use App\Application\Forms\Services\FormShareAccess;
use App\Http\Controllers\Controller;
use App\Models\Form;
use App\Models\Project;
use App\Models\ProjectZone;
use App\Models\User;
use App\Presentation\Http\Requests\BulkAssignZonesRequest;
use App\Presentation\Http\Requests\SaveProjectZoneRequest;
use App\Presentation\Http\Resources\ProjectZoneResource;
use App\Services\AuditLogService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;

class ProjectZoneController extends Controller
{
    public function index(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();

        if (! $this->canViewProject($project, $user)) {
            return response()->json(['message' => __('No tienes permisos para ver las zonas de este proyecto')], 403);
        }

        $zones = ProjectZone::with(['assignedUsers:id,name,email,rol', 'supervisor:id,name'])
            ->where('project_id', $project->id)
            ->when($request->query('form_id'), fn ($q, $formId) => $q->where('form_id', $formId))
            ->when(! $user->canManageProjects() && ! $user->leadsProject($project->id)
                && ! $user->isProjectDelegate($project->id) && ! $user->supervisesProject($project->id),
                fn ($q) => $q->whereHas('assignedUsers', fn ($members) => $members->where('users.id', $user->id)))
            ->orderBy('created_at', 'asc')
            ->get();

        return response()->json(ProjectZoneResource::collection($zones));
    }

    public function store(SaveProjectZoneRequest $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();

        if (! $user->leadsProject($project->id)) {
            return response()->json(['message' => __('No tienes permisos para crear zonas en este proyecto')], 403);
        }

        $data = $request->validated();
        $form = isset($data['form_id']) ? Form::where('project_id', $project->id)->find($data['form_id']) : null;
        if (! $form) {
            return response()->json(['message' => __('Seleccione primero un formulario del proyecto')], 422);
        }
        if (! app(\App\Domain\Projects\Services\ProjectSurveyPeriod::class)->isValidated($project->id)) {
            return response()->json(['message' => __('La ficha técnica del proyecto debe estar validada antes de delimitar')], 422);
        }

        $zone = DB::transaction(function () use ($project, $form, $data, $user) {
            $this->assertActiveCollectors($project, $data['assigned_user_ids'] ?? []);
            $this->assertProjectSupervisor($project, $data['supervisor_id'] ?? null);
            $assignedCount = isset($data['assigned_count'])
                ? (int) $data['assigned_count']
                : (! empty($data['assigned_user_ids']) ? count($data['assigned_user_ids']) : 0);
            abort_if($assignedCount > 0 && count($data['assigned_user_ids'] ?? []) > $assignedCount,
                422, __('La asignación supera la cuota de encuestadores de la zona.'));

            $zone = ProjectZone::create([
                'project_id' => $project->id,
                'form_id' => $form->id,
                'technical_sheet_id' => null,
                'name' => $data['name'],
                'description' => $data['description'] ?? null,
                'geofence_type' => $data['geofence_type'] ?? 'radius',
                'target_lat' => $data['target_lat'] ?? null,
                'target_lng' => $data['target_lng'] ?? null,
                'radius_meters' => $data['radius_meters'] ?? 500,
                'hierarchy_json' => $data['hierarchy_json'] ?? null,
                'geometry_json' => $data['geometry_json'] ?? null,
                'target_responses' => $data['target_responses'] ?? null,
                'assigned_count' => $assignedCount,
                'supervisor_id' => $data['supervisor_id'] ?? null,
            ]);

            $this->syncZoneCollectors($zone, $data['assigned_user_ids'] ?? []);
            AuditLogService::log($user, 'CREATE_ZONE', 'zonas', 'Creó la zona :name.', [
                'project_id' => $project->id, 'form_id' => $form->id, 'zone_id' => $zone->id,
            ], params: ['name' => $zone->name]);

            return $zone;
        });

        $zone->load(['assignedUsers:id,name,email,rol', 'supervisor:id,name']);

        return response()->json(new ProjectZoneResource($zone), 201);
    }

    public function show(Request $request, string $projectId, string $zoneId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();

        if (! $this->canViewProject($project, $user)) {
            return response()->json(['message' => __('No tienes permisos para ver esta zona')], 403);
        }

        $zone = ProjectZone::with(['assignedUsers:id,name,email,rol', 'supervisor:id,name'])
            ->where('project_id', $project->id)
            ->findOrFail($zoneId);
        abort_if(! $user->canManageProjects() && ! $user->leadsProject($project->id)
            && ! $user->isProjectDelegate($project->id) && ! $user->supervisesProject($project->id)
            && ! $zone->assignedUsers->contains('id', $user->id), 403);

        return response()->json(new ProjectZoneResource($zone));
    }

    public function update(SaveProjectZoneRequest $request, string $projectId, string $zoneId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();

        if (! $user->leadsProject($project->id)) {
            return response()->json(['message' => __('No tienes permisos para editar zonas en este proyecto')], 403);
        }

        $data = $request->validated();
        $zone = DB::transaction(function () use ($project, $zoneId, $data, $user) {
            $zone = ProjectZone::where('project_id', $project->id)->whereKey($zoneId)
                ->lockForUpdate()->firstOrFail();
            $this->assertActiveCollectors($project, $data['assigned_user_ids'] ?? [], $zone);
            abort_if(isset($data['form_id']) && $data['form_id'] !== $zone->form_id,
                422, __('No se puede mover una zona a otro formulario'));
            $supervisorId = array_key_exists('supervisor_id', $data) ? $data['supervisor_id'] : $zone->supervisor_id;
            if ((int) $supervisorId !== (int) $zone->supervisor_id) {
                $this->assertProjectSupervisor($project, $supervisorId);
            }
            $before = $zone->only(['name', 'form_id', 'target_responses', 'assigned_count', 'supervisor_id']);
            $assignedCount = isset($data['assigned_count'])
                ? (int) $data['assigned_count']
                : (array_key_exists('assigned_user_ids', $data) ? count($data['assigned_user_ids'] ?? []) : $zone->assigned_count);
            $usersCount = array_key_exists('assigned_user_ids', $data)
                ? count($data['assigned_user_ids'] ?? []) : $zone->assignedUsers()->count();
            abort_if($assignedCount > 0 && $usersCount > $assignedCount,
                422, __('La cuota no puede ser menor que el número de encuestadores asignados.'));

            $zone->update([
                'name' => $data['name'],
                'description' => $data['description'] ?? null,
                'geofence_type' => $data['geofence_type'] ?? 'radius',
                'target_lat' => $data['target_lat'] ?? null,
                'target_lng' => $data['target_lng'] ?? null,
                'radius_meters' => $data['radius_meters'] ?? 500,
                'hierarchy_json' => $data['hierarchy_json'] ?? null,
                'geometry_json' => $data['geometry_json'] ?? null,
                'target_responses' => $data['target_responses'] ?? null,
                'assigned_count' => $assignedCount,
                'supervisor_id' => $supervisorId,
            ]);

            if (array_key_exists('assigned_user_ids', $data)) {
                $this->syncZoneCollectors($zone, $data['assigned_user_ids'] ?? []);
            }
            AuditLogService::log($user, 'UPDATE_ZONE', 'zonas', 'Actualizó la zona :name.', [
                'zone_id' => $zone->id, 'before' => $before,
                'after' => $zone->only(['name', 'form_id', 'target_responses', 'assigned_count', 'supervisor_id']),
            ], params: ['name' => $zone->name]);

            return $zone;
        });

        $zone->load(['assignedUsers:id,name,email,rol', 'supervisor:id,name']);

        return response()->json(new ProjectZoneResource($zone));
    }

    public function destroy(Request $request, string $projectId, string $zoneId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();

        if (! $user->leadsProject($project->id)) {
            return response()->json(['message' => __('No tienes permisos para eliminar zonas de este proyecto')], 403);
        }

        $zone = ProjectZone::where('project_id', $project->id)->findOrFail($zoneId);
        DB::transaction(function () use ($zone, $user) {
            $userIds = $zone->assignedUsers()->pluck('users.id')->all();
            $zone->assignedUsers()->detach();
            // Va a la papelera del Centro de datos (se restaura sin encuestadores asignados).
            $zone->forceFill(['deleted_by' => $user->id])->save();
            $zone->delete();
            // Quien se queda sin ninguna zona del formulario ya no puede enviar encuestas: se le retira el acceso.
            $this->revokeFormAccessWithoutZone($zone->form_id, $userIds);
            AuditLogService::log($user, 'DELETE_ZONE', 'zonas', 'Eliminó la zona :name.', [
                'zone_id' => $zone->id, 'project_id' => $zone->project_id, 'form_id' => $zone->form_id,
            ], params: ['name' => $zone->name]);
        });

        return response()->json(null, 204);
    }

    /** El líder reparte en cualquier zona del proyecto; el supervisor, solo en las que el líder le dio. */
    public function bulkAssign(BulkAssignZonesRequest $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $user = $request->user();
        $leads = $user->leadsProject($project->id);

        if (! $leads && ! $user->supervisesProject($project->id)) {
            return response()->json(['message' => __('No tienes permisos para asignar encuestadores')], 403);
        }

        $data = $request->validated();
        DB::transaction(function () use ($project, $data, $user, $leads) {
            foreach (collect($data['assignments'])->sortBy('zone_id') as $item) {
                $zone = ProjectZone::where('project_id', $project->id)
                    ->whereKey($item['zone_id'])->lockForUpdate()->first();
                abort_unless($zone && $zone->form_id && Form::where('project_id', $project->id)->whereKey($zone->form_id)->exists(), 422,
                    __('La zona debe pertenecer a un formulario de este proyecto.'));
                abort_unless($leads || (int) $zone->supervisor_id === (int) $user->id, 403,
                    __('Solo puedes asignar encuestadores en las zonas que te dio el líder.'));
                $this->assertActiveCollectors($project, $item['user_ids'], $zone);
                abort_if($zone->assigned_count && count($item['user_ids']) > $zone->assigned_count,
                    422, __('La asignación supera la cuota de encuestadores de la zona.'));
                $this->syncZoneCollectors($zone, $item['user_ids']);
                AuditLogService::log($user, 'ASSIGN_ZONE', 'zonas', 'Asignó encuestadores a la zona :name.', [
                    'zone_id' => $zone->id, 'user_ids' => $item['user_ids'],
                ], params: ['name' => $zone->name]);
            }
        });

        $zones = ProjectZone::with(['assignedUsers:id,name,email,rol', 'supervisor:id,name'])
            ->where('project_id', $project->id)
            ->get();

        return response()->json(ProjectZoneResource::collection($zones));
    }

    public function randomAssign(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        abort_unless($request->user()->leadsProject($project->id), 403);
        $data = $request->validate([
            'form_id' => 'required|uuid|exists:forms,id',
            'count' => 'required|integer|min:1|max:10000',
            'seed' => 'nullable|string|max:100',
            'dry_run' => 'sometimes|boolean',
            // Al confirmar se envían los elegidos en la vista previa: si el equipo cambió, se pide sortear de nuevo.
            'expected_user_ids' => 'sometimes|array',
            'expected_user_ids.*' => 'integer',
        ], [
            'count.required' => __('Indique cuántos encuestadores desea sortear.'),
            'count.min' => __('Indique al menos 1 encuestador.'),
        ]);
        $form = Form::where('project_id', $project->id)->findOrFail($data['form_id']);
        $zones = $form->zones()->withCount('assignedUsers')->orderBy('id')->get();
        if ($zones->isEmpty()) {
            return response()->json(['message' => __('Delimite las zonas antes de asignar encuestadores')], 422);
        }
        if ($zones->contains(fn ($zone) => $zone->assigned_users_count > 0)) {
            return response()->json(['message' => __('Ya existen asignaciones. Revísalas antes de hacer un nuevo sorteo')], 422);
        }

        // Sorteo entre todo el equipo activo del proyecto: se eligen `count` al azar y se reparten.
        $pool = $project->collectors()->wherePivot('is_active', true)
            ->where('users.rol', User::ROLE_USER)->where('users.is_active', true)
            ->get(['users.id', 'users.name', 'users.email']);
        $count = (int) $data['count'];
        if ($pool->isEmpty()) {
            return response()->json(['message' => __('El proyecto no tiene encuestadores activos. Agrégalos en la pestaña Encuestadores.')], 422);
        }
        if ($count > $pool->count()) {
            return response()->json(['message' => __('Solo hay :count encuestadores activos en el proyecto.', ['count' => $pool->count()])], 422);
        }
        $capacity = $zones->contains(fn ($zone) => ! $zone->assigned_count) ? null : $zones->sum('assigned_count');
        if ($capacity !== null && $count > $capacity) {
            return response()->json(['message' => __('Las zonas admiten como máximo :capacity encuestadores en total.', ['capacity' => $capacity])], 422);
        }

        $seed = $data['seed'] ?? (string) Str::uuid();
        $ids = $pool->pluck('id')->sortBy(fn ($id) => hash('sha256', $seed.':'.$id))->take($count)->values();
        if (array_key_exists('expected_user_ids', $data)) {
            $expected = collect($data['expected_user_ids'])->map(fn ($id) => (int) $id)->sort()->values()->all();
            if ($expected !== $ids->sort()->values()->all()) {
                return response()->json(['message' => __('El equipo del proyecto cambió desde la vista previa. Vuelve a sortear antes de confirmar.')], 409);
            }
        }
        $assignments = $zones->mapWithKeys(fn ($zone) => [$zone->id => []])->all();
        foreach ($ids as $userId) {
            $candidate = $zones->sortBy(fn ($zone) => count($assignments[$zone->id]))
                ->first(fn ($zone) => ! $zone->assigned_count || count($assignments[$zone->id]) < $zone->assigned_count);
            if (! $candidate) {
                return response()->json(['message' => __('La capacidad total de las zonas es menor al número de encuestadores')], 422);
            }
            $assignments[$candidate->id][] = $userId;
        }

        if (! $request->boolean('dry_run')) {
            DB::transaction(function () use ($zones, $assignments, $form, $request, $seed) {
                foreach ($zones as $zone) {
                    $lockedZone = ProjectZone::whereKey($zone->id)->lockForUpdate()->firstOrFail();
                    abort_if($lockedZone->assignedUsers()->exists(), 422,
                        __('Ya existen asignaciones. Revísalas antes de hacer un nuevo sorteo.'));
                    abort_if($lockedZone->assigned_count && count($assignments[$zone->id]) > $lockedZone->assigned_count,
                        422, __('La asignación supera la cuota de encuestadores de la zona.'));
                    $sync = [];
                    foreach ($assignments[$zone->id] as $userId) {
                        $sync[$userId] = ['role' => 'RECOLECTOR'];
                        app(FormShareAccess::class)->grant($form->id, (int) $userId);
                    }
                    $lockedZone->assignedUsers()->sync($sync);
                }
                AuditLogService::log($request->user(), 'RANDOM_ASSIGN_ZONES', 'zonas',
                    'Confirmó la asignación aleatoria de encuestadores.', [
                        'form_id' => $form->id, 'seed' => $seed, 'assignments' => $assignments,
                    ]);
            });
            Log::info('Asignación aleatoria de zonas confirmada', [
                'project_id' => $project->id, 'form_id' => $form->id,
                'leader_id' => $request->user()->id, 'seed' => $seed,
                'assignments' => $assignments,
            ]);
        }

        $chosen = $pool->whereIn('id', $ids)->keyBy('id');

        return response()->json([
            'seed' => $seed, 'dry_run' => $request->boolean('dry_run'),
            'pool_size' => $pool->count(), 'capacity' => $capacity,
            'assignments' => $assignments,
            'users' => $ids->map(fn ($id) => ['id' => $id, 'name' => $chosen[$id]->name, 'email' => $chosen[$id]->email])->values(),
        ]);
    }

    private function canViewProject(Project $project, $user): bool
    {
        return $user->canManageProjects()
            || $user->leadsProject($project->id)
            || $user->supervisesProject($project->id)
            || $project->forms()->whereHas('shares', fn ($s) => $s->where('user_id', $user->id))->exists()
            || $project->zones()->whereHas('assignedUsers', fn ($u) => $u->where('users.id', $user->id))->exists();
    }

    private function canManageProject(Project $project, $user): bool
    {
        return $user->canManageProjects() || $user->leadsProject($project->id);
    }

    /**
     * Solo encuestadores activos que pertenezcan (activos) al equipo del proyecto. Quien ya estaba en la
     * zona se acepta aunque no esté en el equipo, para que las zonas creadas antes sigan siendo editables.
     */
    private function assertActiveCollectors(Project $project, array $ids, ?ProjectZone $zone = null): void
    {
        $ids = array_values(array_unique(array_map('intval', $ids)));
        $users = User::whereIn('id', $ids)->lockForUpdate()->get();
        abort_if($users->count() !== count($ids)
            || $users->contains(fn (User $user) => $user->rol !== User::ROLE_USER || ! $user->is_active), 422,
            __('Solo se pueden asignar encuestadores activos.'));

        $members = $project->collectors()->wherePivot('is_active', true)
            ->whereIn('users.id', $ids)->pluck('users.id')->map(fn ($id) => (int) $id)->all();
        $alreadyInZone = $zone
            ? $zone->assignedUsers()->pluck('users.id')->map(fn ($id) => (int) $id)->all()
            : [];
        abort_if(array_diff($ids, $members, $alreadyInZone) !== [], 422,
            __('Solo puedes asignar encuestadores registrados y activos en este proyecto. Agrégalos en la pestaña Encuestadores.'));
    }

    private function assertProjectSupervisor(Project $project, ?int $supervisorId): void
    {
        abort_if($supervisorId && ! $project->supervisors()->whereKey($supervisorId)->exists(), 422,
            __('El supervisor de la zona debe ser uno de los supervisores del proyecto.'));
    }

    private function syncZoneCollectors(ProjectZone $zone, array $ids): void
    {
        $sync = [];
        foreach ($ids as $id) {
            $sync[$id] = ['role' => 'RECOLECTOR'];
            if ($zone->form_id) {
                app(FormShareAccess::class)->grant($zone->form_id, (int) $id);
            }
        }
        $previous = $zone->assignedUsers()->pluck('users.id')->map(fn ($id) => (int) $id)->all();
        $zone->assignedUsers()->sync($sync);
        $this->revokeFormAccessWithoutZone($zone->form_id, array_diff($previous, array_map('intval', $ids)));
    }

    /**
     * Retira el acceso de recolector al formulario a quien ya no tiene ninguna zona de ese formulario
     * (su meta personal se archiva, ver FormShareAccess).
     * Sin zona, el servidor rechaza sus envíos, así que solo vería un formulario que no puede usar.
     */
    private function revokeFormAccessWithoutZone(?string $formId, array $userIds): void
    {
        $userIds = array_values(array_unique(array_map('intval', $userIds)));
        if (! $formId || $userIds === []) {
            return;
        }
        $stillAssigned = DB::table('project_zone_user_assignments')
            ->join('project_zones', 'project_zones.id', '=', 'project_zone_user_assignments.zone_id')
            ->where('project_zones.form_id', $formId)
            ->whereIn('project_zone_user_assignments.user_id', $userIds)
            ->pluck('project_zone_user_assignments.user_id')->map(fn ($id) => (int) $id)->all();
        $revoke = array_values(array_diff($userIds, $stillAssigned));
        // La meta personal queda archivada como borrador inactivo y vuelve si se le reasigna.
        app(FormShareAccess::class)->revoke($formId, $revoke);
    }
}
