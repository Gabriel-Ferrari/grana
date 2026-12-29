import { test } from 'node:test';
import assert from 'node:assert/strict';
import { edit, edits, forget, live, read, write } from './cache.ts';
import type { Tx } from './models';

const tx = (id: string, o: Partial<Tx> = {}) => ({ id, transfer_id: null, reviewed: false, ...o }) as Tx;
const later = <T>() => {
    let done!: (v: T) => void;
    return { p: new Promise<T>((r) => (done = r)), done: (v: T) => done(v) };
};
const ids = (l: Tx[]) => l.map((t) => t.id).join();
const pend = (t: Tx) => !t.reviewed;

test('busca que saiu antes da gravação não devolve o item à lista', async () => {
    edits.set(new Map());
    let rows = [tx('a'), tx('b')];
    const old = later<Tx[]>(),
        save = later<void>();
    const reading = read(
        () => old.p,
        (v) => (rows = v),
    );
    edit([['b', { reviewed: true }]]);
    const writing = write(save.p);
    assert.equal(ids(live(rows, pend)), 'a');
    old.done([tx('a'), tx('b')]); // resposta velha, com o b ainda pendente
    await reading;
    assert.equal(ids(live(rows, pend)), 'a');
    save.done();
    await writing;
    await read(
        async () => [tx('a')],
        (v) => (rows = v),
    );
    assert.equal(edits().size, 0, 'a rede já trouxe tudo');
    assert.equal(ids(live(rows, pend)), 'a');
});

test('duas buscas juntas: só zera quando a última termina', async () => {
    edits.set(new Map([['a', { reviewed: true }]]));
    const slow = later<Tx[]>();
    const second = read(
        () => slow.p,
        () => {},
    );
    await read(
        async () => [],
        () => {},
    );
    assert.equal(edits().size, 1);
    slow.done([]);
    await second;
    assert.equal(edits().size, 0);
});

test('nova entra, excluída sai (transferência sai com as duas pernas) e falha devolve', () => {
    edits.set(new Map());
    const rows = [tx('a'), tx('t1', { transfer_id: 'T' }), tx('t2', { transfer_id: 'T' })];
    edit([
        ['n', tx('n')],
        ['T', null],
    ]);
    assert.equal(ids(live(rows)), 'n,a');
    forget(['T']);
    assert.equal(ids(live(rows)), 'n,a,t1,t2');
});

test('duas alterações seguidas no mesmo lançamento valem as duas; desfazer a exclusão devolve a linha', () => {
    edits.set(new Map());
    const rows = [tx('a', { paid: false })];
    edit([['a', { paid: true }]]);
    edit([['a', { category_id: 'c' }]]);
    assert.deepEqual([live(rows)[0].paid, live(rows)[0].category_id], [true, 'c']);
    edit([['a', null]]);
    assert.equal(ids(live(rows)), '');
    edit([['a', rows[0]]]);
    assert.equal(ids(live(rows)), 'a');
});

test('busca que falha mantém as alterações na tela', async () => {
    edits.set(new Map([['a', null]]));
    await assert.rejects(
        read(
            () => Promise.reject(new Error('sem rede')),
            () => {},
        ),
    );
    assert.equal(edits().size, 1);
});
