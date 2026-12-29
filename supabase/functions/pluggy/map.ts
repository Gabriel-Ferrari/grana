// Conversão Pluggy -> lançamento do grana. Sem dependências: roda no Deno e no Node (teste).
export interface PluggyTx {
    id: string;
    description: string;
    descriptionRaw?: string | null;
    amount: number;
    date: string;
    type: 'DEBIT' | 'CREDIT';
    status?: 'POSTED' | 'PENDING';
    category?: string | null;
    merchant?: { name?: string | null; businessName?: string | null } | null;
    creditCardMetadata?: { installmentNumber?: number | null; totalInstallments?: number | null; billId?: string | null } | null;
}
export interface Row {
    user_id: string;
    ext_id: string;
    source: 'openfinance';
    description: string;
    amount: number;
    date: string;
    paid: true;
    reviewed: boolean;
    account_id: string | null;
    card_id: string | null;
    pays_card_id: string | null;
    invoice_date: string | null;
    category_id: string | null;
    installment: number | null;
    installments: number | null;
    _pluggyCategory: string | null;
    transfer_id: string | null;
}

// movimento entre contas do próprio cliente (poupança automática etc.): é transferência, não receita/despesa
const INTERNA =
    /baixa autom.*(poup|c(onta)?\.? ?corrente)|aplic.*poup|resgate.*poup|poupan[cç]a autom|invest f[aá]cil|aplic(a[cç][aã]o)? autom|transf.*mesma titularidade|entre contas/i;
/** uuid determinístico a partir do id da Pluggy (o mesmo lançamento sempre gera o mesmo transfer_id) */
function uuidOf(s: string) {
    let h = 0x811c9dc5;
    const out: number[] = [];
    for (let k = 0; k < 16; k++) {
        for (const ch of s + k) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
        out.push(h & 255);
    }
    const x = out.map((b) => b.toString(16).padStart(2, '0')).join('');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
}
const FATURA = /pagamento.*fatura|pagto.*cart|pag.*cart[aã]o|fatura.*cart|pgto fatura|pagamento recebido|pagamento efetuado/i;
/** no cartão, crédito com cara de pagamento (Bradesco: "PAGTO ANTECIPADO PIX", Sicoob: "PAGAMENTO-BOLETO BANCARIO") */
const CARD_PAY = /pagto antecipado|pag(amento|to)?[\s-]*boleto|^pagamento|^pagto/i;
const brDate = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });

export function toRow(
    t: PluggyTx,
    ctx: {
        user_id: string;
        account_id: string | null;
        card_id: string | null;
        paysCard: string | null;
        invoices: { invoice_date: string }[];
        /** corrente e poupança ligadas na mesma conta do grana: a baixa automática entre elas se anula, não lança */
        skipInternal?: boolean;
        /** PENDENTES a partir desta data (YYYY-MM-DD) entram: fatura aberta do cartão, compra que a conta já descontou. Mais antigas são lixo do banco. */
        pendingSince?: string;
        /** na conta, pendente com data futura é pagamento agendado: o dinheiro ainda não saiu, não entra */
        pendingUntil?: string;
    },
): Row | null {
    const pending = t.status === 'PENDING';
    const date = brDate(t.date);
    if (pending && !(ctx.pendingSince && date >= ctx.pendingSince && date <= (ctx.pendingUntil ?? date))) return null;
    const cents = Math.round(Math.abs(t.amount) * 100);
    if (!cents) return null;
    const amount = t.type === 'CREDIT' ? cents : -cents;
    const desc = (t.merchant?.businessName || t.merchant?.name || t.description || t.descriptionRaw || 'Lançamento').trim().slice(0, 120);
    // no cartão, "pagamento recebido" é a quitação da fatura: o lado da conta já registra
    if (ctx.card_id && t.type === 'CREDIT' && (FATURA.test(t.description) || CARD_PAY.test(t.description))) return null;
    // na conta, pagamento de fatura vira pagamento do cartão (não conta como gasto em dobro)
    let pays: string | null = null,
        invoice_date: string | null = null;
    if (ctx.account_id && t.type === 'DEBIT' && ctx.paysCard && FATURA.test(t.description)) {
        const near = ctx.invoices
            .map((i) => ({ d: i.invoice_date, diff: (Date.parse(i.invoice_date) - Date.parse(date)) / 864e5 }))
            .filter((x) => x.diff >= -20 && x.diff <= 40)
            .sort((a, b) => Math.abs(a.diff) - Math.abs(b.diff))[0];
        if (near) {
            pays = ctx.paysCard;
            invoice_date = near.d;
        }
    }
    const internal = !pays && INTERNA.test(t.description);
    if (internal && ctx.skipInternal) return null;
    const inst = t.creditCardMetadata?.totalInstallments && t.creditCardMetadata.totalInstallments > 1 ? t.creditCardMetadata : null;
    return {
        user_id: ctx.user_id,
        ext_id: pending ? `pluggy:pending:${t.id}` : `pluggy:${t.id}`,
        source: 'openfinance',
        description: desc,
        amount,
        date,
        paid: true,
        reviewed: false,
        account_id: ctx.account_id,
        card_id: ctx.card_id,
        pays_card_id: pays,
        invoice_date,
        category_id: null,
        installment: inst?.installmentNumber ?? null,
        installments: inst?.totalInstallments ?? null,
        _pluggyCategory: t.category ?? null,
        transfer_id: internal ? uuidOf('pluggy:' + t.id) : null,
    };
}

const r0 = (rows: { ext_id: string }[], ext: string) => rows.some((r) => r.ext_id === ext);
const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;
type Inst = { installment?: number | null; installments?: number | null };
/** Junta com lançamentos já existentes: mesmo valor, até 4 dias de diferença (débito da sexta o banco lança na segunda);
 *  o de data mais perto ganha. Parcela: mesma parcela/total até 35 dias (o banco data a parcela futura pelo lançamento,
 *  o grana pelo mês da compra).
 *  - sem ext_id (notificação/manual): recebe o ext_id da Pluggy (merge)
 *  - importado do Organizze (ext_id 'org:…'): é o mesmo lançamento; não insere de novo e mantém o ext_id do import */
export function reconcile<R extends { amount: number; date: string; ext_id: string } & Inst>(
    rows: R[],
    existing: ({ id: string; amount: number; date: string; ext_id: string | null } & Inst)[],
) {
    const known = new Set(existing.map((e) => e.ext_id).filter(Boolean));
    // pendente já lançado também está "livre": quando o banco confirma (id novo), junta em vez de duplicar
    const free = existing.filter(
        (e) => !e.ext_id || e.ext_id.startsWith('org:') || (e.ext_id.startsWith('pluggy:pending:') && !r0(rows, e.ext_id)),
    );
    const merges: { id: string; ext_id: string }[] = [];
    const inserts: R[] = [];
    /** lançamentos importados que o banco confirmou (marcar como pagos) */
    const confirmed: string[] = [];
    let skipped = 0;
    for (const r of rows) {
        if (known.has(r.ext_id)) continue; // já sincronizado antes
        const fits = (e: (typeof free)[number]) => {
            if (e.amount !== r.amount) return false;
            // os dois sabem a parcela: só junta a mesma (1/2 e 2/2 têm o mesmo valor e datas perto)
            if (r.installments && e.installments)
                return e.installments === r.installments && e.installment === r.installment && days(e.date, r.date) <= 35;
            return days(e.date, r.date) <= 4;
        };
        let i = -1;
        free.forEach((e, k) => {
            if (fits(e) && (i < 0 || days(e.date, r.date) < days(free[i].date, r.date))) i = k;
        });
        if (i < 0) {
            inserts.push(r);
            continue;
        }
        if (free[i].ext_id?.startsWith('org:')) {
            skipped++;
            confirmed.push(free[i].id);
        } else merges.push({ id: free[i].id, ext_id: r.ext_id });
        free.splice(i, 1);
    }
    return { merges, inserts, skipped, confirmed };
}

/** Pendentes do grana que sumiram da Pluggy, contra tudo o que o banco já confirmou (não só os últimos dias: o banco data a
 *  parcela pela compra original e o grana pelo mês dela).
 *  - confirmado: recebe o ext_id novo; - parcela sem par: fica, solta do banco (a próxima sincronização junta);
 *  - keepOwn: o que a pessoa lançou (ou veio da notificação) também fica, solto do banco;
 *  - o resto foi cancelado ou confirmado com outro valor: sai. */
export function stalePending<R extends Parameters<typeof reconcile>[1][number] & { source?: string }>(
    stale: R[],
    posted: Parameters<typeof reconcile>[0],
    known: R[],
    keepOwn = false,
) {
    const { merges } = reconcile(posted, [...stale, ...known]);
    const left = stale.filter((s) => !merges.some((m) => m.id === s.id));
    const keeps = (s: R) => !!s.installments || (keepOwn && s.source !== 'openfinance');
    return {
        merges,
        keep: left.filter(keeps).map((s) => s.id),
        drop: left.filter((s) => !keeps(s)).map((s) => s.id),
    };
}

/** Mesmo vencimento, um mês depois (dia 31 em mês curto: o último). */
function nextInvoice(due: string, dueDay: number) {
    const [y, m] = due.split('-').map(Number);
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m, Math.min(dueDay, last))).toISOString().slice(0, 10);
}

/** Fatura como o banco fechou: compras do mesmo billId ficam na fatura da maioria delas no grana.
 *  O fechamento do banco varia uns dias (Bradesco: dia 23 num mês, 25 no outro); o dia fixo do cartão erra as da beirada.
 *  Compra que o banco lista fora da fatura já fechada (bill null), do dia da última cobrada em diante: vai para a próxima.
 *  Só as que vieram na busca, com a data do banco (a do grana é outra na parcela).
 *  Sem maioria clara, não mexe; fatura que já venceu (antes de minInvoice) também não. */
export function billMoves(
    rows: { id: string; bill: string | null; invoice_date: string | null; date: string }[],
    dueDay: number,
    minInvoice = '',
) {
    const byBill = new Map<string, typeof rows>();
    for (const r of rows) if (r.bill && r.invoice_date) byBill.set(r.bill, [...(byBill.get(r.bill) ?? []), r]);
    const moves: { id: string; invoice_date: string }[] = [];
    /** billId -> fatura do grana */
    const invoiceOf = new Map<string, string>();
    for (const [bill, l] of byBill) {
        const count = new Map<string, number>();
        for (const r of l) count.set(r.invoice_date!, (count.get(r.invoice_date!) ?? 0) + 1);
        const [top, n] = [...count].sort((a, b) => b[1] - a[1])[0];
        if (n * 2 <= l.length) continue;
        invoiceOf.set(bill, top);
        if (top < minInvoice) continue;
        for (const r of l) if (r.invoice_date !== top) moves.push({ id: r.id, invoice_date: top });
        const lastBilled = l
            .map((r) => r.date)
            .sort()
            .at(-1)!;
        for (const r of rows)
            if (!r.bill && r.invoice_date === top && r.date >= lastBilled) moves.push({ id: r.id, invoice_date: nextInvoice(top, dueDay) });
    }
    return { moves, invoiceOf };
}

/** Total de cada fatura fechada como o banco cobra: compras − estornos, sem os pagamentos. Centavos, positivo = a pagar. */
export function billTotals(txs: PluggyTx[]) {
    const out = new Map<string, number>();
    for (const t of txs) {
        const bill = t.creditCardMetadata?.billId;
        if (!bill || (t.type === 'CREDIT' && (FATURA.test(t.description) || CARD_PAY.test(t.description)))) continue;
        const c = Math.round(Math.abs(t.amount) * 100);
        out.set(bill, (out.get(bill) ?? 0) + (t.type === 'CREDIT' ? -c : c));
    }
    return out;
}

/** Compra da notificação que o banco não lançou (corrida Uber/99 cancelada, ou cobrada com outro valor e já lançada à parte)
 *  sai do cartão se for de antes desta data: 3 dias atrás (o banco ainda pode lançar), e só até onde o banco já mandou
 *  compra (sem dado novo, não dá para saber). Se o banco lançar depois, entra pela sincronização. null = nada a apagar. */
export function orphanCutoff(txs: PluggyTx[], today: string) {
    const newest = txs
        .map((t) => brDate(t.date))
        .sort()
        .at(-1);
    if (!newest) return null;
    const lag = new Date(Date.parse(today) - 3 * 864e5).toISOString().slice(0, 10);
    return newest < lag ? newest : lag;
}

// Categorias da Pluggy (em inglês) -> nomes das categorias padrão do grana
const CAT: [RegExp, string][] = [
    [/groceries|supermarket/i, 'Mercado'],
    [/restaurant|food delivery|bars/i, 'Bares e restaurantes'],
    [/food|eating/i, 'Alimentação'],
    [/taxi|ride|transport|gas station|fuel|parking|toll|public transport|airport/i, 'Transporte'],
    [/travel|accommodation|hotel|flight/i, 'Viagem'],
    [/health|pharmacy|hospital|doctor|dental/i, 'Saúde'],
    [/education|school|course|book/i, 'Educação'],
    [/streaming|subscription|telecom|internet|mobile|services/i, 'Assinaturas e serviços'],
    [/rent|housing|electricity|water|utilities|home/i, 'Casa'],
    [/clothing|apparel/i, 'Roupas'],
    [/shopping|online shopping|electronics|retail/i, 'Compras'],
    [/leisure|entertainment|gaming|cinema|sports/i, 'Lazer e hobbies'],
    [/pet/i, 'Pets'],
    [/tax|fee|interest|iof|bank fees/i, 'Impostos e Taxas'],
    [/gift|donation/i, 'Presentes e doações'],
    [/investment/i, 'Investimentos'],
    [/loan|financing/i, 'Dívidas e empréstimos'],
    [/salary|payroll|wage/i, 'Salário'],
];
export function mapCategory(
    pluggy: string | null,
    kind: 'expense' | 'income',
    cats: { id: string; name: string; kind: string }[],
): string | null {
    if (!pluggy) return null;
    const name = CAT.find(([re]) => re.test(pluggy))?.[1];
    return cats.find((c) => c.kind === kind && c.name === name)?.id ?? null;
}
