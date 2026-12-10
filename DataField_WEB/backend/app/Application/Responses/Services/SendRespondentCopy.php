<?php

declare(strict_types=1);

namespace App\Application\Responses\Services;

use App\Models\Form;
use App\Models\FormResponse;
use App\Notifications\RespondentCopyNotification;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;

/**
 * Copia de sus respuestas al encuestado, si el líder la activó en el proyecto (`projects.respondent_copy`)
 * y el encuestado marcó la casilla y escribió su correo al final de la encuesta.
 *
 * - El correo no se guarda en la respuesta ni en otra tabla: solo viaja en el trabajo de la cola que envía.
 * - Corre después de confirmar la transacción; un reintento del mismo envío no manda otra copia.
 * - Topes para que nadie use la encuesta para enviar correos a terceros: PER_EMAIL_DAILY_LIMIT copias por
 *   correo y día, y PER_FORM_DAILY_LIMIT por formulario y día. Pasado el tope, la respuesta se guarda igual
 *   y la copia simplemente no sale.
 */
class SendRespondentCopy
{
    public const PER_EMAIL_DAILY_LIMIT = 5;

    public const PER_FORM_DAILY_LIMIT = 500;

    public function afterCommit(FormResponse $response, ?string $email): void
    {
        $email = self::clean($email);
        if ($email === null) {
            return;
        }
        DB::afterCommit(fn () => $this->send($response, $email));
    }

    public function send(FormResponse $response, string $email): void
    {
        $form = Form::with('project')->find($response->form_id);
        if ($form?->project?->respondent_copy !== true) {
            return;
        }

        $day = now('America/Guayaquil')->format('Y-m-d');
        if (! $this->take('respondent-copy:email:'.hash('sha256', $email).':'.$day, self::PER_EMAIL_DAILY_LIMIT)
            || ! $this->take("respondent-copy:form:{$form->id}:{$day}", self::PER_FORM_DAILY_LIMIT)) {
            return;
        }

        Notification::route('mail', $email)->notify(new RespondentCopyNotification($response));
    }

    /** Correo en minúsculas y válido, o null (vacío o mal escrito: no se envía nada). */
    public static function clean(?string $email): ?string
    {
        $email = mb_strtolower(trim((string) $email));

        return $email !== '' && mb_strlen($email) <= 254 && filter_var($email, FILTER_VALIDATE_EMAIL) ? $email : null;
    }

    private function take(string $key, int $limit): bool
    {
        Cache::add($key, 0, now()->addDays(2));

        return Cache::increment($key) <= $limit;
    }
}
