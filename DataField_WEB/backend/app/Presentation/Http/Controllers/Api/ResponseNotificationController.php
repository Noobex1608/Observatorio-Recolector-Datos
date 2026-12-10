<?php

declare(strict_types=1);

namespace App\Presentation\Http\Controllers\Api;

use App\Domain\Notifications\ResponseNotificationSettings;
use App\Http\Controllers\Controller;
use App\Models\Form;
use App\Models\Project;
use App\Models\User;
use App\Services\AuditLogService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Correos que reciben las respuestas (ver ResponseNotificationSettings).
 * - Formulario: solo el superadministrador.
 * - Proyecto: el líder del proyecto o el superadministrador.
 * - Copia al encuestado (por proyecto): el líder o el superadministrador la activan o desactivan.
 * Cada cambio queda en Auditoría, porque decide adónde salen los datos.
 */
class ResponseNotificationController extends Controller
{
    public function showForm(Request $request, string $id): JsonResponse
    {
        $form = Form::findOrFail($id);
        $this->abortUnlessSuperAdmin($request->user());

        return response()->json(ResponseNotificationSettings::of($form));
    }

    public function updateForm(Request $request, string $id): JsonResponse
    {
        $form = Form::findOrFail($id);
        $this->abortUnlessSuperAdmin($request->user());
        $settings = ResponseNotificationSettings::normalize($request->validate(ResponseNotificationSettings::rules()));

        $form->forceFill(['response_notifications' => $settings])->save();
        $this->audit($request->user(), 'FORM_RESPONSE_NOTIFICATIONS', 'formularios',
            "El usuario :name (:actor_role) cambió los avisos por correo del formulario ':target'.",
            ['form_id' => $form->id, 'project_id' => $form->project_id], $form->title, $settings);

        return response()->json($settings);
    }

    public function showProject(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $this->abortUnlessCanManageProject($request->user(), $project);

        return response()->json(ResponseNotificationSettings::of($project));
    }

    public function updateProject(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $this->abortUnlessCanManageProject($request->user(), $project);
        $settings = ResponseNotificationSettings::normalize($request->validate(ResponseNotificationSettings::rules()));

        $project->forceFill(['response_notifications' => $settings])->save();
        $this->audit($request->user(), 'PROJECT_RESPONSE_NOTIFICATIONS', 'proyectos',
            "El usuario :name (:actor_role) cambió los avisos por correo de las respuestas del proyecto ':target'.",
            ['project_id' => $project->id], $project->name, $settings);

        return response()->json($settings);
    }

    /** Si el encuestado puede pedir, al terminar, una copia de sus respuestas por correo. */
    public function showRespondentCopy(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $this->abortUnlessCanManageProject($request->user(), $project);

        return response()->json(['enabled' => $project->respondent_copy === true]);
    }

    public function updateRespondentCopy(Request $request, string $projectId): JsonResponse
    {
        $project = Project::findOrFail($projectId);
        $this->abortUnlessCanManageProject($request->user(), $project);
        $enabled = (bool) $request->validate(['enabled' => 'required|boolean'])['enabled'];

        $project->forceFill(['respondent_copy' => $enabled])->save();
        $actor = $request->user();
        AuditLogService::log($actor, 'PROJECT_RESPONDENT_COPY', 'proyectos',
            $enabled
                ? "El usuario :name (:actor_role) activó la copia de respuestas al encuestado en el proyecto ':target'."
                : "El usuario :name (:actor_role) desactivó la copia de respuestas al encuestado en el proyecto ':target'.",
            ['project_id' => $project->id, 'respondent_copy' => $enabled],
            ['name' => $actor->name, 'actor_role' => $actor->rol, 'target' => $project->name]);

        return response()->json(['enabled' => $enabled]);
    }

    private function abortUnlessSuperAdmin(User $user): void
    {
        abort_unless($user->isSuperAdmin(), 403, __('Solo el superadministrador configura los avisos por correo de un formulario.'));
    }

    private function abortUnlessCanManageProject(User $user, Project $project): void
    {
        abort_unless($user->isSuperAdmin() || $user->leadsProject($project->id), 403,
            __('Solo el líder del proyecto configura los avisos por correo de sus respuestas.'));
    }

    /**
     * @param  array<string, mixed>  $metadata
     * @param  array<string, mixed>  $settings
     */
    private function audit(User $actor, string $action, string $module, string $template, array $metadata, string $target, array $settings): void
    {
        AuditLogService::log($actor, $action, $module, $template, $metadata + ['response_notifications' => $settings],
            ['name' => $actor->name, 'actor_role' => $actor->rol, 'target' => $target]);
    }
}
