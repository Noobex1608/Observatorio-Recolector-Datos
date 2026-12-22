<?php

declare(strict_types=1);

namespace Tests\Unit;

use App\Domain\Forms\Services\FormFlowEngine;
use App\Domain\Forms\Services\FormResponseValidator;
use App\Models\FormQuestion;
use Illuminate\Validation\ValidationException;
use Tests\TestCase;

class FormFlowAndResponseValidationTest extends TestCase
{
    public function test_branch_skips_unvisited_required_question(): void
    {
        $first = $this->question('first', 1, 'SINGLE_CHOICE', ['Sí', 'No'], true);
        $first->branch_rules = [['option_index' => 1, 'action' => 'GO_TO', 'next_question_id' => 'last']];
        $skipped = $this->question('skipped', 2, 'TEXT', [], true);
        $last = $this->question('last', 3, 'NUMBER', [], true);
        $questions = collect([$first, $skipped, $last]);
        $answers = ['first' => 'No', 'last' => 0];

        $active = (new FormFlowEngine)->calculateActiveQuestions($questions, $answers, true);
        $this->assertSame(['first', 'last'], $active->pluck('id')->all());
        (new FormResponseValidator)->validate($active, $answers, null, $questions);
    }

    public function test_jump_target_is_shared_when_some_option_continues(): void
    {
        $first = $this->question('first', 1, 'SINGLE_CHOICE', ['A', 'B', 'C'], true);
        $first->branch_rules = [
            ['option_index' => 0, 'action' => 'CONTINUE', 'next_question_id' => null],
            ['option_index' => 2, 'action' => 'GO_TO', 'next_question_id' => 'likert'],
        ];
        $questions = collect([$first, $this->question('detail', 2, 'TEXT', [], true),
            $this->question('likert', 3, 'TEXT', [], true), $this->question('last', 4, 'TEXT', [], true)]);
        $flow = fn (string $answer) => (new FormFlowEngine)->calculateActiveQuestions($questions, ['first' => $answer])->pluck('id')->all();

        $this->assertSame(['first', 'detail', 'likert', 'last'], $flow('A'));
        $this->assertSame(['first', 'detail', 'likert', 'last'], $flow('B'));
        $this->assertSame(['first', 'likert', 'last'], $flow('C'));
    }

    public function test_exclusive_branches_do_not_mix(): void
    {
        $first = $this->question('first', 1, 'SINGLE_CHOICE', ['A', 'B'], true);
        $first->branch_rules = [
            ['option_index' => 0, 'action' => 'GO_TO', 'next_question_id' => 'a'],
            ['option_index' => 1, 'action' => 'GO_TO', 'next_question_id' => 'b'],
        ];
        $questions = collect([$first, $this->question('a', 2, 'TEXT', [], true),
            $this->question('b', 3, 'TEXT', [], true), $this->question('last', 4, 'TEXT', [], true)]);

        $this->assertSame(['first', 'a', 'last'],
            (new FormFlowEngine)->calculateActiveQuestions($questions, ['first' => 'A'])->pluck('id')->all());
    }

    public function test_rejects_unknown_fields_invalid_dates_and_incomplete_ranking(): void
    {
        $date = $this->question('date', 1, 'DATE', [], true);
        $ranking = $this->question('ranking', 2, 'RANKING', ['A', 'B'], true);

        try {
            (new FormResponseValidator)->validate(collect([$date, $ranking]), [
                'date' => '2026-02-30', 'ranking' => ['A'], 'unexpected' => 'valor',
            ]);
            $this->fail('Se aceptó una respuesta inválida.');
        } catch (ValidationException $error) {
            $this->assertArrayHasKey('data.date', $error->errors());
            $this->assertArrayHasKey('data.ranking', $error->errors());
            $this->assertArrayHasKey('data.unexpected', $error->errors());
        }
    }

    private function question(string $id, int $order, string $type, array $options, bool $required): FormQuestion
    {
        $question = new FormQuestion([
            'order' => $order, 'type' => $type, 'label' => $id,
            'options' => $options, 'required' => $required,
        ]);
        $question->id = $id;

        return $question;
    }
}
