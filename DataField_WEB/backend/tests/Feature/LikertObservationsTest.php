<?php

declare(strict_types=1);

namespace Tests\Feature;

use App\Domain\Forms\Services\FormResponseValidator;
use App\Models\Form;
use App\Models\FormResponse;
use App\Models\Project;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Validation\ValidationException;
use Laravel\Sanctum\Sanctum;
use Tests\TestCase;

/** Matriz Likert con columna de observaciones: texto libre por fila, aparte de la escala. */
class LikertObservationsTest extends TestCase
{
    use RefreshDatabase;

    private function likertForm(User $owner, bool $observations = true): array
    {
        $project = Project::create(['name' => 'Proyecto Likert']);
        $form = Form::create([
            'project_id' => $project->id, 'user_id' => $owner->id,
            'title' => 'Valoración', 'state' => 'DEPLOYED',
        ]);
        $question = $form->questions()->create([
            'type' => 'LIKERT', 'label' => 'Matriz', 'required' => true, 'order' => 1,
            'options' => ['rows' => ['Pertinencia', 'Rigor'], 'columns' => ['1', '2', '3', '4', '5']],
            'properties' => $observations ? ['likert_observations' => true, 'likert_observations_label' => 'Observaciones'] : [],
        ]);

        return [$form, $question];
    }

    public function test_accepts_text_per_row_and_rejects_invalid_observations(): void
    {
        [$form, $question] = $this->likertForm(User::factory()->create(['rol' => User::ROLE_PROJECT]));
        $validator = new FormResponseValidator;
        $questions = $form->questions()->get();
        $answer = ['Pertinencia' => '4', 'Rigor' => '5'];

        $validator->validate($questions, [$question->id => $answer, '_observaciones' => [
            $question->id => ['Pertinencia' => 'Falta incluir datos de tesis.'],
        ]]);
        $validator->validate($questions, [$question->id => $answer, '_observaciones' => []]);

        foreach ([
            'texto suelto',
            [$question->id => ['Fila inexistente' => 'x']],
            [$question->id => ['Rigor' => str_repeat('a', 2001)]],
            [$question->id => ['Rigor' => 5]],
            ['otra-pregunta' => ['Rigor' => 'x']],
        ] as $invalid) {
            try {
                $validator->validate($questions, [$question->id => $answer, '_observaciones' => $invalid]);
                $this->fail('Se aceptaron observaciones inválidas: '.json_encode($invalid));
            } catch (ValidationException $e) {
                $this->assertArrayHasKey('data._observaciones', $e->errors());
            }
        }
    }

    public function test_rejects_observations_when_the_question_has_no_observations_column(): void
    {
        [$form, $question] = $this->likertForm(User::factory()->create(['rol' => User::ROLE_PROJECT]), false);

        $this->expectException(ValidationException::class);
        (new FormResponseValidator)->validate($form->questions()->get(), [
            $question->id => ['Pertinencia' => '4', 'Rigor' => '5'],
            '_observaciones' => [$question->id => ['Rigor' => 'Nota']],
        ]);
    }

    public function test_export_adds_an_observations_column_after_each_row(): void
    {
        $owner = User::factory()->create(['rol' => User::ROLE_PROJECT]);
        [$form, $question] = $this->likertForm($owner);
        FormResponse::create(['form_id' => $form->id, 'user_id' => $owner->id, 'data' => [
            $question->id => ['Pertinencia' => '4', 'Rigor' => '5'],
            '_observaciones' => [$question->id => ['Rigor' => 'Mejorar las series temporales']],
        ]]);
        Sanctum::actingAs($owner);

        $csv = $this->get("/api/forms/{$form->id}/export?format=csv")->assertOk()->streamedContent();
        $rows = array_map('str_getcsv', explode("\n", trim(preg_replace('/^\xEF\xBB\xBF/', '', $csv))));
        $headers = $rows[0];
        $record = array_combine($headers, $rows[1]);

        $position = array_search('Matriz/Pertinencia', $headers, true);
        $this->assertSame('Matriz/Pertinencia/Observaciones', $headers[$position + 1]);
        $this->assertSame('4', $record['Matriz/Pertinencia']);
        $this->assertSame('', $record['Matriz/Pertinencia/Observaciones']);
        $this->assertSame('5', $record['Matriz/Rigor']);
        $this->assertSame('Mejorar las series temporales', $record['Matriz/Rigor/Observaciones']);
    }
}
