<?php

namespace Tests\Feature;

use App\Models\Form;
use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

class FormWorkflowApiTest extends TestCase
{
    use RefreshDatabase;

    public function test_delegate_sheet_leader_validation_zone_and_explicit_publication(): void
    {
        $admin = User::factory()->create(['rol' => User::ROLE_ADMIN]);
        $leader = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $delegate = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $project = Project::create(['name' => 'Edificaciones', 'created_by' => $admin->id]);
        $project->leaders()->attach($leader->id);
        $project->delegates()->attach($delegate->id);

        Sanctum::actingAs($admin);
        $created = $this->postJson('/api/forms', [
            'project_id' => $project->id,
            'title' => 'Censo de edificios',
            'start_date' => today('America/Guayaquil')->format('Y-m-d'),
            'consent_text' => 'Acepto participar en este censo de edificaciones.',
        ])->assertCreated()->assertJsonPath('state', 'DRAFT');
        $formId = $created->json('id');
        $this->assertNull(Form::findOrFail($formId)->link_uuid);

        $this->postJson("/api/forms/{$formId}/deploy")->assertStatus(422);

        Sanctum::actingAs($delegate);
        $this->putJson("/api/projects/{$project->id}", [
            'name' => 'Edificaciones de Manta',
        ])->assertOk()->assertJsonPath('name', 'Edificaciones de Manta');
        $this->postJson("/api/projects/{$project->id}/technical-sheet", [
            ...$this->methodologySheet(),
            'start_date' => today('America/Guayaquil')->format('Y-m-d'),
            'end_date' => today('America/Guayaquil')->addMonth()->format('Y-m-d'),
            'target_sample_size' => 100,
        ])->assertOk()->assertJsonPath('status', 'DRAFT');
        $this->postJson("/api/projects/{$project->id}/technical-sheet/validate")->assertForbidden();

        Sanctum::actingAs($leader);
        $this->postJson("/api/projects/{$project->id}/technical-sheet/validate")
            ->assertOk()->assertJsonPath('status', 'VALIDATED');
        $this->postJson("/api/projects/{$project->id}/zones", [
            'form_id' => $formId,
            'name' => 'Centro',
            'geofence_type' => 'radius',
            'target_lat' => -0.95,
            'target_lng' => -80.72,
            'radius_meters' => 500,
        ])->assertCreated()->assertJsonPath('form_id', $formId);
        $this->postJson("/api/forms/{$formId}/deploy")->assertStatus(422);

        $question = $this->postJson("/api/forms/{$formId}/questions", [
            'type' => 'TEXT', 'label' => 'Estado del edificio', 'required' => true, 'order' => 1,
        ])->assertCreated();
        $this->postJson("/api/forms/{$formId}/deploy")->assertOk()->assertJsonPath('state', 'DEPLOYED');
        // Sin fecha de fin propia, el formulario toma la del periodo del proyecto al publicarse.
        $this->assertSame(today('America/Guayaquil')->addMonth()->format('Y-m-d'), Form::findOrFail($formId)->end_date->format('Y-m-d'));
        $link = Form::findOrFail($formId)->link_uuid;

        $this->postJson("/api/forms/submit/{$link}", [
            'client_submission_id' => (string) \Illuminate\Support\Str::uuid(),
            'data' => [$question->json('id') => 'Bueno'],
        ])->assertStatus(422);
        $this->postJson("/api/forms/submit/{$link}", [
            'client_submission_id' => (string) \Illuminate\Support\Str::uuid(),
            'data' => [$question->json('id') => 'Bueno', '_consentimiento_aceptado' => true],
        ])->assertCreated();

        $this->postJson("/api/forms/{$formId}/archive")
            ->assertOk()->assertJsonPath('state', 'ARCHIVED');
        $this->getJson("/api/forms/fetch/{$link}")->assertNotFound();
        $this->postJson("/api/forms/{$formId}/deploy")
            ->assertOk()->assertJsonPath('state', 'DEPLOYED');
        $this->assertSame($link, Form::findOrFail($formId)->link_uuid);
        $this->assertSame(1, Form::findOrFail($formId)->responses()->count());

        $this->postJson("/api/forms/{$formId}/archive")->assertOk();
        $expiredDate = now('America/Guayaquil')->subDay()->toDateString();
        $project->technicalSheet()->update(['start_date' => now('America/Guayaquil')->subDays(10)->toDateString()]);
        Form::findOrFail($formId)->update(['start_date' => $expiredDate, 'end_date' => $expiredDate]);
        $this->postJson("/api/forms/{$formId}/deploy")
            ->assertStatus(422)->assertJsonPath('message', 'La fecha de fin del formulario ya pasó. Actualice sus fechas (dentro del periodo del proyecto) antes de publicar.');

        // Las fechas propias del formulario no pueden salir del periodo del proyecto.
        $this->putJson("/api/forms/{$formId}", ['end_date' => now('America/Guayaquil')->addMonths(3)->toDateString()])
            ->assertStatus(422);
        $newEndDate = now('America/Guayaquil')->addWeek()->toDateString();
        $this->putJson("/api/forms/{$formId}", ['end_date' => $newEndDate])->assertOk();

        // Editar la ficha del proyecto la devuelve a borrador y frena la publicación hasta validarla.
        $this->postJson("/api/projects/{$project->id}/technical-sheet", [
            ...$this->methodologySheet(),
            'start_date' => now('America/Guayaquil')->subDays(10)->toDateString(),
            'end_date' => now('America/Guayaquil')->addMonth()->toDateString(),
        ])->assertOk()->assertJsonPath('status', 'DRAFT');
        $this->postJson("/api/forms/{$formId}/deploy")->assertStatus(422);
        $this->postJson("/api/projects/{$project->id}/technical-sheet/validate")
            ->assertOk()->assertJsonPath('status', 'VALIDATED');
        $this->postJson("/api/forms/{$formId}/deploy")
            ->assertOk()->assertJsonPath('state', 'DEPLOYED');
        $this->assertSame($newEndDate, Form::findOrFail($formId)->end_date->format('Y-m-d'));
    }

    public function test_zones_are_optional_to_publish_and_collect(): void
    {
        $leader = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $collector = User::factory()->create(['rol' => User::ROLE_USER]);
        $project = Project::create(['name' => 'Sin zonas', 'created_by' => $leader->id]);
        $project->leaders()->attach($leader->id);
        $project->technicalSheet()->create([
            ...$this->methodologySheet(), 'status' => 'VALIDATED',
            'start_date' => today('America/Guayaquil')->format('Y-m-d'),
            'end_date' => today('America/Guayaquil')->addMonth()->format('Y-m-d'),
        ]);

        Sanctum::actingAs($leader);
        $formId = $this->postJson('/api/forms', [
            'project_id' => $project->id, 'title' => 'Encuesta abierta',
            'consent_text' => 'Acepto participar en esta encuesta abierta.',
        ])->assertCreated()->json('id');
        $question = $this->postJson("/api/forms/{$formId}/questions", [
            'type' => 'TEXT', 'label' => 'Opinión', 'required' => true, 'order' => 1,
        ])->assertCreated()->json('id');

        // Sin ninguna zona delimitada, se publica igual.
        $this->postJson("/api/forms/{$formId}/deploy")->assertOk()->assertJsonPath('state', 'DEPLOYED');
        $form = Form::findOrFail($formId);
        $form->shares()->create(['user_id' => $collector->id, 'role' => 'RECOLECTOR']);

        // El encuestador ve que el formulario no usa zonas y envía sin ubicación de zona.
        Sanctum::actingAs($collector);
        $mobile = collect($this->getJson('/api/mobile/forms')->assertOk()->json())->firstWhere('id', $formId);
        $this->assertFalse($mobile['uses_zones']);
        $this->assertSame([], $mobile['project_zones']);
        $this->postJson("/api/forms/submit/{$form->link_uuid}", [
            'client_submission_id' => (string) \Illuminate\Support\Str::uuid(),
            'data' => [$question => 'Bien', '_consentimiento_aceptado' => true],
        ])->assertCreated();
    }

    public function test_archived_form_returns_to_draft_only_without_responses(): void
    {
        $leader = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $project = Project::create(['name' => 'Borradores', 'created_by' => $leader->id]);
        $project->leaders()->attach($leader->id);
        $form = Form::create(['title' => 'Piloto', 'user_id' => $leader->id, 'project_id' => $project->id,
            'state' => 'DEPLOYED', 'instrument_locked' => true, 'link_uuid' => (string) \Illuminate\Support\Str::uuid()]);
        $project->technicalSheet()->create(['description' => 'Ficha', 'start_date' => today()->toDateString(),
            'end_date' => today()->addMonth()->toDateString(), 'status' => 'VALIDATED']);
        $url = "/api/forms/{$form->id}/draft";

        Sanctum::actingAs(User::factory()->create(['rol' => User::ROLE_PROJECT]));
        $this->postJson($url)->assertForbidden();

        Sanctum::actingAs($leader);
        $this->postJson($url)->assertStatus(422);
        $form->update(['state' => 'ARCHIVED']);
        $this->postJson($url)->assertOk()->assertJsonPath('state', 'DRAFT')->assertJsonPath('instrument_locked', false);
        $this->postJson("/api/forms/{$form->id}/questions", ['type' => 'TEXT', 'label' => 'Nueva', 'required' => false])->assertCreated();

        // Una respuesta anulada también impide volver: depende de las preguntas con las que se llenó.
        $form->refresh()->update(['state' => 'ARCHIVED', 'instrument_locked' => true]);
        \App\Models\FormResponse::create(['form_id' => $form->id, 'data' => ['x' => 1]])->delete();
        $this->postJson($url)->assertStatus(422)
            ->assertJsonPath('message', 'El formulario ya tiene respuestas. Clónelo para cambiar sus preguntas y conservar el historial.');
        $this->assertSame('ARCHIVED', $form->fresh()->state);
    }
}
