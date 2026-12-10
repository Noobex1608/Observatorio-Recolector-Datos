<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Copia de sus respuestas al encuestado (`App\Application\Responses\Services\SendRespondentCopy`).
 * La activa o desactiva el líder del proyecto; vale para todos los formularios del proyecto.
 * El correo del encuestado no se guarda: solo se usa para enviar la copia.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->boolean('respondent_copy')->default(false);
        });
    }

    public function down(): void
    {
        Schema::table('projects', function (Blueprint $table) {
            $table->dropColumn('respondent_copy');
        });
    }
};
