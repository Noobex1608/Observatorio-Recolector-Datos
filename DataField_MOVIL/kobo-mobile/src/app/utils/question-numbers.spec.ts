import { numerarPreguntas } from './question-numbers';

describe('numerarPreguntas', () => {
  it('numera por sección (N.1, N.2) y las subpreguntas con un nivel más', () => {
    const numeros = numerarPreguntas([
      { id: 'a', order: 0, section_name: 'Perfil' },
      { id: 'b', order: 1, section_name: 'Perfil' },
      { id: 'b1', order: 2, section_name: 'Perfil', parent_question_id: 'b' },
      { id: 'c', order: 3, section_name: 'Evaluación' },
      { id: 'd', order: 4, section_name: 'Evaluación' },
    ]);

    expect(numeros.get('a')).toBe('1.1');
    expect(numeros.get('b')).toBe('1.2');
    expect(numeros.get('b1')).toBe('1.2.1');
    expect(numeros.get('c')).toBe('2.1');
    expect(numeros.get('d')).toBe('2.2');
  });

  it('deja la numeración simple para preguntas sin sección', () => {
    const numeros = numerarPreguntas([
      { id: 'a', order: 0, section_name: null },
      { id: 'b', order: 1, section_name: '' },
    ]);

    expect(numeros.get('a')).toBe('1');
    expect(numeros.get('b')).toBe('2');
  });
});
