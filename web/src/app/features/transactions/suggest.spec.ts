import { test } from 'node:test';
import assert from 'node:assert/strict';
import { suggestCategories } from './suggest.ts';

const cats = ['Casa', 'Presentes e doações', 'Transporte', 'Viagem', 'Mercado', 'Saúde'].map((name) => ({ id: name, name }));
const ex = (description: string, category_id: string, n = 1) => Array.from({ length: n }, () => ({ description, category_id }));
const history = [
    ...ex('Uber', 'Transporte', 20),
    ...ex('Bilhete ', 'Transporte', 10),
    ...ex('Casa aluguel', 'Casa', 6),
    ...ex('Mercado da esquina', 'Mercado', 12),
    ...ex('Reserva hotel', 'Viagem', 2),
    ...ex('Farmácia', 'Saúde', 4),
];
const top = (d: string, h = history) => suggestCategories(d, h, cats);

test('palavra no fim da frase também sugere', () => {
    assert.ok(top('Casa, reserva, presente').includes('Presentes e doações'));
    assert.ok(top('Casa, reserva, presente', []).includes('Presentes e doações'), 'sem histórico, pelo nome da categoria');
    assert.equal(top('corrida de uber')[0], 'Transporte');
});

test('acento, caixa, plural e palavra pela metade', () => {
    assert.equal(top('FARMACIA')[0], 'Saúde');
    assert.equal(top('compra farmácias')[0], 'Saúde');
    assert.equal(top('compra farm')[0], 'Saúde');
    assert.equal(top('bilhete')[0], 'Transporte');
});

test('descrição já usada ganha das palavras soltas', () => {
    assert.equal(top('Uber presente', [...history, ...ex('Uber presente', 'Presentes e doações', 3)])[0], 'Presentes e doações');
});

test('sem pista não chuta; categoria de fora da lista (outro tipo, arquivada) não aparece', () => {
    assert.deepEqual(top('xyzzy'), []);
    assert.deepEqual(top('de 12'), []);
    assert.deepEqual(suggestCategories('Salário', ex('Salário', 'receita'), cats), []);
});
