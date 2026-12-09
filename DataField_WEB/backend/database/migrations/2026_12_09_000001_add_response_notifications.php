<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Avisos por correo de las respuestas recibidas (`App\Domain\Notifications\ResponseNotificationSettings`):
 * - forms.response_notifications: correos que fija el superadministrador para un formulario.
 * - projects.response_notifications: correo que fija el líder para todos los formularios del proyecto.
 * Nunca se envían al encuestado (los modelos los ocultan en su JSON).
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('forms', function (Blueprint $table) {
            $table->json('response_notifications')->nullable();
        });
        Schema::table('projects', function (Blueprint $table) {
            $table->json('response_notifications')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('forms', function (Blueprint $table) {
            $table->dropColumn('response_notifications');
        });
        Schema::table('projects', function (Blueprint $table) {
            $table->dropColumn('response_notifications');
        });
    }
};
