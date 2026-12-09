<?php

declare(strict_types=1);

namespace App\Domain\Notifications;

use App\Models\Form;
use App\Models\Project;

/**
 * Avisos por correo de las respuestas recibidas. Se configuran en dos lugares y se suman:
 * - Formulario (`forms.response_notifications`): solo el superadministrador, p. ej. una alerta a un correo externo.
 * - Proyecto (`projects.response_notifications`): el líder; vale para todos los formularios del proyecto.
 *
 * Forma guardada: `{ enabled, emails: string[], mode: 'instant'|'daily', include_answers }`.
 * - instant: un correo por respuesta (con tope diario por formulario, ver INSTANT_DAILY_LIMIT).
 * - daily: un resumen a las 07:00 (hora de Ecuador) con las respuestas del día anterior.
 * - include_answers: el correo instantáneo trae el texto de las respuestas; por defecto solo un resumen y
 *   el enlace a DataField (que pide iniciar sesión). Fotos, audio, video y firmas nunca van en el correo.
 *
 * El encuestado nunca ve estos correos: no salen en el JSON del formulario ni del proyecto.
 */
final class ResponseNotificationSettings
{
    public const MODES = ['instant', 'daily'];

    public const MAX_EMAILS = 10;

    /** Correos instantáneos por formulario y día; el resto del día se avisa en el resumen del día siguiente. */
    public const INSTANT_DAILY_LIMIT = 100;

    /** Zona horaria del resumen diario (la app trabaja en UTC). */
    public const TIMEZONE = 'America/Guayaquil';

    /** @return array<string, mixed> */
    public static function rules(): array
    {
        return [
            'enabled' => 'required|boolean',
            'emails' => 'present|array|max:'.self::MAX_EMAILS,
            'emails.*' => 'required|string|email:rfc|max:254|distinct:ignore_case',
            'mode' => 'required|in:'.implode(',', self::MODES),
            'include_answers' => 'required|boolean',
        ];
    }

    /** @return array{enabled: bool, emails: list<string>, mode: string, include_answers: bool} */
    public static function defaults(): array
    {
        return ['enabled' => false, 'emails' => [], 'mode' => 'instant', 'include_answers' => false];
    }

    /**
     * Configuración guardada, completada con los valores por defecto.
     *
     * @return array{enabled: bool, emails: list<string>, mode: string, include_answers: bool}
     */
    public static function of(Form|Project|null $owner): array
    {
        $stored = is_array($owner?->response_notifications) ? $owner->response_notifications : [];
        $settings = array_merge(self::defaults(), array_intersect_key($stored, self::defaults()));
        $settings['emails'] = self::cleanEmails(is_array($settings['emails']) ? $settings['emails'] : []);
        $settings['mode'] = in_array($settings['mode'], self::MODES, true) ? $settings['mode'] : 'instant';
        $settings['enabled'] = $settings['enabled'] === true;
        $settings['include_answers'] = $settings['include_answers'] === true;

        return $settings;
    }

    /**
     * Lo que se guarda a partir de una petición ya validada.
     *
     * @param  array<string, mixed>  $input
     * @return array{enabled: bool, emails: list<string>, mode: string, include_answers: bool}
     */
    public static function normalize(array $input): array
    {
        $emails = self::cleanEmails($input['emails'] ?? []);

        return [
            // Sin correos no hay a quién avisar.
            'enabled' => (bool) ($input['enabled'] ?? false) && $emails !== [],
            'emails' => $emails,
            'mode' => (string) $input['mode'],
            'include_answers' => (bool) ($input['include_answers'] ?? false),
        ];
    }

    /**
     * Destinatarios de un formulario en un modo, sumando formulario y proyecto, sin repetir.
     * Si un correo está en los dos con distinto modo o detalle, gana la configuración del formulario.
     *
     * @return array<string, bool> correo => incluir respuestas
     */
    public static function recipients(Form $form, string $mode): array
    {
        $byEmail = [];
        foreach ([self::of($form), self::of($form->project)] as $settings) {
            if (! $settings['enabled']) {
                continue;
            }
            foreach ($settings['emails'] as $email) {
                $byEmail[$email] ??= $settings;
            }
        }

        $recipients = [];
        foreach ($byEmail as $email => $settings) {
            if ($settings['mode'] === $mode) {
                $recipients[$email] = $settings['include_answers'];
            }
        }

        return $recipients;
    }

    /**
     * @param  array<int, mixed>  $emails
     * @return list<string>
     */
    private static function cleanEmails(array $emails): array
    {
        $clean = [];
        foreach ($emails as $email) {
            if (is_string($email) && ($email = mb_strtolower(trim($email))) !== '' && filter_var($email, FILTER_VALIDATE_EMAIL)) {
                $clean[$email] = true;
            }
        }

        return array_slice(array_keys($clean), 0, self::MAX_EMAILS);
    }
}
