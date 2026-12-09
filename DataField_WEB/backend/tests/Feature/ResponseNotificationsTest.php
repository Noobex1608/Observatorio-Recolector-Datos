<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Domain\Notifications\ResponseNotificationSettings;
use App\Models\Form;
use App\Models\Project;
use App\Models\User;
use App\Notifications\ResponseReceivedNotification;
use App\Notifications\ResponsesDailySummaryNotification;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Notifications\AnonymousNotifiable;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Str;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Avisos por correo de las respuestas: formulario (superadministrador) y proyecto (líder). */
class ResponseNotificationsTest extends TestCase
{
    use RefreshDatabase;

    /** @return array{0: Form, 1: User, 2: User, 3: array<string, mixed>, 4: string} */
    private function campaign(): array
    {
        $leader = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        $collector = User::factory()->create(['rol' => User::ROLE_USER, 'name' => 'Ana Encuestadora']);
        $project = Project::create(['name' => 'Proyecto Avisos']);
        $project->leaders()->attach($leader);
        $form = Form::create(['title' => 'Juicio de expertos', 'user_id' => $leader->id, 'project_id' => $project->id,
            'state' => 'DEPLOYED', 'link_uuid' => (string) Str::uuid(), 'instrument_locked' => true,
            'consent_text' => 'Acepto participar voluntariamente en esta investigación.']);
        $question = $form->questions()->create(['type' => 'TEXT', 'label' => 'Comentario', 'required' => true, 'order' => 1]);
        $form->shares()->create(['user_id' => $collector->id, 'role' => 'RECOLECTOR']);

        return [$form, $leader, $collector, ['form_id' => $form->id, 'client_submission_id' => (string) Str::uuid(),
            'data' => [$question->id => 'Revisar la sección *dos* [aquí](http://evil.test)', '_consentimiento_aceptado' => true]], $question->id];
    }

    private function settings(array $emails, string $mode = 'instant', bool $includeAnswers = false): array
    {
        return ['enabled' => true, 'emails' => $emails, 'mode' => $mode, 'include_answers' => $includeAnswers];
    }

    private function submit(User $collector, array $payload): void
    {
        Sanctum::actingAs($collector);
        $this->postJson('/api/mobile/submit', [...$payload, 'client_submission_id' => (string) Str::uuid()])->assertCreated();
    }

    public function test_only_the_super_admin_configures_a_form_and_only_the_leader_a_project(): void
    {
        [$form, $leader, $collector] = $this->campaign();
        $superAdmin = User::factory()->create(['rol' => User::ROLE_SUPER_ADMIN]);

        Sanctum::actingAs($leader);
        $this->putJson("/api/forms/{$form->id}/response-notifications", $this->settings(['alerta@externo.test']))->assertForbidden();
        $this->getJson("/api/forms/{$form->id}/response-notifications")->assertForbidden();
        $this->putJson("/api/projects/{$form->project_id}/response-notifications", $this->settings(['Coordinacion@Uleam.test']))
            ->assertOk()->assertJsonPath('emails', ['coordinacion@uleam.test']);

        Sanctum::actingAs($collector);
        $this->getJson("/api/projects/{$form->project_id}/response-notifications")->assertForbidden();

        Sanctum::actingAs($superAdmin);
        $this->putJson("/api/forms/{$form->id}/response-notifications", $this->settings(['no-es-correo']))->assertStatus(422);
        $this->putJson("/api/forms/{$form->id}/response-notifications", $this->settings(['alerta@externo.test'], 'daily'))
            ->assertOk()->assertJsonPath('mode', 'daily');
        // Activar sin correos queda desactivado: no hay a quién avisar.
        $this->putJson("/api/projects/{$form->project_id}/response-notifications", $this->settings([]))
            ->assertOk()->assertJsonPath('enabled', false);

        $this->assertDatabaseHas('audit_logs', ['action' => 'FORM_RESPONSE_NOTIFICATIONS']);
        $this->assertDatabaseHas('audit_logs', ['action' => 'PROJECT_RESPONSE_NOTIFICATIONS']);
    }

    public function test_the_respondent_never_sees_the_notification_emails(): void
    {
        [$form, $leader, $collector] = $this->campaign();
        $form->forceFill(['response_notifications' => $this->settings(['oculto@externo.test'])])->save();
        $form->project->forceFill(['response_notifications' => $this->settings(['lider-oculto@externo.test'])])->save();

        $this->getJson("/api/forms/fetch/{$form->link_uuid}")->assertOk()->assertDontSee('oculto@externo.test');
        Sanctum::actingAs($collector);
        $this->getJson('/api/mobile/forms')->assertOk()->assertDontSee('oculto@externo.test');
        Sanctum::actingAs($leader);
        $this->getJson("/api/forms/{$form->id}")->assertOk()->assertDontSee('oculto@externo.test');
        $this->getJson("/api/projects/{$form->project_id}")->assertOk()->assertDontSee('lider-oculto@externo.test');
    }

    public function test_instant_notifications_go_to_form_and_project_recipients_without_repeating(): void
    {
        Notification::fake();
        [$form, , $collector, $payload] = $this->campaign();
        $form->forceFill(['response_notifications' => $this->settings(['alerta@externo.test', 'comun@uleam.test'], 'instant', true)])->save();
        $form->project->forceFill(['response_notifications' => $this->settings(['comun@uleam.test', 'resumen@uleam.test'], 'daily')])->save();

        $this->submit($collector, $payload);

        $sentTo = [];
        Notification::assertSentOnDemand(ResponseReceivedNotification::class, function ($notification, $channels, AnonymousNotifiable $notifiable) use (&$sentTo) {
            $sentTo[] = $notifiable->routes['mail'];

            return true;
        });
        sort($sentTo);
        // comun@ está en los dos: gana el formulario (al instante). resumen@ es solo del resumen diario.
        $this->assertSame(['alerta@externo.test', 'comun@uleam.test'], $sentTo);
    }

    public function test_the_email_has_a_summary_and_only_includes_escaped_answers_when_enabled(): void
    {
        Notification::fake();
        [$form, , $collector, $payload] = $this->campaign();
        $form->forceFill(['response_notifications' => $this->settings(['detalle@externo.test'], 'instant', true)])->save();
        $form->project->forceFill(['response_notifications' => $this->settings(['resumen@externo.test'])])->save();

        $this->submit($collector, $payload);

        $bodies = [];
        Notification::assertSentOnDemand(ResponseReceivedNotification::class, function ($notification, $channels, $notifiable) use (&$bodies) {
            $mail = $notification->toMail($notifiable);
            $bodies[$notifiable->routes['mail']] = implode("\n", [...$mail->introLines, ...$mail->outroLines]);
            $this->assertStringEndsWith("/admin/forms/{$notification->response->form_id}/responses", $mail->actionUrl);

            return true;
        });

        $this->assertStringContainsString('Ana Encuestadora', $bodies['detalle@externo.test']);
        $this->assertStringContainsString('Ana Encuestadora', $bodies['resumen@externo.test']);
        // El texto del encuestado no puede formar un enlace ni negritas en el correo.
        $this->assertStringContainsString('\\[aquí\\]\\(http://evil.test\\)', $bodies['detalle@externo.test']);
        $this->assertStringContainsString('\\*dos\\*', $bodies['detalle@externo.test']);
        $this->assertStringNotContainsString('[aquí](http://evil.test)', $bodies['detalle@externo.test']);
        $this->assertStringNotContainsString('aquí', $bodies['resumen@externo.test']);
    }

    public function test_daily_summary_counts_yesterday_in_one_email_per_recipient(): void
    {
        Notification::fake();
        [$form, $leader, $collector, $payload] = $this->campaign();
        $other = Form::create(['title' => 'Segundo formulario', 'user_id' => $leader->id, 'project_id' => $form->project_id,
            'state' => 'DEPLOYED', 'link_uuid' => (string) Str::uuid(), 'consent_text' => $form->consent_text]);
        $form->project->forceFill(['response_notifications' => $this->settings(['lider@uleam.test'], 'daily')])->save();

        $this->travelTo(now(ResponseNotificationSettings::TIMEZONE)->subDay()->setTime(10, 0));
        $this->submit($collector, $payload);
        $this->submit($collector, $payload);
        $this->travelBack();
        Notification::assertNothingSent();

        $this->artisan('responses:notify-daily')->assertSuccessful();

        Notification::assertSentOnDemandTimes(ResponsesDailySummaryNotification::class, 1);
        Notification::assertSentOnDemand(ResponsesDailySummaryNotification::class, function ($notification, $channels, $notifiable) use ($form, $other) {
            $this->assertSame('lider@uleam.test', $notifiable->routes['mail']);
            $this->assertSame([$form->id], array_column($notification->forms, 'form_id'), 'Sin respuestas, el otro formulario no sale: '.$other->id);
            $this->assertSame(2, $notification->forms[0]['count']);

            return true;
        });
    }

    public function test_instant_emails_stop_at_the_daily_limit_and_the_rest_goes_to_the_summary(): void
    {
        Notification::fake();
        [$form, , $collector, $payload] = $this->campaign();
        $form->project->forceFill(['response_notifications' => $this->settings(['lider@uleam.test'])])->save();
        $today = now(ResponseNotificationSettings::TIMEZONE)->format('Y-m-d');
        Cache::put("response-notifications:sent:{$form->id}:{$today}", ResponseNotificationSettings::INSTANT_DAILY_LIMIT, now()->addDay());

        $this->submit($collector, $payload);
        Notification::assertNothingSent();

        $this->artisan('responses:notify-daily', ['--date' => $today])->assertSuccessful();
        Notification::assertSentOnDemand(ResponsesDailySummaryNotification::class,
            fn ($notification, $channels, $notifiable) => $notifiable->routes['mail'] === 'lider@uleam.test');
    }
}
