// Rodar: node --test supabase/functions/pluggy/map.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { billMoves, billTotals, mapCategory, orphanCutoff, reconcile, stalePending, toRow, type PluggyTx } from './map.ts';

const ctxCard = { user_id: 'u', account_id: null, card_id: 'card', paysCard: null, invoices: [] };
const ctxAcc = {
    user_id: 'u',
    account_id: 'acc',
    card_id: null,
    paysCard: 'card',
    invoices: [{ invoice_date: '2026-11-05' }, { invoice_date: '2026-12-05' }],
};
const tx = (o: Partial<PluggyTx>): PluggyTx => ({
    id: 't1',
    description: 'X',
    amount: 10,
    date: '2026-11-02T15:00:00.000Z',
    type: 'DEBIT',
    status: 'POSTED',
    ...o,
});

test('compra no cartão vira despesa com parcela e data no fuso BR', () => {
    const r = toRow(
        tx({
            id: 'a',
            description: 'MERCADAO ATACAD',
            amount: 96.16,
            date: '2026-10-24T02:00:00.000Z',
            creditCardMetadata: { installmentNumber: 2, totalInstallments: 4 },
        }),
        ctxCard,
    )!;
    assert.equal(r.amount, -9616);
    assert.equal(r.date, '2026-10-23'); // 02h UTC = 23h do dia anterior em Brasília
    assert.equal(r.ext_id, 'pluggy:a');
    assert.deepEqual([r.installment, r.installments], [2, 4]);
});

test('pendente é ignorado; pagamento recebido no cartão é ignorado', () => {
    assert.equal(toRow(tx({ status: 'PENDING' }), ctxCard), null);
    assert.equal(toRow(tx({ type: 'CREDIT', description: 'Pagamento recebido' }), ctxCard), null);
    assert.ok(toRow(tx({ type: 'CREDIT', description: 'Estorno loja' }), ctxCard)!.amount > 0);
});

test('pagamento de fatura na conta liga ao cartão e à fatura mais próxima', () => {
    const r = toRow(tx({ description: 'PAGTO CARTAO CREDITO', amount: -1454.49, date: '2026-11-04T13:00:00.000Z' }), ctxAcc)!;
    assert.equal(r.pays_card_id, 'card');
    assert.equal(r.invoice_date, '2026-11-05');
    assert.equal(r.amount, -145449);
});

test('reconcilia com lançamento de notificação (mesmo valor, ±2 dias)', () => {
    const rows = [
        { ext_id: 'pluggy:1', amount: -4590, date: '2026-11-03' },
        { ext_id: 'pluggy:2', amount: -1000, date: '2026-11-03' },
        { ext_id: 'pluggy:3', amount: -500, date: '2026-11-03' },
    ];
    const existing = [
        { id: 'n1', amount: -4590, date: '2026-11-02', ext_id: null }, // veio da notificação
        { id: 'old', amount: -500, date: '2026-11-03', ext_id: 'pluggy:3' }, // já sincronizado
    ];
    const { merges, inserts } = reconcile(rows, existing);
    assert.deepEqual(merges, [{ id: 'n1', ext_id: 'pluggy:1' }]);
    assert.deepEqual(
        inserts.map((r) => r.ext_id),
        ['pluggy:2'],
    );
});

test('não duplica o que veio do import do Organizze', () => {
    const rows = [
        { ext_id: 'pluggy:9', amount: -6500, date: '2026-10-31' },
        { ext_id: 'pluggy:10', amount: -4000, date: '2026-10-31' },
    ];
    const existing = [{ id: 'o1', amount: -6500, date: '2026-10-30', ext_id: 'org:tx:123' }];
    const { merges, inserts, skipped } = reconcile(rows, existing);
    assert.deepEqual(merges, []);
    assert.equal(skipped, 1);
    assert.deepEqual(
        inserts.map((r) => r.ext_id),
        ['pluggy:10'],
    );
});

test('baixa automática da poupança vira transferência (não é receita)', () => {
    const r = toRow(tx({ id: 'p1', type: 'CREDIT', amount: 1349.69, description: 'BAIXA AUTOMAT POUPANCA* - DO' }), ctxAcc)!;
    assert.ok(r.transfer_id);
    assert.equal(
        r.transfer_id,
        toRow(tx({ id: 'p1', type: 'CREDIT', amount: 1349.69, description: 'BAIXA AUTOMAT POUPANCA* - DO' }), ctxAcc)!.transfer_id,
    );
    assert.equal(toRow(tx({ id: 'p2', description: 'LELLO CONDOMINIOS LTDA', amount: -1349.69 }), ctxAcc)!.transfer_id, null);
    assert.ok(toRow(tx({ id: 'p3', description: 'BAIXA AUTOM C CORRENTE* - DOCTO: 528432', amount: -50 }), ctxAcc)!.transfer_id);
    assert.equal(toRow(tx({ id: 'p4', type: 'CREDIT', description: 'PIX RECEBIDO - REM  JULIA', amount: 10 }), ctxAcc)!.transfer_id, null);
});

test('corrente + poupança na mesma conta: baixa automática não lança; o resto lança', () => {
    const ctx = { ...ctxAcc, skipInternal: true };
    assert.equal(toRow(tx({ id: 'q1', type: 'CREDIT', amount: 50, description: 'BAIXA AUTOMAT POUPANCA* - DOCTO: 528432' }), ctx), null);
    assert.equal(toRow(tx({ id: 'q2', amount: -50, description: 'BAIXA AUTOM C CORRENTE* - DOCTO: 528432' }), ctx), null);
    assert.ok(toRow(tx({ id: 'q3', type: 'CREDIT', amount: 1349.69, description: 'PIX RECEBIDO - REM  JULIA' }), ctx));
});

test('cartão: pendente recente entra (ext pending), antigo não; pagamento antecipado/boleto é ignorado', () => {
    const ctx = { ...ctxCard, pendingSince: '2026-10-01' };
    assert.equal(
        toRow(tx({ id: 'pe1', status: 'PENDING', date: '2026-10-25T15:00:00.000Z', description: 'STEAMGAMES.COM' }), ctx)!.ext_id,
        'pluggy:pending:pe1',
    );
    assert.equal(toRow(tx({ id: 'pe2', status: 'PENDING', date: '2026-07-24T15:00:00.000Z' }), ctx), null);
    assert.equal(toRow(tx({ type: 'CREDIT', description: 'PAGTO ANTECIPADO PIX' }), ctx), null);
    assert.equal(toRow(tx({ type: 'CREDIT', description: 'PAGAMENTO-BOLETO BANCARIO' }), ctx), null);
    assert.ok(toRow(tx({ type: 'CREDIT', description: 'CREDITO NA FATURA COOPERA', amount: 17.16 }), ctx)!.amount > 0);
});

test('conta: compra pendente entra (o banco já descontou); pagamento agendado para depois, não', () => {
    const ctx = { ...ctxAcc, pendingSince: '2026-11-15', pendingUntil: '2026-12-29' };
    const pe = (date: string) => toRow(tx({ id: 'c1', status: 'PENDING', date: date + 'T15:00:00.000Z' }), ctx);
    assert.equal(pe('2026-12-29')!.ext_id, 'pluggy:pending:c1');
    assert.equal(pe('2026-12-29')!.account_id, 'acc');
    assert.equal(pe('2027-01-05'), null);
    assert.equal(pe('2026-11-14'), null);
});

test('conta: pendente que sumiu sai, mas o que a pessoa lançou fica solto do banco', () => {
    const s = (id: string, source: string) => ({ id, source, amount: -100, date: '2026-12-20', ext_id: 'pluggy:pending:' + id });
    const stale = [s('banco', 'openfinance'), s('meu', 'manual')];
    assert.deepEqual(stalePending(stale, [], [], true), { merges: [], keep: ['meu'], drop: ['banco'] });
    assert.deepEqual(stalePending(stale, [], []).drop, ['banco', 'meu']); // cartão: como antes
});

test('pendente confirmado pelo banco com id novo: junta, não duplica', () => {
    const existing = [{ id: 'g1', amount: -20930, date: '2026-10-25', ext_id: 'pluggy:pending:pe1' }];
    const { merges, inserts } = reconcile([{ ext_id: 'pluggy:po9', amount: -20930, date: '2026-10-27' }], existing);
    assert.deepEqual(merges, [{ id: 'g1', ext_id: 'pluggy:po9' }]);
    assert.equal(inserts.length, 0);
    // o mesmo pendente chegando de novo: já conhecido
    assert.equal(reconcile([{ ext_id: 'pluggy:pending:pe1', amount: -20930, date: '2026-10-25' }], existing).inserts.length, 0);
});

test('categoria da Pluggy -> categoria do grana', () => {
    const cats = [
        { id: 'c1', name: 'Mercado', kind: 'expense' },
        { id: 'c2', name: 'Salário', kind: 'income' },
    ];
    assert.equal(mapCategory('Groceries', 'expense', cats), 'c1');
    assert.equal(mapCategory('Salary', 'income', cats), 'c2');
    assert.equal(mapCategory('Unknown thing', 'expense', cats), null);
});

test('débito postado 3 dias depois junta; o de data mais perto ganha', () => {
    const existing = [
        { id: 'longe', amount: -14600, date: '2026-11-19', ext_id: null },
        { id: 'perto', amount: -14600, date: '2026-11-20', ext_id: null },
    ];
    const { merges, inserts } = reconcile([{ ext_id: 'pluggy:v', amount: -14600, date: '2026-11-23' }], existing);
    assert.deepEqual(merges, [{ id: 'perto', ext_id: 'pluggy:v' }]);
    assert.equal(inserts.length, 0);
});

test('parcela futura: junta com a mesma parcela do grana mesmo com data de outro mês', () => {
    const existing = [
        { id: 'p1', amount: -53450, date: '2026-11-26', ext_id: 'pluggy:a1', installment: 1, installments: 2 },
        { id: 'p2', amount: -53450, date: '2026-12-26', ext_id: null, installment: 2, installments: 2 },
    ];
    const row = { ext_id: 'pluggy:pending:a2', amount: -53450, date: '2026-11-28', installment: 2, installments: 2 };
    assert.deepEqual(reconcile([row], existing).merges, [{ id: 'p2', ext_id: 'pluggy:pending:a2' }]);
    // 1/2 do grana ainda sem ext_id: a 2/2 do banco (2 dias depois) não pode juntar com ela
    const both = reconcile(
        [row, { ext_id: 'pluggy:a1', amount: -53450, date: '2026-11-26', installment: 1, installments: 2 }],
        [{ ...existing[0], ext_id: null }, existing[1]],
    );
    assert.deepEqual(both.merges, [
        { id: 'p2', ext_id: 'pluggy:pending:a2' },
        { id: 'p1', ext_id: 'pluggy:a1' },
    ]);
    // sem ser parcela, 28 dias não junta
    assert.equal(reconcile([{ ...row, installment: null, installments: null }], existing).inserts.length, 1);
});

test('fatura pelo billId: as da beirada vão para a fatura da maioria; sem maioria não mexe', () => {
    const r = (id: string, bill: string, invoice_date: string) => ({ id, bill, invoice_date, date: '2026-11-20' });
    const rows = [
        r('a', 'B', '2026-12-05'),
        r('b', 'B', '2026-12-05'),
        r('c', 'B', '2027-01-05'), // compra do dia 24, banco fechou dia 25
        r('d', 'C', '2027-01-05'),
    ];
    const { moves, invoiceOf } = billMoves(rows, 5);
    assert.deepEqual(moves, [{ id: 'c', invoice_date: '2026-12-05' }]);
    assert.deepEqual(
        [...invoiceOf],
        [
            ['B', '2026-12-05'],
            ['C', '2027-01-05'],
        ],
    );
    assert.deepEqual(billMoves([r('a', 'B', '2026-12-05'), r('b', 'B', '2027-01-05')], 5).moves, []);
    // fatura já vencida: não reescreve o passado
    assert.deepEqual(billMoves(rows, 5, '2026-12-06').moves, []);
});

test('fatura fechada sem a compra: do dia da última cobrada em diante vai para a próxima', () => {
    const r = (id: string, bill: string | null, date: string) => ({ id, bill, date, invoice_date: '2027-01-05' });
    const rows = [
        r('a', 'B', '2026-12-10'),
        r('b', 'B', '2026-12-23'),
        r('nova', null, '2026-12-23'), // o banco fechou no dia 23 e deixou esta para a próxima
        r('antiga', null, '2026-12-15'), // no meio da fatura: não mexe
    ];
    assert.deepEqual(billMoves(rows, 5, '2026-12-29').moves, [{ id: 'nova', invoice_date: '2027-02-05' }]);
    // vencimento dia 31: mês curto usa o último dia
    const jan = rows.map((x) => ({ ...x, invoice_date: '2027-01-31' }));
    assert.deepEqual(billMoves(jan, 31).moves, [{ id: 'nova', invoice_date: '2027-02-28' }]);
});

test('pendente que sumiu: parcela confirmada com data antiga junta; parcela sem par fica; à vista sem par sai', () => {
    const e = (id: string, amount: number, date: string, installment: number | null = null) => ({
        id,
        amount,
        date,
        installment,
        installments: installment && 2,
        ext_id: `pluggy:pending:${id}`,
    });
    const posted = [{ amount: -53450, date: '2026-11-26', ext_id: 'pluggy:novo', installment: 2, installments: 2 }];
    const stale = [e('relogio', -53450, '2026-12-26', 2), e('outra', -9900, '2026-12-26', 2), e('uber', -2390, '2026-12-26')];
    assert.deepEqual(stalePending(stale, posted, []), {
        merges: [{ id: 'relogio', ext_id: 'pluggy:novo' }],
        keep: ['outra'],
        drop: ['uber'],
    });
    // o confirmado já está no grana: não repete o ext_id
    const known = [{ ...e('k', -53450, '2026-11-26', 2), ext_id: 'pluggy:novo' }];
    assert.deepEqual(stalePending(stale, posted, known).merges, []);
});

test('total da fatura do banco: compras − estornos, sem pagamentos', () => {
    const m = (billId: string) => ({ billId });
    const t = billTotals([
        tx({ id: '1', amount: 4555.91, creditCardMetadata: m('B') }),
        tx({ id: '2', amount: -99.9, type: 'CREDIT', description: 'MERCADOLIVRE*BSMIXCOMERCI', creditCardMetadata: m('B') }),
        tx({ id: '3', amount: -1730.12, type: 'CREDIT', description: 'PAGTO ANTECIPADO PIX', creditCardMetadata: m('B') }),
        tx({ id: '4', amount: -533.85, type: 'CREDIT', description: 'Pagamento recebido', creditCardMetadata: m('B') }),
        tx({ id: '5', amount: 37.18, status: 'PENDING' }), // fatura aberta: sem billId
    ]);
    assert.deepEqual([...t], [['B', 445601]]);
});

test('compra da notificação sem par no banco: apaga só com 3 dias e até o dado mais novo do banco', () => {
    const at = (d: string) => tx({ date: `${d}T15:00:00.000Z` });
    assert.equal(orphanCutoff([at('2026-12-10'), at('2026-12-17')], '2026-12-18'), '2026-12-15');
    // banco parado desde 12/12: não sabe o que veio depois
    assert.equal(orphanCutoff([at('2026-12-01'), at('2026-12-12')], '2026-12-18'), '2026-12-12');
    assert.equal(orphanCutoff([], '2026-12-18'), null);
});
