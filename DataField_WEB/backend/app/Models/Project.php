<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\SoftDeletes;

class Project extends Model
{
    use HasFactory, HasUuids, SoftDeletes;

    protected $fillable = [
        'name',
        'description',
        'created_by',
    ];

    protected $casts = [
        'response_notifications' => 'array',
        // El encuestado puede pedir una copia de sus respuestas por correo (lo decide el líder).
        'respondent_copy' => 'boolean',
    ];

    /** Correo de aviso que fija el líder: no sale en el JSON del proyecto (lo ven encuestadores). */
    protected $hidden = ['response_notifications'];

    public function creator()
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    public function leaders()
    {
        return $this->belongsToMany(User::class, 'project_user_leaders')->withTimestamps();
    }

    public function delegates()
    {
        return $this->belongsToMany(User::class, 'project_user_delegates')->withTimestamps();
    }

    public function supervisors()
    {
        return $this->belongsToMany(User::class, 'project_user_supervisors')->withTimestamps();
    }

    public function forms()
    {
        return $this->hasMany(Form::class);
    }

    public function collectors()
    {
        return $this->belongsToMany(User::class, 'project_collectors')
            ->withPivot('is_active')->withTimestamps();
    }

    public function technicalSheet()
    {
        return $this->hasOne(ProjectTechnicalSheet::class);
    }

    public function zones()
    {
        return $this->hasMany(ProjectZone::class);
    }
}
