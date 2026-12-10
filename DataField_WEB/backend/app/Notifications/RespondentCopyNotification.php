<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Domain\Notifications\ResponseNotificationSettings;
use App\Models\FormResponse;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Copia de sus respuestas al encuestado que la pidió al terminar (ver SendRespondentCopy).
 * Solo texto: sin fotos, audio, video, firmas ni ubicación, y sin enlaces a DataField (no tiene cuenta).
 */
class RespondentCopyNotification extends Notification implements ShouldQueue
{
    use Queueable;

    /** Si la respuesta se anuló antes de enviar el correo, la copia se descarta. */
    public bool $deleteWhenMissingModels = true;

    public function __construct(public FormResponse $response) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $form = $this->response->form;
        $title = (string) ($this->response->instrument_snapshot['title'] ?? $form->title);
        $escape = ResponseReceivedNotification::escape(...);

        $mail = (new MailMessage)
            ->subject(__('Copia de sus respuestas: :form', ['form' => $title]))
            ->greeting(__('Gracias por participar'))
            ->line(__('Esta es la copia de las respuestas que registró.'))
            ->line(__('Encuesta: :form', ['form' => $escape($title)]))
            ->line(__('Proyecto: :project', ['project' => $escape((string) $form->project?->name)]))
            ->line(__('Fecha: :date', ['date' => $this->response->created_at->setTimezone(ResponseNotificationSettings::TIMEZONE)->format('d/m/Y H:i')]));

        $answers = ResponseReceivedNotification::answers($this->response, true);
        if ($answers !== []) {
            $mail->line('**'.__('Sus respuestas').'**');
            foreach ($answers as [$label, $value]) {
                $mail->line('**'.$escape($label).':** '.$escape($value));
            }
        }

        return $mail
            ->line(__('Los archivos, firmas y ubicaciones no se incluyen en esta copia.'))
            ->line(__('Recibe este correo porque se pidió una copia de las respuestas al terminar la encuesta. Si no fue usted, puede ignorarlo.'));
    }
}
