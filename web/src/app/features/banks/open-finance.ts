import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BankLogo, bankOf } from '../../shared/banks';
import { BrlPipe, DmyPipe, Store, ask, must, notify, onBack, sb, theme, today } from '../../core';
import { Icon } from '../../shared/ui/icon';
import { SheetDrag } from '../../shared/ui/sheet';
import { Skeleton } from '../../shared/ui/skeleton';
import { bankCount, ofGuide, pluggySync, bankSync, bankSyncPct, syncSummary } from './pluggy';
export { offerBank } from './pluggy';

interface PItem {
    id: string;
    connector: string | null;
    status: string | null;
    error: string | null;
    last_sync_at: string | null;
}
interface PAccount {
    id: string;
    item_id: string;
    name: string | null;
    type: string | null;
    subtype: string | null;
    number: string | null;
    balance: number | null;
    account_id: string | null;
    card_id: string | null;
    ignored: boolean;
}

const MEUPLUGGY = 200; // id do conector MeuPluggy (Open Finance gratuito para uso pessoal)

@Component({
    selector: 'g-openfinance',
    imports: [DatePipe, DecimalPipe, FormsModule, RouterLink, Icon, BankLogo, BrlPipe, DmyPipe, SheetDrag, Skeleton],
    template: `
        <div class="panel-head of-head">
            <div>
                <h2>Bancos conectados</h2>
                <p class="muted small" style="margin:.15rem 0 0">Open Finance via Pluggy · atualiza 1× por dia</p>
            </div>
            <div class="row">
                @if (items().length) {
                    <button class="btn" (click)="sync()" [disabled]="busy() || !!syncing()">
                        @if (syncing()) {
                            <i class="spinner"></i>Sincronizando
                        } @else {
                            <g-icon name="sync_alt" [size]="18" />Sincronizar
                        }
                    </button>
                }
                <button class="btn" [class.lime]="!items().length" (click)="openGuide()" [disabled]="busy() || !!syncing()">
                    @if (busy()) {
                        <i class="spinner"></i>Abrindo
                    } @else {
                        <g-icon name="link" [size]="18" />Conectar banco
                    }
                </button>
            </div>
        </div>

        @if (syncing(); as s) {
            <div class="of-sync" role="status">
                <div class="row between">
                    <b>Buscando lançamentos nos bancos</b
                    ><span class="pct" [class.sync-full]="syncPct() === 100" [style.--pct]="syncPct() | number: '1.0-0'"></span>
                </div>
                <div class="of-bar" [class.sync-full]="syncPct() === 100"><i [style.scale]="syncPct() / 100 + ' 1'"></i></div>
                <p class="muted small">
                    {{ s.total ? s.done.length + ' de ' + s.total + ' prontos · ' : '' }}Leva cerca de 30 segundos. Pode continuar usando o
                    app.
                </p>
            </div>
        }

        @if (checks().length) {
            <!-- conferência: o que o banco diz x o que está lançado aqui -->
            <h3 class="of-sec">Conferência com o banco</h3>
            <div class="list">
                @for (c of checks(); track c.key) {
                    <div class="item of-check">
                        <g-bank [name]="c.name" [institution]="c.institution" [fallback]="c.card ? 'credit_card' : 'account_balance'" />
                        <div class="grow">
                            <div class="title">{{ c.name }}{{ c.due ? ' · fatura ' + (c.due | dmy: true) : '' }}</div>
                            @if (c.diff) {
                                <div class="sub">
                                    <span>banco {{ c.bank | brl }}</span
                                    ><i>·</i><span>grana {{ c.grana | brl }}</span>
                                </div>
                            }
                        </div>
                        @if (c.diff) {
                            <div class="of-diff">
                                <b class="amt neg">{{ c.diff > 0 ? 'faltam' : 'sobram' }} {{ abs(c.diff) | brl }}</b>
                                @if (c.card) {
                                    <a class="btn sm" routerLink="/cartoes" [queryParams]="{ c: c.card }">Ver fatura</a>
                                } @else {
                                    <button class="btn sm" (click)="adjust(c)">Ajustar</button>
                                }
                            </div>
                        } @else {
                            <span class="of-ok"><g-icon name="check_circle" [size]="18" [fill]="true" />confere</span>
                        }
                    </div>
                }
            </div>
        }

        @for (it of items(); track it.id) {
            <div class="of-item">
                <div class="row between">
                    <div class="grow">
                        <div class="row">
                            <b class="of-name">{{ bankLabel(it) }}</b>
                            @if (syncing(); as s) {
                                <span class="chip" [class.ok]="s.done.includes(it.id)">
                                    @if (s.done.includes(it.id)) {
                                        <g-icon name="check" [size]="14" />pronto
                                    } @else {
                                        <i class="spinner"></i>buscando
                                    }
                                </span>
                            } @else {
                                <span
                                    class="chip"
                                    [class.ok]="it.status === 'UPDATED' && !it.error"
                                    [class.err]="!!it.error || it.status === 'LOGIN_ERROR' || it.status === 'OUTDATED'"
                                    >{{ statusLabel(it) }}</span
                                >
                            }
                        </div>
                        <div class="muted small">
                            {{ it.last_sync_at ? 'sincronizado ' + (it.last_sync_at | date: 'dd/MM HH:mm') : 'nunca sincronizado' }}
                        </div>
                    </div>
                    <button
                        class="btn ghost icon danger"
                        (click)="remove(it)"
                        [disabled]="!!syncing()"
                        [attr.aria-label]="'Remover ' + bankLabel(it)"
                    >
                        <g-icon name="delete" [size]="18" />
                    </button>
                </div>
                @if (it.error) {
                    <p class="neg small" style="margin:.5rem 0 0">{{ it.error }}</p>
                }
                @let accs = accountsOf(it.id);
                @if (accs.length) {
                    <!-- depois de ligada, a conta só interessa para mudar: abre sozinho enquanto falta escolher alguma -->
                    <details class="more" [open]="unmapped(accs) > 0">
                        <summary>
                            {{
                                unmapped(accs)
                                    ? 'Falta escolher onde lançar'
                                    : accs.length > 1
                                      ? accs.length + ' contas ligadas'
                                      : '1 conta ligada'
                            }}<g-icon name="expand_more" [size]="18" class="chev" />
                        </summary>
                        @for (a of accs; track a.id) {
                            <div class="of-acc">
                                <g-bank [name]="a.name" [fallback]="a.type === 'CREDIT' ? 'credit_card' : 'account_balance'" />
                                <div class="grow">
                                    <div class="of-acc-name">{{ a.name }}</div>
                                    <div class="muted small">
                                        {{ a.type === 'CREDIT' ? 'cartão' : a.subtype === 'SAVINGS_ACCOUNT' ? 'poupança' : 'conta'
                                        }}{{ a.number ? ' · ' + a.number : '' }} · {{ a.type === 'CREDIT' ? 'usado' : 'saldo' }}
                                        {{ a.balance | brl }}
                                    </div>
                                </div>
                                <select
                                    [ngModel]="target(a)"
                                    (ngModelChange)="map(a, $event)"
                                    [attr.aria-label]="'Lançar ' + a.name + ' em'"
                                >
                                    <option value="">Escolher onde lançar…</option>
                                    <option value="ignore">Não sincronizar</option>
                                    @if (a.type === 'CREDIT') {
                                        <optgroup label="Cartões">
                                            @for (c of store.cards(); track c.id) {
                                                <option [value]="'c:' + c.id">{{ c.name }}</option>
                                            }
                                        </optgroup>
                                    } @else {
                                        <optgroup label="Contas">
                                            @for (x of store.accounts(); track x.id) {
                                                <option [value]="'a:' + x.id">{{ x.name }}</option>
                                            }
                                        </optgroup>
                                    }
                                </select>
                            </div>
                        }
                    </details>
                } @else {
                    <p class="muted small" style="margin:.6rem 0 0">As contas aparecem depois da primeira sincronização.</p>
                }
            </div>
        } @empty {
            @if (loading()) {
                <g-skeleton [rows]="3" />
            } @else {
                <div class="empty-state">
                    <g-icon name="link" />
                    <div>
                        <b>Nenhum banco conectado</b>Conecte pelo MeuPluggy e os lançamentos chegam sozinhos, todo dia. Veja o passo a passo
                        abaixo.
                    </div>
                </div>
            }
        }

        <button type="button" class="btn ghost sm flush" style="margin-top:.4rem" (click)="guide.set(0)">
            <g-icon name="menu_book" [size]="16" />Como funciona (passo a passo)
        </button>

        @if (guide() >= 0) {
            <!-- passo a passo ilustrado (abre ao tocar em "Conectar banco"): o que fazer no MeuPluggy e aqui -->
            <div class="scrim ask-scrim" (click)="guide.set(-1)" (keydown.escape)="guide.set(-1)" tabindex="-1"></div>
            <div #guideSheet class="sheet of-guide" role="dialog" aria-modal="true" aria-label="Conectar banco: passo a passo">
                <div class="sheet-grab" [gSheetDrag]="guideSheet" (dismissed)="guide.set(-1)"><span class="grabber"></span></div>
                <div class="of-art" aria-hidden="true">
                    @switch (steps[guide()].art) {
                        @case ('account') {
                            <div class="of-phone">
                                <div class="of-url"><g-icon name="lock" [size]="12" />meu.pluggy.ai</div>
                                <div class="of-logo"><g-icon name="hub" [size]="26" /></div>
                                <span class="of-field"></span><span class="of-field"></span>
                                <span class="of-cta">Criar conta grátis</span>
                            </div>
                        }
                        @case ('banks') {
                            <div class="of-hub">
                                <span class="of-core"><g-icon name="hub" [size]="22" />MeuPluggy</span>
                                @for (b of hubBanks; track b; let i = $index) {
                                    <span class="of-sat" [style.--i]="i"><g-bank [name]="b" [institution]="b" [size]="40" /></span>
                                }
                            </div>
                        }
                        @case ('link') {
                            <div class="of-pair">
                                <span class="of-app grana">g</span>
                                <span class="of-wire"><g-icon name="sync_alt" [size]="22" /></span>
                                <span class="of-app pluggy"><g-icon name="hub" [size]="26" /></span>
                            </div>
                            <span class="of-badge"><g-icon name="verified_user" [size]="16" />Só leitura · revogue quando quiser</span>
                        }
                        @case ('map') {
                            <div class="of-map">
                                @for (r of mapDemo; track r.from) {
                                    <div class="of-map-row">
                                        <g-bank [name]="r.bank" [institution]="r.bank" [size]="28" /><span>{{ r.from }}</span>
                                        <g-icon name="arrow_forward" [size]="18" class="muted" /><b>{{ r.to }}</b>
                                    </div>
                                }
                            </div>
                        }
                    }
                </div>
                <p class="of-step-n">Passo {{ guide() + 1 }} de {{ steps.length }}</p>
                <h3 class="of-step-title">{{ steps[guide()].title }}</h3>
                <p class="of-step-text">{{ steps[guide()].text }}</p>
                @if (steps[guide()].art === 'account') {
                    <a class="btn" href="https://meu.pluggy.ai" target="_blank" rel="noopener"
                        ><g-icon name="open_in_new" [size]="18" />Abrir meu.pluggy.ai</a
                    >
                }
                <div class="of-dots" aria-hidden="true">
                    @for (st of steps; track st.title; let i = $index) {
                        <i [class.on]="i === guide()"></i>
                    }
                </div>
                <div class="row between">
                    @if (guide() > 0) {
                        <button type="button" class="btn ghost" (click)="guide.set(guide() - 1)">
                            <g-icon name="chevron_left" [size]="18" />Voltar
                        </button>
                    } @else {
                        <button type="button" class="btn ghost" (click)="guide.set(-1)">Agora não</button>
                    }
                    @if (guide() < steps.length - 1) {
                        <button type="button" class="btn primary" (click)="guide.set(guide() + 1)">
                            Próximo<g-icon name="chevron_right" [size]="18" />
                        </button>
                    } @else {
                        <button type="button" class="btn lime" (click)="guide.set(-1); connect()" [disabled]="busy()">
                            <g-icon name="link" [size]="18" />Conectar agora
                        </button>
                    }
                </div>
            </div>
        }
    `,
    host: { class: 'panel', id: 'bancos', style: 'display:block;scroll-margin-top:1rem' },
})
export class OpenFinance {
    store = inject(Store);
    busy = signal(false);
    /** passo aberto do guia ilustrado; -1 = fechado */
    guide = signal(-1);
    steps = [
        {
            art: 'account',
            title: 'Crie sua conta no MeuPluggy',
            text: 'É grátis para uso pessoal. Entre em meu.pluggy.ai e crie a conta com seu e-mail.',
        },
        {
            art: 'banks',
            title: 'Conecte seus bancos lá',
            text: 'No MeuPluggy, adicione cada banco. Cada um pede autorização no próprio app dele: é o Open Finance oficial do Banco Central.',
        },
        {
            art: 'link',
            title: 'Autorize o grana',
            text: 'Na próxima tela escolha MeuPluggy, entre com o mesmo e-mail e autorize. O grana só lê: não move dinheiro.',
        },
        {
            art: 'map',
            title: 'Diga onde lançar',
            text: 'Para cada conta ou cartão que aparecer, escolha o do grana. Depois chega tudo sozinho, 1× por dia, sem duplicar o que veio pela notificação.',
        },
    ];
    hubBanks = ['nubank', 'bradesco', 'itau', 'caixa'];
    mapDemo = [
        { bank: 'nubank', from: 'Nubank · conta', to: 'Nubank' },
        { bank: 'nubank', from: 'Nubank · cartão', to: 'Cartão Nubank' },
    ];
    /** "Conectar banco": guia do começo; quem já conectou um banco vai direto ao passo de autorizar */
    openGuide() {
        this.guide.set(this.items().length ? 2 : 0);
    }
    syncing = bankSync;
    syncPct = bankSyncPct;
    loading = signal(true);
    abs = Math.abs;
    /** o conector é sempre "MeuPluggy": o nome do banco sai das contas dele */
    bankLabel(it: PItem) {
        const accs = this.accountsOf(it.id);
        const to = accs.map((a) => a.card_id ?? a.account_id).find((id) => id);
        return (
            accs.map((a) => bankOf(a.name)?.name).find((n) => n) ??
            this.store
                .originName()
                .get(to ?? '')
                ?.trim() ??
            it.connector ??
            'Conexão'
        );
    }
    /** total de cada fatura em aberto: segundo o banco e o lançado aqui */
    private bills = signal<{ card_id: string; invoice_date: string; bank: number; grana: number }[]>([]);
    /** saldo das contas (as do banco ligadas na mesma conta daqui somam, ex.: corrente + poupança) e faturas em aberto.
     *  diff > 0: o banco tem mais do que está lançado. */
    checks = computed(() => {
        const byAcc = new Map<string, number>();
        for (const a of this.accounts())
            if (a.account_id && !a.ignored) byAcc.set(a.account_id, (byAcc.get(a.account_id) ?? 0) + (a.balance ?? 0));
        const accs = this.store
            .accounts()
            .filter((a) => byAcc.has(a.id))
            .map((a) => {
                const bank = byAcc.get(a.id)!;
                return {
                    key: a.id,
                    name: a.name.trim(),
                    institution: a.institution,
                    card: '',
                    due: '',
                    bank,
                    grana: a.balance,
                    diff: bank - a.balance,
                };
            });
        const cards = this.bills().flatMap((b) => {
            const c = this.store.cards().find((x) => x.id === b.card_id);
            if (!c) return [];
            const { bank, grana } = b;
            return [
                {
                    key: c.id + b.invoice_date,
                    name: c.name.trim(),
                    institution: c.institution,
                    card: c.id,
                    due: b.invoice_date,
                    bank,
                    grana,
                    diff: bank - grana,
                },
            ];
        });
        return [...accs, ...cards];
    });
    /** lançamento pronto com a diferença; a pessoa confere, muda o nome ou a categoria e salva */
    adjust(c: { key: string; diff: number }) {
        this.store.open({
            kind: c.diff > 0 ? 'income' : 'expense',
            description: 'Ajuste com o banco',
            amount: c.diff,
            account_id: c.key,
            date: today(),
        });
    }
    items = signal<PItem[]>([]);
    accounts = signal<PAccount[]>([]);
    accountsOf = (item: string) => this.accounts().filter((a) => a.item_id === item);
    unmapped = (accs: PAccount[]) => accs.filter((a) => !this.target(a)).length;
    target = (a: PAccount) => (a.ignored ? 'ignore' : a.card_id ? 'c:' + a.card_id : a.account_id ? 'a:' + a.account_id : '');
    statusLabel = (it: PItem) =>
        (
            ({
                UPDATED: 'em dia',
                UPDATING: 'atualizando',
                LOGIN_ERROR: 'reconectar',
                OUTDATED: 'desatualizado',
                WAITING_USER_INPUT: 'aguardando você',
            }) as Record<string, string>
        )[it.status ?? ''] ??
        it.status ??
        'novo';

    constructor() {
        effect(() => {
            this.store.version();
            untracked(() => this.fetch());
        });
        // voltar do Android / Esc fecha o guia
        effect((onCleanup) => {
            if (this.guide() >= 0) onCleanup(onBack(() => this.guide.set(-1)));
        });
        // convite de outra tela (offerBank): abre o guia aqui
        effect(() => {
            if (!ofGuide()) return;
            untracked(() => {
                ofGuide.set(false);
                this.openGuide();
            });
        });
    }

    async fetch() {
        const [i, a, chk, inv] = await Promise.all([
            must(sb.from('pluggy_items').select('*').order('created_at')),
            must(sb.from('pluggy_accounts').select('*').order('name')),
            must(sb.from('invoice_checks').select('card_id, invoice_date, bank_total').gte('invoice_date', today())),
            must(sb.from('invoices').select('card_id, invoice_date, total').gte('invoice_date', today())),
        ]);
        this.bills.set(
            chk.map((k) => ({
                card_id: k.card_id,
                invoice_date: k.invoice_date,
                bank: k.bank_total,
                grana: inv.find((x) => x.card_id === k.card_id && x.invoice_date === k.invoice_date)?.total ?? 0,
            })),
        );
        this.loading.set(false);
        this.items.set(i as PItem[]);
        bankCount.set(i.length);
        this.accounts.set(a as PAccount[]);
        // sugere o destino de contas novas pelo banco (ex.: "Nubank" -> conta/cartão Nubank)
        for (const acc of (a as PAccount[]).filter((x) => !x.account_id && !x.card_id && !x.ignored)) {
            const byLast4 = acc.type === 'CREDIT' ? this.store.cards().find((c) => c.last4 && acc.number?.endsWith(c.last4)) : undefined;
            if (byLast4) {
                await this.map(acc, 'c:' + byLast4.id, true);
                continue;
            }
            const bank = bankOf(acc.name);
            if (!bank || acc.subtype === 'SAVINGS_ACCOUNT') continue; // poupança: o usuário decide
            const pool = acc.type === 'CREDIT' ? this.store.cards() : this.store.accounts();
            const match = pool.filter((p) => bankOf(p.name, (p as { institution?: string | null }).institution)?.id === bank.id);
            if (match.length === 1) await this.map(acc, (acc.type === 'CREDIT' ? 'c:' : 'a:') + match[0].id, true);
        }
    }

    async connect() {
        this.busy.set(true);
        try {
            const { data, error } = await sb.functions.invoke('pluggy', { body: { action: 'connect-token' } });
            if (error || !data?.accessToken) throw new Error('não consegui falar com a Pluggy');
            const { PluggyConnect } = await import('pluggy-connect-sdk');
            const dark = theme() === 'dark' || (!theme() && matchMedia('(prefers-color-scheme: dark)').matches);
            new PluggyConnect({
                connectToken: data.accessToken,
                connectorIds: [MEUPLUGGY],
                selectedConnectorId: MEUPLUGGY,
                language: 'pt',
                theme: dark ? 'dark' : 'light',
                onSuccess: async ({
                    item,
                }: { item: { id: string; status: string; connector?: { name?: string } } } & Record<string, unknown>) => {
                    await must(
                        sb
                            .from('pluggy_items')
                            .upsert({ id: item.id, connector: item.connector?.name ?? 'MeuPluggy', status: item.status }),
                    );
                    notify('Banco conectado. Buscando contas…');
                    await this.sync();
                },
                onError: () => notify('A conexão não foi concluída', { tone: 'error' }),
            }).init();
        } catch (e) {
            notify((e as Error).message, { tone: 'error' });
        } finally {
            this.busy.set(false);
        }
    }

    async sync() {
        const r = await pluggySync();
        if (r)
            notify(r.errors?.length ? `Sincronizado com avisos: ${r.errors[0]}` : syncSummary(r), {
                tone: r.errors?.length ? 'error' : 'ok',
            });
        await this.store.load();
    }

    async map(a: PAccount, v: string, silent = false) {
        const [t, id] = v.split(':');
        const patch = { ignored: v === 'ignore', account_id: t === 'a' ? id : null, card_id: t === 'c' ? id : null };
        await must(sb.from('pluggy_accounts').update(patch).eq('id', a.id));
        this.accounts.update((l) => l.map((x) => (x.id === a.id ? { ...x, ...patch } : x)));
        if (!silent)
            notify(v === 'ignore' ? 'Conta não será sincronizada' : 'Destino salvo. Toque em Sincronizar para trazer os lançamentos.');
    }

    async remove(it: PItem) {
        const ok = await ask(
            `Remover ${this.bankLabel(it)}?`,
            [{ value: 'sim', label: 'Remover conexão', icon: 'delete', danger: true }],
            'Os lançamentos já trazidos continuam. Para voltar a sincronizar será preciso autorizar de novo no MeuPluggy.',
        );
        if (!ok) return;
        await must(sb.from('pluggy_items').delete().eq('id', it.id));
        notify('Conexão removida (os lançamentos já trazidos continuam)');
        this.fetch();
    }
}
