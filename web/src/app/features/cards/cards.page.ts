import { Component, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Meter } from '../../shared/ui/charts';
import { BrlPipe, Card, DmyPipe, Invoice, Store, Tx, cached, catIcon, monthLabel, must, sb, swr, today } from '../../core';
import { Icon } from '../../shared/ui/icon';
import { Skeleton } from '../../shared/ui/skeleton';
import { BankLogo, networkLogo, bankColor } from '../../shared/banks';
import { invoiceClosing, invoiceStatus } from './invoice';

type Inv = Invoice & { due: number; running_due: number };

@Component({
    imports: [BrlPipe, DmyPipe, RouterLink, Icon, Meter, BankLogo, Skeleton],
    host: { class: 'cards-page' },
    template: `
        <div class="page-title reveal">
            <h1>Cartões</h1>
            <a class="btn" routerLink="/ajustes" [queryParams]="{ novo: 'cards' }"><g-icon name="add" [size]="18" />Novo cartão</a>
        </div>

        @if (!store.loaded() && !cards().length) {
            <section class="panel"><g-skeleton [rows]="5" /></section>
        } @else if (!cards().length) {
            <section class="panel empty-state">
                <g-icon name="credit_card" />
                <div>
                    <b>Nenhum cartão</b>Toque em
                    <a routerLink="/ajustes" [queryParams]="{ novo: 'cards' }" class="link-more">Novo cartão</a> e informe o dia de
                    fechamento e o de vencimento.
                </div>
            </section>
        }

        <div class="cc-rail reveal" role="tablist" #rail (scroll)="snap()">
            @for (c of cards(); track c.id) {
                <button
                    class="cc"
                    role="tab"
                    [attr.aria-selected]="c.id === card()?.id"
                    [class.on]="c.id === card()?.id"
                    [style.--c]="color(c.name, c.color, c.institution)"
                    (click)="select(c.id)"
                >
                    <div class="cc-top">
                        <span class="row" style="gap:.6rem"
                            ><g-bank [name]="c.name" [institution]="c.institution" [size]="30" fallback="credit_card" />{{ c.name }}</span
                        ><span class="ms">contactless</span>
                    </div>
                    <div class="row between">
                        <span class="cc-chip"></span>
                        <span class="row" style="gap:.6rem"
                            ><span class="cc-num">•••• {{ c.last4 || '····' }}</span>
                            @if (net(c.network); as n) {
                                <img class="net-logo light" [src]="n" alt="" referrerpolicy="no-referrer" />
                            }
                        </span>
                    </div>
                    <div class="cc-foot">
                        <span
                            >Disponível<b>{{ c.available | brl }}</b></span
                        >
                        <span style="text-align:right"
                            >Fatura {{ c.current_invoice_date | dmy: true }}<b>{{ c.current_invoice_due | brl }}</b></span
                        >
                    </div>
                </button>
            }
        </div>

        @if (card(); as c) {
            <section class="panel reveal">
                <g-meter label="Limite usado" [value]="c.limit_cents - c.available" [max]="c.limit_cents" />
                <div class="row between wrap" style="margin-top:.6rem;gap:.4rem .8rem">
                    <p class="muted small" style="margin:0">
                        Fecha dia {{ c.closing_day }} · vence dia {{ c.due_day }}
                        @if (c.current_invoice_date && c.current_invoice_due > 0) {
                            · fatura {{ c.current_invoice_date | dmy: true }} <b [class]="'inv-' + status(c).tone">{{ status(c).text }}</b>
                        }
                    </p>
                    <a class="btn ghost sm flush" routerLink="/ajustes" [queryParams]="{ cartao: c.id }"
                        ><g-icon name="edit" [size]="16" />Editar cartão</a
                    >
                </div>
            </section>

            <div class="inv-strip reveal" role="tablist" aria-label="Faturas">
                @for (i of invoices(); track i.invoice_date) {
                    <button
                        role="tab"
                        [class.on]="i.invoice_date === sel()?.invoice_date"
                        [attr.aria-selected]="i.invoice_date === sel()?.invoice_date"
                        (click)="inv.set(i.invoice_date)"
                    >
                        <span
                            ><i
                                class="status-dot"
                                [class.paid]="i.is_paid"
                                [class.late]="!i.is_paid && i.invoice_date < hoje"
                                [class.open]="!i.is_paid && i.invoice_date >= hoje"
                            ></i
                            >{{ short(i.invoice_date) }}</span
                        >
                        <b [class.neg]="!i.is_paid && i.total > 0">{{ 0 - i.total | brl }}</b>
                    </button>
                }
            </div>

            @if (sel(); as i) {
                <section class="panel reveal">
                    <div class="panel-head">
                        <div>
                            <h2>Fatura de {{ long(i.invoice_date) }}</h2>
                            <p class="muted small" style="margin:.15rem 0 0">
                                fechou {{ closing(i) | dmy: true }} · vence {{ i.invoice_date | dmy }} ·
                                <span [class.pos]="i.is_paid" [class.neg]="!i.is_paid && i.invoice_date < hoje">{{
                                    i.is_paid ? 'paga' : i.invoice_date < hoje ? 'vencida' : 'em aberto'
                                }}</span>
                            </p>
                        </div>
                        <div style="text-align:right">
                            <div
                                class="big"
                                style="font-size:1.5rem;font-weight:750;white-space:nowrap"
                                [class.neg]="!i.is_paid && i.total > 0"
                            >
                                {{ 0 - i.total | brl }}
                            </div>
                            @if (i.due !== i.total) {
                                <span class="muted small"
                                    >a pagar <b class="neg">{{ 0 - i.due | brl }}</b></span
                                >
                            }
                        </div>
                    </div>

                    <div class="inv-break">
                        <div>
                            <span>{{ carry(i) < 0 ? 'Crédito anterior' : 'Saldo anterior' }}</span
                            ><b [class.pos]="carry(i) < 0">{{ 0 - carry(i) | brl }}</b>
                        </div>
                        <div>
                            <span>Gastos do mês</span><b>{{ 0 - i.total | brl }}</b>
                        </div>
                        <div>
                            <span>Pagamentos</span><b [class.pos]="i.paid > 0">{{ i.paid | brl }}</b>
                        </div>
                        <div>
                            <span>{{ i.is_paid ? 'Fatura' : 'Falta pagar' }}</span
                            ><b [class.neg]="i.due > 0">{{ i.is_paid ? 'paga' : (0 - i.due | brl) }}</b>
                        </div>
                    </div>

                    @if (i.due > 0) {
                        <button type="button" class="btn lime pay-cta" (click)="pay(i)">
                            <g-icon name="payments" [size]="20" />Pagar fatura
                        </button>
                    }

                    @for (p of payments(); track p.id) {
                        <div class="item click pay-row" (click)="store.open(p)" tabindex="0" (keydown.enter)="store.open(p)">
                            <span class="cat-ico" style="--cc: var(--in)"><span class="ms">check_circle</span></span>
                            <div class="grow">
                                <div class="title">Pagamento em {{ p.date | dmy }}</div>
                                <div class="sub">
                                    {{ store.originName().get(p.account_id ?? '') }}
                                    @if (!p.paid) {
                                        · <span class="neg">agendado</span>
                                    }
                                </div>
                            </div>
                            <span class="amt">{{ p.amount | brl }}</span>
                        </div>
                    }

                    <!-- compras agrupadas por dia, lista corrida como em Lançamentos (Organizze) -->
                    @for (g of txDays(); track g.date) {
                        <div class="day">
                            <span>{{ g.label }}</span
                            ><span class="num">{{ g.sum | brl }}</span>
                        </div>
                        <div class="list" [class.loading]="loadingTx()">
                            @for (t of g.items; track t.id) {
                                <div class="item click" (click)="store.open(t)" (keydown.enter)="store.open(t)" tabindex="0">
                                    <span class="cat-ico" [style.--cc]="store.catById().get(t.category_id ?? '')?.color"
                                        ><span class="ms">{{ icon(t) }}</span></span
                                    >
                                    <div class="grow">
                                        <div class="title">
                                            {{ t.description }}
                                            @if (t.installments) {
                                                <span class="tag">{{ t.installment }}/{{ t.installments }}</span>
                                            }
                                        </div>
                                        <div class="sub">
                                            {{ store.catById().get(t.category_id ?? '')?.name ?? 'Sem categoria' }}
                                        </div>
                                    </div>
                                    <span class="amt" [class.pos]="t.amount > 0" [class.neg]="t.amount < 0">{{ t.amount | brl }}</span>
                                </div>
                            }
                        </div>
                    } @empty {
                        @if (loadingTx()) {
                            <g-skeleton [rows]="5" />
                        } @else {
                            <div class="empty-state">
                                <g-icon name="receipt_long" />
                                <div><b>Fatura vazia</b>Compras feitas até o dia {{ c.closing_day }} entram aqui.</div>
                            </div>
                        }
                    }
                </section>
            }
        }
    `,
})
export class Cards {
    store = inject(Store);
    router = inject(Router);
    c = input<string>(); // ?c=<card id>
    hoje = today();
    status = (c: Card) => invoiceStatus(c.current_invoice_date, c.closing_day, c.due_day, this.hoje);
    cards = computed(() => this.store.cards().filter((x) => !x.archived));
    card = computed(() => this.cards().find((x) => x.id === this.c()) ?? this.cards()[0]);
    private cardId = computed(() => this.card()?.id);
    private fetchedInv = signal<Inv[]>([]);
    invoices = computed(() => this.fetchedInv().filter((i) => i.card_id === this.card()?.id));
    inv = signal('');
    sel = computed(
        () => this.invoices().find((i) => i.invoice_date === (this.inv() || this.card()?.current_invoice_date)) ?? this.invoices().at(-1),
    );
    private fetchedTx = signal<Tx[]>([]);
    /** compras e pagamentos da fatura em foco, com as alterações de agora */
    private rows = computed(() => {
        const i = this.sel();
        if (!i) return [];
        return this.store.live(this.fetchedTx(), (t) => (t.card_id ?? t.pays_card_id) === i.card_id && t.invoice_date === i.invoice_date);
    });
    txs = computed(() =>
        this.rows()
            .filter((t) => t.card_id)
            .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    );
    txDays = computed(() => {
        const m = new Map<string, Tx[]>();
        for (const t of this.txs()) m.set(t.date, [...(m.get(t.date) ?? []), t]);
        return [...m].map(([date, items]) => ({
            date,
            items,
            sum: items.reduce((s, t) => s + t.amount, 0),
            label: new Date(date + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'short' }),
        }));
    });
    payments = computed(() => this.rows().filter((t) => !t.card_id));
    /** dívida (+) ou crédito (−) que veio das faturas anteriores: running_due = anterior + gastos − pagamentos */
    carry = (i: Inv) => i.running_due - i.total + i.paid;
    loadingTx = signal(true);
    closing = (i: Inv) => {
        const c = this.card();
        return c ? invoiceClosing(i.invoice_date, c.closing_day, c.due_day) : '';
    };
    short = (d: string) => monthLabel(d, true).replace('.', '') + '/' + d.slice(2, 4);
    long = (d: string) => monthLabel(d);
    icon = (t: Tx) => catIcon(this.store.catById().get(t.category_id ?? ''));
    color = (name: string, c: string | null, inst: string | null) => bankColor(name, c, inst) ?? 'var(--forest)';
    net = networkLogo;
    rail = viewChild<ElementRef<HTMLElement>>('rail');
    private snapT?: ReturnType<typeof setTimeout>;

    constructor() {
        effect(() => {
            this.store.version();
            const id = this.cardId(),
                inv = this.inv();
            untracked(() => id && this.fetch(id, inv));
        });
        // cartão selecionado por toque ou ?c= vai para o centro do trilho
        afterRenderEffect(() => {
            this.cardId();
            const rail = this.oneUp();
            const on = rail?.querySelector('.cc.on');
            // scrollTo, não scrollBy: scrollBy faz snap na direção do delta e pularia para o cartão vizinho
            if (rail && on) rail.scrollTo({ left: rail.scrollLeft + this.offCenter(rail, on), behavior: 'smooth' });
        });
    }

    /** trilho estreito (um cartão por vez, celular): ao parar de arrastar, seleciona o cartão do centro */
    snap() {
        clearTimeout(this.snapT);
        this.snapT = setTimeout(() => {
            const rail = this.oneUp();
            if (!rail) return;
            const els = [...rail.children];
            const d = (el: Element) => Math.abs(this.offCenter(rail, el));
            const id = this.cards()[els.indexOf(els.reduce((a, b) => (d(b) < d(a) ? b : a)))]?.id;
            if (id && id !== this.card()?.id) this.select(id);
        }, 120);
    }

    /** só no trilho estreito: no largo (desktop) vários cartões aparecem lado a lado e não há "o do centro" */
    private oneUp() {
        const rail = this.rail()?.nativeElement;
        const first = rail?.firstElementChild as HTMLElement | null;
        return rail && first && rail.clientWidth < 2 * first.offsetWidth ? rail : undefined;
    }

    private offCenter(rail: Element, el: Element) {
        const r = rail.getBoundingClientRect(),
            e = el.getBoundingClientRect();
        return e.left + e.width / 2 - (r.left + r.width / 2);
    }

    select(id: string) {
        this.inv.set('');
        this.router.navigate([], { queryParams: { c: id }, replaceUrl: true });
    }

    private shownKey = '';
    /** faturas e compras juntas (uma ida à rede); a fatura em foco já é conhecida pelo cartão */
    async fetch(cardId: string, inv: string) {
        const key = `card:${cardId}:${inv}`;
        if (!cached(key)) this.loadingTx.set(true);
        const guess = inv || this.card()!.current_invoice_date;
        const rows = (date: string) =>
            Promise.all([
                must(
                    sb.from('transactions').select('*').eq('card_id', cardId).eq('invoice_date', date).order('date', { ascending: false }),
                ),
                must(sb.from('transactions').select('*').eq('pays_card_id', cardId).eq('invoice_date', date).order('date')),
            ]);
        await swr(
            key,
            async () => {
                const [all, first] = await Promise.all([
                    must(sb.from('invoices').select('*').eq('card_id', cardId).order('invoice_date', { ascending: false }).limit(24)),
                    rows(guess),
                ]);
                const list = (all as Inv[]).reverse(); // antigas à esquerda, futuras à direita
                const last = list.at(-1)?.invoice_date;
                // sem compra na fatura atual: a tela mostra a última (ver sel)
                return { list, rows: !last || list.some((i) => i.invoice_date === guess) ? first : await rows(last) };
            },
            ({ list, rows: [txs, pays] }) => {
                if (this.cardId() !== cardId || this.inv() !== inv) return; // resposta de um cartão que já não está na tela
                this.fetchedInv.set(list);
                this.fetchedTx.set([...txs, ...pays] as Tx[]);
                this.loadingTx.set(false);
            },
        ).catch(() => this.loadingTx.set(false)); // o erro já apareceu
        if (key === this.shownKey) return; // recarga depois de uma alteração não mexe na rolagem
        this.shownKey = key;
        setTimeout(() => {
            const strip = document.querySelector('.inv-strip'),
                on = strip?.querySelector('.on');
            if (strip && on) strip.scrollTo({ left: strip.scrollLeft + this.offCenter(strip, on), behavior: 'smooth' });
        }, 60);
    }

    /** Pagar fatura (Organizze): abre a folha de lançamento com o valor a pagar, a conta do cartão e hoje; dá para editar tudo */
    pay(i: Inv) {
        const c = this.card();
        this.store.open({
            kind: 'expense',
            description: `Pagamento fatura ${c?.name.trim() ?? ''} ${i.invoice_date.slice(5, 7)}/${i.invoice_date.slice(0, 4)}`,
            amount: -i.due,
            date: today(),
            account_id: c?.payment_account_id ?? this.store.accounts().find((a) => !a.archived)?.id ?? null,
            pays_card_id: i.card_id,
            invoice_date: i.invoice_date,
        });
    }
}
