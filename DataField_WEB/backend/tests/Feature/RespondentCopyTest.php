<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Application\Responses\Services\SendRespondentCopy;
use App\Models\Form;
use App\Models\FormResponse;
use App\Models\Project;
use App\Models\User;
use App\Notifications\RespondentCopyNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Copia de sus respuestas al encuestado: la activa el líder del proyecto y la pide el encuestado al terminar. */
class RespondentCopyTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: Form, 1: User, 2: User, 3: string, 4: string} */
    private function campaign(bool $enabled = true): array
    {
        $leader = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $collector = User::factory()->create(['rol' => User::ROLE_USER]);
        $project = Project::create(['name' => 'Proyecto Copias']);
        $project->forceFill(['respondent_copy' => $enabled])->save();
        $project->leaders()->attach($leader);
        $form = Form::create(['title' => 'Percepción ciudadana', 'user_id' => $leader->id, 'project_id' => $project->id,
            'state' => 'DEPLOYED', 'link_uuid' => (string) Str::uuid(), 'instrument_locked' => true,
            'consent_text' => 'Acepto participar voluntariamente en esta investigación.']);
        $text = $form->questions()->create(['type' => 'TEXT', 'label' => 'Comentario', 'required' => true, 'order' => 1]);
        $gps = $form->questions()->create(['type' => 'GPS', 'label' => 'Ubicación', 'required' => false, 'order' => 2]);
        $form->shares()->create(['user_id' => $collector->id, 'role' => 'RECOLECTOR']);

        return [$form, $leader, $collector, $text->id, $gps->id];
    }

    private function publicSubmit(Form $form, string $questionId, ?string $email, ?string $submissionId = null): \Illuminate\Testing\TestResponse
    {
        return $this->postJson("/api/forms/submit/{$form->link_uuid}", [
            'client_submission_id' => $submissionId ?? (string) Str::uuid(),
            'data' => [$questionId => 'Mejorar el *parque*', '_consentimiento_aceptado' => true],
            'respondent_copy_email' => $email,
        ]);
    }

    public function test_only_the_leader_or_super_admin_toggles_it_and_it_is_audited(): void
    {
        [$form, $leader, $collector] = $this->campaign(false);

        Sanctum::actingAs($collector);
        $this->putJson("/api/projects/{$form->project_id}/respondent-copy", ['enabled' => true])->assertForbidden();
        $this->getJson("/api/projects/{$form->project_id}/respondent-copy")->assertForbidden();

        Sanctum::actingAs($leader);
        $this->getJson("/api/projects/{$form->project_id}/respondent-copy")->assertOk()->assertJsonPath('enabled', false);
        $this->putJson("/api/projects/{$form->project_id}/respondent-copy", ['enabled' => 'quizá'])->assertStatus(422);
        $this->putJson("/api/projects/{$form->project_id}/respondent-copy", ['enabled' => true])->assertOk()->assertJsonPath('enabled', true);
        $this->assertTrue($form->project->fresh()->respondent_copy);

        Sanctum::actingAs(User::factory()->create(['rol' => User::ROLE_SUPER_ADMIN]));
        $this->putJson("/api/projects/{$form->project_id}/respondent-copy", ['enabled' => false])->assertOk()->assertJsonPath('enabled', false);

        $this->assertDatabaseCount('audit_logs', 2);
        $this->assertDatabaseHas('audit_logs', ['action' => 'PROJECT_RESPONDENT_COPY']);
    }

    public function test_the_survey_says_whether_the_copy_can_be_requested(): void
    {
        [$form, , $collector] = $this->campaign(true);

        $this->getJson("/api/forms/fetch/{$form->link_uuid}")->assertOk()->assertJsonPath('respondent_copy', true);
        Sanctum::actingAs($collector);
        $this->getJson('/api/mobile/forms')->assertOk()->assertJsonPath('0.respondent_copy', true);
        $this->getJson('/api/mobile/forms/metadata')->assertOk()->assertJsonPath('0.respondent_copy', true);

        $form->project->forceFill(['respondent_copy' => false])->save();
        $this->getJson('/api/mobile/forms/metadata')->assertOk()->assertJsonPath('0.respondent_copy', false);
    }

    public function test_the_copy_goes_to_the_respondent_without_files_or_location_and_the_email_is_not_stored(): void
    {
        Notification::fake();
        [$form, , , $questionId, $gpsId] = $this->campaign();

        $this->postJson("/api/forms/submit/{$form->link_uuid}", [
            'client_submission_id' => (string) Str::uuid(),
            'data' => [$questionId => 'Mejorar el *parque*', $gpsId => ['latitude' => -0.95, 'longitude' => -80.73], '_consentimiento_aceptado' => true],
            'respondent_copy_email' => '  Vecina@Correo.test ',
        ])->assertCreated()->assertDontSee('vecina@correo.test');

        Notification::assertSentOnDemand(RespondentCopyNotification::class, function ($notification, $channels, $notifiable) {
            $this->assertSame('vecina@correo.test', $notifiable->routes['mail']);
            $mail = $notification->toMail($notifiable);
            $body = implode("\n", [...$mail->introLines, ...$mail->outroLines]);
            $this->assertStringContainsString('Mejorar el \\*parque\\*', $body);
            $this->assertStringNotContainsString('-80.73', $body);
            $this->assertNull($mail->actionUrl);

            return true;
        });
        $response = FormResponse::sole();
        $this->assertStringNotContainsString('vecina', json_encode($response->getAttributes(), JSON_THROW_ON_ERROR));
    }

    public function test_the_mobile_app_can_send_the_copy_too(): void
    {
        Notification::fake();
        [$form, , $collector, $questionId] = $this->campaign();

        Sanctum::actingAs($collector);
        $this->postJson('/api/mobile/submit', [
            'form_id' => $form->id, 'client_submission_id' => (string) Str::uuid(),
            'data' => [$questionId => 'Bien', '_consentimiento_aceptado' => true],
            'respondent_copy_email' => 'encuestado@correo.test',
        ])->assertCreated();

        Notification::assertSentOnDemandTimes(RespondentCopyNotification::class, 1);
    }

    public function test_nothing_is_sent_when_the_project_has_it_off_or_the_email_is_missing(): void
    {
        Notification::fake();
        [$form, , , $questionId] = $this->campaign(false);

        $this->publicSubmit($form, $questionId, 'vecina@correo.test')->assertCreated();
        $form->project->forceFill(['respondent_copy' => true])->save();
        $this->publicSubmit($form, $questionId, null)->assertCreated();
        $this->publicSubmit($form, $questionId, 'no-es-correo')->assertStatus(422);

        Notification::assertNothingSent();
    }

    public function test_a_retried_submission_does_not_send_a_second_copy(): void
    {
        Notification::fake();
        [$form, , , $questionId] = $this->campaign();
        $submissionId = (string) Str::uuid();

        $this->publicSubmit($form, $questionId, 'vecina@correo.test', $submissionId)->assertCreated();
        $this->publicSubmit($form, $questionId, 'vecina@correo.test', $submissionId)->assertCreated();

        Notification::assertSentOnDemandTimes(RespondentCopyNotification::class, 1);
    }

    public function test_copies_to_the_same_email_stop_at_the_daily_limit(): void
    {
        Notification::fake();
        [$form, , , $questionId] = $this->campaign();

        for ($i = 0; $i < SendRespondentCopy::PER_EMAIL_DAILY_LIMIT + 2; $i++) {
            $this->publicSubmit($form, $questionId, 'otra.persona@correo.test')->assertCreated();
        }

        Notification::assertSentOnDemandTimes(RespondentCopyNotification::class, SendRespondentCopy::PER_EMAIL_DAILY_LIMIT);
    }
}
