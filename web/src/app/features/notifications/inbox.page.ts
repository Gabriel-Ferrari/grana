import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { env } from '../../../env';
import { BrlPipe, Store, ask, edits, must, notify, sb, swr } from '../../core';
import { Icon } from '../../shared/ui/icon';
import { Skeleton } from '../../shared/ui/skeleton';
import { BankLogo, bankByPackage, bankName } from '../../shared/banks';

interface Notif {
    id: string;
    package: string;
    title: string | null;
    body: string;
    posted_at: string;
    status: string;
    transaction_id: string | null;
    parsed: { kind: 'card' | 'expense' | 'income'; amount: number; merchant: string; last4?: string; date: string } | null;
}
interface Device {
    token: string;
    name: string;
    last_seen_at: string | null;
    created_at: string;
}

@Component({
    imports: [BrlPipe, DatePipe, Icon, BankLogo, Skeleton],
    template: `
        <div class="page-title reveal"><h1>Notificações</h1></div>

        @if (!loading() && !devices().length && last(); as l) {
            <div class="notice reveal" role="alert">
                <g-icon name="warning" [size]="20" />
                <div class="grow">
                    <b>Nenhum celular conectado</b>
                    As compras pararam de chegar pelas notificações. A última foi em {{ l | date: 'dd/MM HH:mm' }}.
                </div>
                <button class="btn" (click)="addDevice()">Conectar</button>
            </div>
        }

        <section class="panel reveal">
            <div class="panel-head">
                <h2>Para revisar</h2>
                <span class="chip">{{ pending().length }}</span>
            </div>
            <div class="list">
                @for (n of pending(); track n.id) {
                    <div class="item" animate.leave="out" style="align-items:flex-start">
                        <g-bank [institution]="bankId(n.package)" fallback="notifications" />
                        <div class="grow">
                            <div class="sub">{{ bank(n.package) }} · {{ n.posted_at | date: 'dd/MM HH:mm' }}</div>
                            @if (n.title) {
                                <div class="title">{{ n.title }}</div>
                            }
                            <div style="white-space:pre-wrap;font-size:.9rem;margin:.15rem 0 .4rem">{{ n.body }}</div>
                            @if (n.parsed; as p) {
                                <span class="tag auto"
                                    ><g-icon name="auto_awesome" [size]="13" />{{
                                        p.kind === 'income' ? 'entrada' : p.kind === 'card' ? 'cartão' : 'saída'
                                    }}
                                    · {{ p.amount | brl }} · {{ p.merchant }}{{ p.last4 ? ' · final ' + p.last4 : '' }}</span
                                >
                            } @else {
                                <span class="tag">não entendi o formato</span>
                            }
                        </div>
                        <div class="row" style="flex-direction:column;align-items:stretch">
                            <button class="btn lime" (click)="review(n)"><g-icon name="add" [size]="18" />Lançar</button>
                            <button class="btn ghost" (click)="setStatus(n, 'ignored')">Ignorar</button>
                        </div>
                    </div>
                } @empty {
                    @if (loading()) {
                        <g-skeleton [rows]="2" />
                    } @else {
                        <div class="empty-state">
                            <g-icon name="check_circle" [fill]="true" />
                            <div>
                                <b>Nada para revisar</b>O que o coletor entende vira lançamento sozinho; só aparece aqui o que precisar de
                                você.
                            </div>
                        </div>
                    }
                }
            </div>
        </section>

        <section class="panel reveal">
            <div class="panel-head"><h2>Recentes</h2></div>
            <div class="list">
                @for (n of recent(); track n.id) {
                    <div class="item notif-row">
                        <span class="cat-ico" [style.--cc]="n.status === 'done' ? 'var(--in)' : 'var(--muted)'"
                            ><span class="ms">{{ n.status === 'done' ? 'check' : 'close' }}</span></span
                        >
                        <div class="grow">
                            <div class="title">
                                @if (n.parsed; as p) {
                                    {{ p.amount | brl }} · {{ p.merchant }}
                                } @else {
                                    {{ n.title || n.body }}
                                }
                            </div>
                            <div class="sub">
                                {{ bank(n.package) }} · {{ n.posted_at | date: 'dd/MM HH:mm' }} ·
                                {{ n.status === 'done' ? 'lançado' : 'ignorado' }}
                            </div>
                        </div>
                        @if (n.status === 'ignored') {
                            <button
                                class="btn ghost icon"
                                (click)="setStatus(n, 'pending')"
                                aria-label="Revisar de novo"
                                title="Revisar de novo"
                            >
                                <g-icon name="undo" [size]="20" />
                            </button>
                        } @else {
                            <span class="notif-gap" aria-hidden="true"></span>
                        }
                    </div>
                } @empty {
                    @if (!loading()) {
                        <div class="empty-state">
                            <g-icon name="notifications" />
                            <div><b>Ainda nada</b>O que chegar do celular aparece aqui.</div>
                        </div>
                    }
                }
            </div>
        </section>

        <section class="panel reveal">
            <div class="panel-head">
                <h2>Celulares conectados</h2>
                <button class="btn" (click)="addDevice()"><g-icon name="smartphone" [size]="18" />Conectar celular</button>
            </div>
            <div class="list">
                @for (d of devices(); track d.token) {
                    <div class="item" style="flex-wrap:wrap">
                        <span class="cat-ico" style="--cc: var(--brand)"><span class="ms">smartphone</span></span>
                        <div class="grow">
                            <div class="title">{{ d.name }}</div>
                            <div class="sub">último envio: {{ d.last_seen_at ? (d.last_seen_at | date: 'dd/MM HH:mm') : 'nunca' }}</div>
                        </div>
                        <div class="item-actions">
                            <a class="btn lime" [href]="setupLink(d.token)"><g-icon name="link" [size]="18" />Configurar no app</a>
                            <button class="btn ghost icon" (click)="removeDevice(d.token)" aria-label="Desconectar">
                                <g-icon name="delete" [size]="18" />
                            </button>
                        </div>
                    </div>
                } @empty {
                    @if (!loading()) {
                        <div class="empty-state">
                            <g-icon name="smartphone" />
                            <div>
                                <b>Nenhum celular</b>Toque em “Conectar celular” e depois em “Configurar no app”
                                <i>no próprio celular</i> com o app grana instalado.
                            </div>
                        </div>
                    }
                }
            </div>
            <p class="muted small">
                Para virar lançamento automático, informe em Ajustes o app que notifica cada conta/cartão e o final do cartão.
            </p>
        </section>
    `,
})
export class Inbox {
    store = inject(Store);
    endpoint = env.supabaseUrl + '/functions/v1/ingest';
    private fetched = signal<Notif[]>([]);
    /** sem as que acabaram de ser lançadas ou ignoradas */
    pending = computed(() => this.fetched().filter((n) => edits().get(n.id) !== null));
    loading = signal(true);
    /** quando chegou a última: sem celular conectado, avisa que parou */
    last = computed(() =>
        [...this.fetched(), ...this.recent()]
            .map((n) => n.posted_at)
            .sort()
            .at(-1),
    );
    recent = signal<Notif[]>([]);
    devices = signal<Device[]>([]);
    bank = bankName;
    bankId = (pkg: string) => bankByPackage(pkg)?.id ?? null;
    setupLink = (token: string) => `grana://setup?endpoint=${encodeURIComponent(this.endpoint)}&token=${encodeURIComponent(token)}`;

    constructor() {
        effect(() => {
            this.store.version();
            untracked(() => this.fetch());
        });
    }

    async fetch() {
        await swr(
            'inbox',
            () =>
                Promise.all([
                    must(sb.from('notifications').select('*').eq('status', 'pending').order('posted_at', { ascending: false })),
                    must(sb.from('notifications').select('*').neq('status', 'pending').order('posted_at', { ascending: false }).limit(20)),
                    must(sb.from('devices').select('*').order('created_at')),
                ]),
            ([p, r, d]) => {
                this.fetched.set(p as Notif[]);
                this.recent.set(r as Notif[]);
                this.devices.set(d as Device[]);
                this.loading.set(false);
            },
        ).catch(() => this.loading.set(false)); // o erro já apareceu
    }

    review(n: Notif) {
        const p = n.parsed;
        const card = p?.last4 ? this.store.cards().find((c) => c.last4 === p.last4) : undefined;
        this.store.open(
            {
                kind: p?.kind === 'income' ? 'income' : 'expense',
                description: p?.merchant || n.title || '',
                amount: p ? (p.kind === 'income' ? p.amount : -p.amount) : undefined,
                date: p?.date ?? n.posted_at.slice(0, 10),
                card_id: card?.id ?? null,
                source: 'notification',
            },
            async (txId) => {
                if (!txId) return;
                await this.store
                    .commit([[n.id, null]], async () => {
                        await this.store.saving; // o lançamento precisa existir antes de ligar a notificação a ele
                        return must(sb.from('notifications').update({ status: 'done', transaction_id: txId }).eq('id', n.id));
                    })
                    .catch(() => {}); // o erro já apareceu; a notificação volta à lista
            },
        );
    }

    async setStatus(n: Notif, status: string) {
        if (status === 'ignored')
            notify('Notificação ignorada', { action: { label: 'Desfazer', run: () => this.setStatus(n, 'pending') } });
        await this.store
            .commit([[n.id, status === 'ignored' ? null : {}]], () => must(sb.from('notifications').update({ status }).eq('id', n.id)))
            .catch(() => {}); // o erro já apareceu; o item volta à lista
    }

    async addDevice() {
        await must(sb.from('devices').insert({ name: /Android/.test(navigator.userAgent) ? 'Este Android' : 'Android' }));
        this.fetch();
    }

    async removeDevice(token: string) {
        const ok = await ask(
            'Desconectar este celular?',
            [{ value: 'sim', label: 'Desconectar', icon: 'delete', danger: true }],
            'As compras e Pix param de chegar pelas notificações até você conectar de novo.',
        );
        if (!ok) return;
        await must(sb.from('devices').delete().eq('token', token));
        this.fetch();
    }
}
