// Rodar: node --test supabase/functions/ingest/parser.test.ts
// Amostras plausíveis por banco. Quando chegar notificação real que não casar, copie o texto da
// caixa de entrada do app pra cá e ajuste o parser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ignoredReason, parse, split } from './parser.ts';

const at = Date.parse('2026-10-31T17:00:00Z');
const cases: [string, ReturnType<typeof parse>][] = [
    [
        'Compra de R$ 45,90 APROVADA em IFOOD *IFOOD para o cartão com final 1234.',
        { kind: 'card', amount: 4590, merchant: 'IFOOD *IFOOD', last4: '1234', date: '2026-10-31' },
    ],
    [
        'BRADESCO CARTOES: COMPRA APROVADA NO CARTAO FINAL 5678 DE R$ 65,00 EM 31/10/2026 14:34 THE CAPTAINS BA.',
        { kind: 'card', amount: 6500, merchant: 'THE CAPTAINS BA', last4: '5678', date: '2026-10-31' },
    ],
    [
        'Sicoobcard informa: compra aprovada no valor de R$ 1.209,30 no estabelecimento STEAMGAMES.COM em 24/10 às 10:20, cartão final 9999.',
        { kind: 'card', amount: 120930, merchant: 'STEAMGAMES.COM', last4: '9999', date: '2026-10-24' },
    ],
    [
        'Transferência recebida\nVocê recebeu uma transferência de R$ 2.295,26 de EMPRESA XPTO LTDA.',
        { kind: 'income', amount: 229526, merchant: 'EMPRESA XPTO LTDA', date: '2026-10-31' },
    ],
    [
        'Você recebeu um Pix de R$ 100,00 de MARIA SOUZA, CPF ***.123.456-**',
        { kind: 'income', amount: 10000, merchant: 'MARIA SOUZA', date: '2026-10-31' },
    ],
    [
        'Pix enviado\nVocê enviou um Pix de R$ 33,00 para JOAO DA SILVA.',
        { kind: 'expense', amount: 3300, merchant: 'JOAO DA SILVA', date: '2026-10-31' },
    ],
    [
        'CAIXA: Compra no débito de R$ 50,00 em POSTO SHELL 12.345.678/0001-90',
        { kind: 'expense', amount: 5000, merchant: 'POSTO SHELL', date: '2026-10-31' },
    ],
    [
        'Bradesco Cartões\nCompra de R$ 5.332,00 APROVADA em 12 X em AMAZON BR, no Cartão final 5529.',
        { kind: 'card', amount: 533200, merchant: 'AMAZON BR', last4: '5529', date: '2026-10-31', installments: 12 },
    ],
    [
        'Compra de R$ 33,60 APROVADA em 99FOOD *ESFIHAR, no Cartão final 5529.',
        { kind: 'card', amount: 3360, merchant: '99FOOD *ESFIHAR', last4: '5529', date: '2026-10-31' },
    ],
    ['Compra de R$ 900,00 recusada em LOJA X', null],
    ['Aproveite 10% de desconto no seu próximo Pix de R$ 10,00', null],
    ['Sua fatura fechou! Valor R$ 1.771,21', null],
    ['Seu código de segurança é 123456', null],
    // aviso de boleto registrado (DDA) e lembrete de débito: ainda não saiu dinheiro
    [
        'Tem um boleto de R$1449,69, com vencimento para 02/01/27, de LELLO, registrado no seu nome. Voce pode pagar agora ou agendar o pagamento.',
        null,
    ],
    [' O pagamento de R$ 248,96 para DEBITO RFB/* está programado pra amanhã. Lembre-se de deixar saldo suficiente em conta.', null],
    [
        'O pagamento de R$ 248,96 para DEBITO RFB/*, que estava programado, foi concluído.',
        { kind: 'expense', amount: 24896, merchant: 'DEBITO RFB/*', date: '2026-10-31' },
    ],
];

test('data sem ano na virada: 31/12 numa notificação de 01/01 é do ano anterior', () => {
    const p = parse('Compra aprovada no cartao final 1234 de R$ 10,00 em 31/12 LOJA', Date.parse('2027-01-01T12:00:00Z'));
    assert.equal(p?.date, '2026-12-31');
});

test('estorno no cartão de crédito volta na fatura; no débito, não', () => {
    const p = parse('Estorno de R$ 50,00 da compra em LOJA X no cartão final 1234', at);
    assert.deepEqual([p?.kind, p?.amount, p?.last4, p?.refund], ['income', 5000, '1234', true]);
    assert.equal(parse('Estorno de R$ 50,00 da compra no débito, cartão final 1234', at)?.refund, undefined);
});

for (const [text, expected] of cases) {
    test(text.slice(0, 50), () => assert.deepEqual(parse(text, at), expected));
}

test('compra negada e avisos do banco são ignorados sozinhos', () => {
    assert.equal(
        ignoredReason('Compra no crédito negada\nCompra de R$24,90 negada em DL     *DLRAPPIPROBR com seu cartão Visa final 0817.'),
        'compra negada',
    );
    assert.equal(ignoredReason('Bradesco Cartões\nSua fatura fechou. Valor R$ 1.454,49'), 'aviso do banco');
    assert.equal(ignoredReason('Compra de R$ 99,90 APROVADA em LOJAS RENNER FL, no Cartão final 5529.'), null);
});

test('parcelada: uma linha por mês, a 1ª com os centavos que sobram, soma igual ao total', () => {
    const rows = split({ amount: 533200, date: '2026-01-31', installments: 12 });
    assert.equal(rows.length, 12);
    assert.deepEqual(rows[0], { amount: 44437, date: '2026-01-31', installment: 1, installments: 12 });
    assert.deepEqual(rows[1], { amount: 44433, date: '2026-02-28', installment: 2, installments: 12 });
    assert.equal(rows.at(-1)?.date, '2026-12-31');
    assert.equal(
        rows.reduce((s, r) => s + r.amount, 0),
        533200,
    );
    assert.deepEqual(split({ amount: 990, date: '2026-11-16' }), [
        { amount: 990, date: '2026-11-16', installment: null, installments: null },
    ]);
});
