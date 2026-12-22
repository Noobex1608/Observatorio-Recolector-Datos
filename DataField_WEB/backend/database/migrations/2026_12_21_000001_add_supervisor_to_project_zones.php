<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Supervisor de la zona: lo elige el líder entre los del proyecto y solo reparte sus encuestadores. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('project_zones', function (Blueprint $table) {
            $table->foreignId('supervisor_id')->nullable()->index()->constrained('users')->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('project_zones', function (Blueprint $table) {
            $table->dropConstrainedForeignId('supervisor_id');
        });
    }
};
