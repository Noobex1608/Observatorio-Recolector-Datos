<?php

declare(strict_types=1);

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Resumen diario de respuestas para un correo: una línea por formulario con lo recibido el día anterior.
 * Un solo correo por destinatario, aunque reciba avisos de varios formularios.
 */
class ResponsesDailySummaryNotification extends Notification implements ShouldQueue
{
    use Queueable;

    /**
     * @param  list<array{form_id: string, title: string, project: string, count: int}>  $forms
     */
    public function __construct(public string $day, public array $forms) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $total = array_sum(array_column($this->forms, 'count'));
        $mail = (new MailMessage)
            ->subject(trans_choice('Resumen del :day: :count respuesta|Resumen del :day: :count respuestas', $total, ['day' => $this->day, 'count' => $total]))
            ->greeting(__('Respuestas recibidas el :day', ['day' => $this->day]));

        foreach ($this->forms as $form) {
            $mail->line(trans_choice(':form (:project): :count respuesta|:form (:project): :count respuestas', $form['count'], [
                'form' => ResponseReceivedNotification::escape($form['title']),
                'project' => ResponseReceivedNotification::escape($form['project']),
                'count' => $form['count'],
            ]));
        }
        if (count($this->forms) === 1) {
            $mail->action(__('Ver respuestas en DataField'), ResponseReceivedNotification::responsesUrl($this->forms[0]['form_id']));
        } else {
            $mail->action(__('Abrir DataField'), config('services.frontend_url').'/admin/dashboard');
        }

        return $mail->line(__('Recibe este correo porque está configurado como aviso de las respuestas de estos formularios. Para dejar de recibirlo, pida al líder del proyecto o al administrador que lo quite.'));
    }
}
