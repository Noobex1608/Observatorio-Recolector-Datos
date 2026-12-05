<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * El texto de una pregunta (sobre todo las notas de presentación o instrucciones) puede pasar de
 * 255 caracteres. Con varchar(255) PostgreSQL rechazaba el borrador entero y el editor mostraba
 * «Server Error» sin decir qué pregunta era. Pasa a text, como la descripción del formulario.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('form_questions', function (Blueprint $table) {
            $table->text('label')->change();
        });
    }

    public function down(): void
    {
        Schema::table('form_questions', function (Blueprint $table) {
            $table->string('label')->change();
        });
    }
};
