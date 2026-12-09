<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Form extends Model
{
    use HasFactory, HasUuids, SoftDeletes;

    protected $fillable = [
        'instrument_locked', 'draft_revision',
        'title',
        'description',
        'user_id',
        'project_id',
        'state',
        'link_uuid',
        'step_by_step',
        'require_consent',
        'consent_text',
        'start_date',
        'end_date',
    ];

    protected $casts = [
        'instrument_locked' => 'boolean',
        'draft_revision' => 'integer',
        'step_by_step' => 'boolean',
        'require_consent' => 'boolean',
        'start_date' => 'date:Y-m-d',
        'end_date' => 'date:Y-m-d',
        'response_notifications' => 'array',
    ];

    /** Correos de aviso: solo los ve y cambia el superadministrador; nunca llegan al encuestado. */
    protected $hidden = ['response_notifications'];

    public function owner()
    {
        return $this->belongsTo(User::class, 'user_id');
    }

    public function project()
    {
        return $this->belongsTo(Project::class);
    }

    public function technicalSheet()
    {
        return $this->hasOne(FormTechnicalSheet::class);
    }

    public function zones()
    {
        return $this->hasMany(ProjectZone::class);
    }

    public function questions()
    {
        return $this->hasMany(FormQuestion::class)->orderBy('order', 'asc');
    }

    public function responses()
    {
        return $this->hasMany(FormResponse::class);
    }

    public function shares()
    {
        return $this->hasMany(FormUserShare::class);
    }
}
