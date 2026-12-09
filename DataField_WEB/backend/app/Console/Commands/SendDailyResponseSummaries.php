<?php

declare(strict_types=1);

namespace App\Console\Commands;

use App\Application\Responses\Services\NotifyResponseRecipients;
use App\Domain\Notifications\ResponseNotificationSettings;
use App\Models\Form;
use App\Models\FormResponse;
use App\Notifications\ResponsesDailySummaryNotification;
use Carbon\CarbonImmutable;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Notification;

/**
 * Resumen diario de respuestas (07:00, hora de Ecuador): cuenta lo recibido el día anterior en cada
 * formulario con avisos «resumen diario», y en los de aviso «al instante» que pasaron el tope de correos
 * ese día. Envía un solo correo por destinatario con todos sus formularios. Sin respuestas no hay correo.
 */
class SendDailyResponseSummaries extends Command
{
    protected $signature = 'responses:notify-daily {--date= : Día a resumir (AAAA-MM-DD, hora de Ecuador); por defecto, ayer}';

    protected $description = 'Envía el resumen diario de respuestas a los correos de aviso configurados';

    public function handle(): int
    {
        $timezone = ResponseNotificationSettings::TIMEZONE;
        $date = $this->option('date');
        $start = is_string($date) && $date !== ''
            ? CarbonImmutable::createFromFormat('!Y-m-d', $date, $timezone)
            : CarbonImmutable::now($timezone)->subDay()->startOfDay();
        if (! $start) {
            $this->error('Fecha no válida; use AAAA-MM-DD.');

            return self::FAILURE;
        }
        $day = $start->format('Y-m-d');
        $end = $start->addDay();

        /** @var array<string, list<array{form_id: string, title: string, project: string, count: int}>> $byEmail */
        $byEmail = [];
        $forms = Form::with('project')
            ->where(fn ($query) => $query->whereNotNull('response_notifications')
                ->orWhereHas('project', fn ($project) => $project->whereNotNull('response_notifications')))
            ->get();

        foreach ($forms as $form) {
            $recipients = array_keys(ResponseNotificationSettings::recipients($form, 'daily'));
            if (NotifyResponseRecipients::overflowed($form->id, $day)) {
                $recipients = [...$recipients, ...array_keys(ResponseNotificationSettings::recipients($form, 'instant'))];
            }
            if ($recipients === []) {
                continue;
            }
            $count = FormResponse::where('form_id', $form->id)
                ->where('created_at', '>=', $start->utc())
                ->where('created_at', '<', $end->utc())
                ->count();
            if ($count === 0) {
                continue;
            }
            foreach (array_unique($recipients) as $email) {
                $byEmail[$email][] = ['form_id' => $form->id, 'title' => $form->title, 'project' => (string) $form->project?->name, 'count' => $count];
            }
        }

        $label = $start->format('d/m/Y');
        foreach ($byEmail as $email => $summary) {
            Notification::route('mail', $email)->notify(new ResponsesDailySummaryNotification($label, $summary));
        }
        $this->info(sprintf('Resúmenes del %s: %d correo(s).', $day, count($byEmail)));

        return self::SUCCESS;
    }
}
