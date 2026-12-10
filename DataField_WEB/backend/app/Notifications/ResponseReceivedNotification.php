<?php

declare(strict_types=1);

namespace App\Notifications;

use App\Domain\Notifications\ResponseNotificationSettings;
use App\Models\FormResponse;
use App\Models\ProjectZone;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

/**
 * Aviso de una respuesta nueva a un correo configurado (ver ResponseNotificationSettings).
 * Por defecto trae solo el resumen y el enlace a DataField; con «incluir respuestas», el texto de cada
 * respuesta. Los archivos (fotos, audio, video, firmas) nunca van en el correo.
 */
class ResponseReceivedNotification extends Notification implements ShouldQueue
{
    use Queueable;

    private const MAX_ANSWER_LENGTH = 500;

    /** Si la respuesta se anuló antes de enviar el correo, el aviso se descarta. */
    public bool $deleteWhenMissingModels = true;

    public function __construct(public FormResponse $response, public bool $includeAnswers) {}

    /** @return array<int, string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public static function responsesUrl(string $formId): string
    {
        return config('services.frontend_url').'/admin/forms/'.$formId.'/responses';
    }

    public function toMail(object $notifiable): MailMessage
    {
        $form = $this->response->form;
        $collector = $this->response->user?->name;
        $zoneId = $this->response->zoneId();
        $zone = $zoneId !== null ? ProjectZone::withTrashed()->whereKey($zoneId)->value('name') : null;

        $mail = (new MailMessage)
            ->subject(__('Nueva respuesta: :form', ['form' => $form->title]))
            ->greeting(__('Nueva respuesta recibida'))
            ->line(__('Formulario: :form', ['form' => self::escape($form->title)]))
            ->line(__('Proyecto: :project', ['project' => self::escape((string) $form->project?->name)]))
            ->line(__('Registrada por: :collector', ['collector' => self::escape($collector ?? __('Encuesta pública (sin sesión)'))]))
            ->line(__('Fecha: :date', ['date' => $this->response->created_at->setTimezone(ResponseNotificationSettings::TIMEZONE)->format('d/m/Y H:i')]));
        if (is_string($zone) && $zone !== '') {
            $mail->line(__('Zona: :zone', ['zone' => self::escape($zone)]));
        }

        if ($this->includeAnswers) {
            $mail->line('**'.__('Respuestas').'**');
            foreach (self::answers($this->response) as [$label, $value]) {
                $mail->line('**'.self::escape($label).':** '.self::escape($value));
            }
        }

        return $mail
            ->action(__('Ver respuestas en DataField'), self::responsesUrl($form->id))
            ->line(__('Recibe este correo porque está configurado como aviso de las respuestas de este formulario. Para dejar de recibirlo, pida al líder del proyecto o al administrador que lo quite.'));
    }

    /**
     * Pregunta y respuesta en texto, en el orden del instrumento con que se respondió.
     * Para el encuestado ($forRespondent) se omiten archivos y ubicación: no los necesita en su copia y
     * un correo puede reenviarse.
     *
     * @return list<array{0: string, 1: string}>
     */
    public static function answers(FormResponse $response, bool $forRespondent = false): array
    {
        $data = is_array($response->data) ? $response->data : [];
        $questions = $response->instrument_snapshot['questions'] ?? null;
        if (! is_array($questions)) {
            $questions = $response->form->questions()->get()->map->only(['id', 'type', 'label', 'order'])->all();
        }
        usort($questions, fn ($a, $b) => ($a['order'] ?? 0) <=> ($b['order'] ?? 0));
        $notes = is_array($data['_observaciones'] ?? null) ? $data['_observaciones'] : [];

        $answers = [];
        foreach ($questions as $question) {
            $type = $question['type'] ?? '';
            $value = $data[$question['id'] ?? ''] ?? null;
            if ($type === 'NOTE' || $value === null || $value === '' || $value === []) {
                continue;
            }
            if ($forRespondent && in_array($type, ['SIGNATURE', 'MULTIMEDIA', 'GPS'], true)) {
                continue;
            }
            $text = match ($type) {
                'SIGNATURE', 'MULTIMEDIA' => __('[archivo: véalo en DataField]'),
                'GPS' => is_array($value) ? trim(($value['latitude'] ?? $value['lat'] ?? '').', '.($value['longitude'] ?? $value['lng'] ?? ''), ', ') : '',
                'LIKERT' => self::likert($value, is_array($notes[$question['id']] ?? null) ? $notes[$question['id']] : []),
                default => is_array($value) ? implode(', ', array_map(fn ($item) => is_scalar($item) ? (string) $item : '', $value)) : (string) $value,
            };
            if ($text !== '') {
                $answers[] = [(string) ($question['label'] ?? ''), mb_strimwidth($text, 0, self::MAX_ANSWER_LENGTH, '…')];
            }
        }

        return $answers;
    }

    /**
     * @param  array<string, string>  $notes
     */
    private static function likert(mixed $value, array $notes): string
    {
        if (! is_array($value)) {
            return '';
        }
        $rows = [];
        foreach ($value as $row => $column) {
            $note = $notes[$row] ?? null;
            $rows[] = $row.': '.(is_scalar($column) ? $column : '').(is_string($note) && $note !== '' ? ' ('.$note.')' : '');
        }

        return implode('; ', $rows);
    }

    /** Texto escrito por el encuestado: sin HTML ni marcas de Markdown (no puede crear enlaces en el correo). */
    public static function escape(string $text): string
    {
        $text = str_replace(["\r\n", "\r", "\n"], ' ', strip_tags($text));

        // Las marcas que forman enlaces, imágenes, énfasis, código o HTML. Cada línea del correo empieza
        // con un rótulo fijo, así que «-», «+» o «1.» no pueden abrir una lista.
        return (string) preg_replace('/([\\\\`*_\[\]()<>!|~#])/', '\\\\$1', $text);
    }
}
