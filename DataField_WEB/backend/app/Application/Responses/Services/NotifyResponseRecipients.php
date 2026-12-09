<?php

declare(strict_types=1);

namespace App\Application\Responses\Services;

use App\Domain\Notifications\ResponseNotificationSettings;
use App\Models\Form;
use App\Models\FormResponse;
use App\Notifications\ResponseReceivedNotification;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;

/**
 * Envía el aviso «al instante» de una respuesta nueva a los correos configurados en el formulario y en
 * su proyecto. Corre después de confirmar la transacción y cada correo va por la cola: el encuestador no
 * espera a Microsoft 365 y un fallo de correo no afecta la respuesta guardada.
 *
 * Tope: INSTANT_DAILY_LIMIT correos por formulario y día. Pasado el tope, el resto del día se cuenta en el
 * resumen de la mañana siguiente (responses:notify-daily), para no llenar la bandeja ni agotar el límite de
 * envío del buzón en una jornada de muchas respuestas.
 */
class NotifyResponseRecipients
{
    public function afterCommit(FormResponse $response): void
    {
        DB::afterCommit(fn () => $this->send($response));
    }

    public function send(FormResponse $response): void
    {
        $form = Form::with('project')->find($response->form_id);
        if ($form === null) {
            return;
        }
        $recipients = ResponseNotificationSettings::recipients($form, 'instant');
        if ($recipients === []) {
            return;
        }

        $day = $response->created_at->setTimezone(ResponseNotificationSettings::TIMEZONE)->format('Y-m-d');
        $counter = self::counterKey($form->id, $day);
        Cache::add($counter, 0, now()->addDays(3));
        if (Cache::increment($counter) > ResponseNotificationSettings::INSTANT_DAILY_LIMIT) {
            Cache::put(self::overflowKey($form->id, $day), true, now()->addDays(3));

            return;
        }

        foreach ($recipients as $email => $includeAnswers) {
            Notification::route('mail', $email)->notify(new ResponseReceivedNotification($response, $includeAnswers));
        }
    }

    /** Si el formulario pasó el tope de correos instantáneos ese día (fecha en hora de Ecuador). */
    public static function overflowed(string $formId, string $day): bool
    {
        return Cache::get(self::overflowKey($formId, $day)) === true;
    }

    private static function counterKey(string $formId, string $day): string
    {
        return "response-notifications:sent:{$formId}:{$day}";
    }

    private static function overflowKey(string $formId, string $day): string
    {
        return "response-notifications:overflow:{$formId}:{$day}";
    }
}
