import {
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    OnInit,
    afterNextRender,
    computed,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Store, Tx, addMonths, brl, catIcon, must, notify, offerPush, onBack, sb, today, suggestPrefs } from '../../core';
import { invoiceDue } from '../cards/invoice';
import { offerBank } from '../banks/pluggy';
import { Example, suggestCategories } from './suggest';
import { ChipOption, ChipSelect, DatePick, Keypad, Money } from '../../shared/ui/fields';
import { Icon } from '../../shared/ui/icon';
import { SheetDrag } from '../../shared/ui/sheet';

export type TxKind = 'expense' | 'income' | 'transfer';
/** Pré-preenchimento: lançamento existente (edição) ou parcial (novo / vindo de notificação). */
export type TxDraft = Partial<Tx> & {
    kind?: TxKind;
    /** tudo como estava digitado (reabrir depois de falha ao salvar) */ typed?: TxForm['f'];
};
interface SaveOp {
    id: string;
    changes: [string, Partial<Tx> | null][];
    run: () => PromiseLike<unknown>;
}
/** padrões do banco para o lançamento novo aparecer na lista antes de voltar de lá */
const NEW_TX: Omit<Tx, 'id' | 'description' | 'amount' | 'date'> = {
    paid: true,
    account_id: null,
    card_id: null,
    invoice_date: null,
    pays_card_id: null,
    category_id: null,
    transfer_id: null,
    group_id: null,
    installment: null,
    installments: null,
    recurring: false,
    tags: [],
    notes: null,
    source: 'manual',
    attachments: [],
    reviewed: true,
};

@Component({
    selector: 'tx-form',
    imports: [FormsModule, Icon, Money, DatePick, Keypad, ChipSelect, SheetDrag],
    template: `
        <div class="scrim" (click)="closed.emit(null)" (keydown.escape)="closed.emit(null)" tabindex="-1"></div>
        <form
            #sheet
            class="drawer tx"
            [attr.data-kind]="kind()"
            (ngSubmit)="save()"
            role="dialog"
            aria-modal="true"
            [attr.aria-label]="title()"
        >
            <!-- celular: arrastar o cabeçalho para baixo fecha (como folha nativa) -->
            <div class="tx-head" [gSheetDrag]="sheet" (dismissed)="closed.emit(null)">
                <div class="row between">
                    @if (!draft().id && !inv()) {
                        <div class="tx-tabs" role="tablist" aria-label="Tipo">
                            <button
                                type="button"
                                role="tab"
                                [attr.aria-selected]="kind() === 'expense'"
                                [class.on]="kind() === 'expense'"
                                (click)="setKind('expense')"
                            >
                                Despesa
                            </button>
                            <button
                                type="button"
                                role="tab"
                                [attr.aria-selected]="kind() === 'income'"
                                [class.on]="kind() === 'income'"
                                (click)="setKind('income')"
                            >
                                Receita
                            </button>
                            <button
                                type="button"
                                role="tab"
                                [attr.aria-selected]="kind() === 'transfer'"
                                [class.on]="kind() === 'transfer'"
                                (click)="setKind('transfer')"
                            >
                                Transferência
                            </button>
                        </div>
                    } @else {
                        <b class="tx-title">{{ title() }}</b>
                    }
                    <button type="button" class="btn ghost icon on-k" (click)="closed.emit(null)" aria-label="Fechar">
                        <g-icon name="close" />
                    </button>
                </div>
                <div class="tx-amount" (click)="mobile && openKeypad()" (keydown.enter)="mobile && openKeypad()" tabindex="-1">
                    @if (calc(); as c) {
                        <span class="calc-expr" aria-live="polite">{{ fmt(c.acc) }} {{ c.op === '+' ? '+' : '−' }}</span>
                    }
                    <g-money [(cents)]="f.cents" inputId="valor" [keypad]="keypad()" (keydown)="calcKey($event)" />
                    @if (kind() !== 'transfer' && f.origin.startsWith('a:')) {
                        <button
                            type="button"
                            class="thumb"
                            [class.on]="f.paid"
                            (click)="$event.stopPropagation(); f.paid = !f.paid"
                            [attr.aria-pressed]="f.paid"
                            [title]="f.paid ? (kind() === 'income' ? 'Recebido' : 'Pago') : kind() === 'income' ? 'A receber' : 'A pagar'"
                        >
                            <g-icon name="thumb_up" [size]="30" [fill]="f.paid" />
                        </button>
                    }
                </div>
                @if (kind() !== 'transfer' && f.origin.startsWith('a:')) {
                    <small class="tx-paid">{{
                        f.paid ? (kind() === 'income' ? 'Recebido' : 'Pago') : kind() === 'income' ? 'A receber' : 'A pagar'
                    }}</small>
                }
                @if (f.repeat === 'parcelado' && f.cents) {
                    <small class="tx-paid">{{ f.times }}× de {{ fmt(f.cents / f.times) }}</small>
                }
            </div>

            <div class="body tx-body" (pointerdown)="keypad.set(false)">
                @if (kind() !== 'transfer') {
                    @if (!inv()) {
                        <div class="tx-desc" (focusout)="leaveDesc($event)">
                            <label class="tx-row"
                                ><span class="lbl">Descrição</span>
                                <span class="tx-val"
                                    ><g-icon name="edit" class="muted" /><input
                                        #desc
                                        class="bare"
                                        name="d"
                                        [(ngModel)]="f.description"
                                        (ngModelChange)="suggestSoon()"
                                        required
                                        placeholder="Adicione a descrição"
                                        aria-label="Descrição"
                                        autocomplete="off"
                                    />
                                    @if (f.description) {
                                        <button type="button" class="btn ghost icon" (click)="clearDesc()" aria-label="Apagar texto">
                                            <g-icon name="close" [size]="20" />
                                        </button>
                                    }
                                </span>
                            </label>
                            @if (hints().length && !f.category_id) {
                                <div class="suggest-row">
                                    <g-icon name="auto_awesome" [size]="16" />
                                    @for (h of hints(); track h.id) {
                                        <button type="button" class="suggest" (click)="f.category_id = h.id; hints.set([])">
                                            {{ h.name }}
                                        </button>
                                    }
                                </div>
                            }
                            @if (descHints().length) {
                                <!-- descrições já usadas (Organizze): toque preenche descrição e categoria. Flutua: abrir e fechar não empurra o resto -->
                                <div
                                    class="desc-hints"
                                    role="listbox"
                                    aria-label="Descrições usadas antes"
                                    (mousedown)="$event.preventDefault()"
                                >
                                    @for (h of descHints(); track h.description) {
                                        <button type="button" role="option" aria-selected="false" (click)="useDesc(h)">
                                            <span class="ms">history</span><b>{{ h.description }}</b>
                                            @if (store.catById().get(h.category_id ?? ''); as c) {
                                                <span class="muted">{{ c.name }}</span>
                                            }
                                        </button>
                                    }
                                </div>
                            }
                        </div>
                        <div class="tx-row">
                            <span class="lbl">Categoria</span>
                            <g-chip-select
                                variant="row"
                                label="Categoria"
                                placeholder="Sem categoria"
                                [options]="catOptions()"
                                [(value)]="f.category_id"
                                createLabel="Nova categoria"
                                (create)="newCat($event)"
                            />
                        </div>
                    }
                    <div class="tx-row">
                        <span class="lbl">{{ kind() === 'income' ? 'Recebido em' : 'Pago com' }}</span>
                        <g-chip-select
                            variant="row"
                            [label]="kind() === 'income' ? 'Recebido em' : 'Pago com'"
                            [options]="inv() ? accountOptions('a:') : originOptions()"
                            [(value)]="f.origin"
                            [clearable]="false"
                            fallbackIcon="account_balance"
                        />
                        @if (invoiceHint(); as ih) {
                            <small class="invoice-hint"
                                ><g-icon name="credit_card" [size]="15" />Entra na fatura de <b>{{ ih }}</b></small
                            >
                        }
                    </div>
                } @else {
                    <div class="tx-row">
                        <span class="lbl">Saiu de</span>
                        <g-chip-select
                            variant="row"
                            label="Saiu de"
                            [options]="accountOptions('a:')"
                            [(value)]="f.origin"
                            [clearable]="false"
                            fallbackIcon="account_balance"
                        />
                    </div>
                    <div class="tx-row">
                        <span class="lbl">Entrou em</span>
                        <g-chip-select
                            variant="row"
                            label="Entrou em"
                            placeholder="Escolha a conta"
                            [options]="accountOptions('')"
                            [(value)]="f.to"
                            [clearable]="false"
                            fallbackIcon="account_balance"
                        />
                    </div>
                }

                <div class="tx-row"><span class="lbl">Data</span><g-date [value]="f.date" (valueChange)="setDate($event)" /></div>

                @if (kind() !== 'transfer') {
                    @if (repeatable()) {
                        <div class="tx-row">
                            <span class="lbl">Repetir lançamento</span>
                            <div class="row wrap">
                                <button
                                    type="button"
                                    class="pill"
                                    [class.on]="f.repeat === 'fixo'"
                                    (click)="f.repeat = f.repeat === 'fixo' ? 'none' : 'fixo'"
                                >
                                    <g-icon name="repeat" [size]="18" />Fixo
                                </button>
                                <button
                                    type="button"
                                    class="pill"
                                    [class.on]="f.repeat === 'parcelado'"
                                    (click)="f.repeat = f.repeat === 'parcelado' ? 'none' : 'parcelado'"
                                >
                                    <g-icon name="credit_card" [size]="18" />Parcelado
                                </button>
                                @if (f.repeat === 'parcelado') {
                                    <span class="stepper">
                                        <button type="button" (click)="f.times = Math.max(2, f.times - 1)" aria-label="Menos parcelas">
                                            −
                                        </button>
                                        <b>{{ f.times }}×</b>
                                        <button type="button" (click)="f.times = Math.min(72, f.times + 1)" aria-label="Mais parcelas">
                                            +
                                        </button>
                                    </span>
                                }
                            </div>
                            @if (f.repeat === 'parcelado') {
                                <!-- como no Organizze: cada opção mostra quantas parcelas e o valor de cada -->
                                <div class="parc-grid" role="radiogroup" aria-label="Número de parcelas">
                                    @for (n of parcOptions; track n) {
                                        <button
                                            type="button"
                                            role="radio"
                                            [attr.aria-checked]="f.times === n"
                                            [class.on]="f.times === n"
                                            (click)="f.times = n"
                                        >
                                            <b>{{ n }}x</b><span>{{ fmt(per(n)) }}</span>
                                        </button>
                                    }
                                </div>
                                <p class="parc-sum">
                                    <b>{{ f.times }}x de {{ fmt(per(f.times)) }}</b>
                                    @if (first(f.times) !== per(f.times)) {
                                        <span class="muted"> (1ª de {{ fmt(first(f.times)) }})</span>
                                    }
                                    <span class="muted"> · total {{ fmt(f.cents) }}</span>
                                </p>
                            }
                            @if (f.repeat === 'fixo') {
                                <small class="muted">Repete todo mês pelos próximos 12 meses.</small>
                            }
                        </div>
                    }
                    @if (draft().id && draft().installments; as n) {
                        <div class="tx-row">
                            <span class="lbl">Parcelado</span>
                            <p class="parc-sum" style="margin:0">
                                <b>Parcela {{ draft().installment }} de {{ n }}</b> · {{ fmt(f.cents) }} cada
                                <span class="muted"> · total ≈ {{ fmt(f.cents * n) }}</span>
                            </p>
                        </div>
                    }
                    <button type="button" class="btn ghost more-toggle" (click)="more.set(!more())" [attr.aria-expanded]="more()">
                        {{ more() ? 'Menos opções' : 'Mais opções' }}<g-icon [name]="more() ? 'chevron_left' : 'expand_more'" [size]="20" />
                    </button>
                    <div class="more-fields" [class.open]="more()">
                        <div>
                            <label class="tx-row"
                                ><span class="lbl">Tags</span
                                ><span class="tx-val"
                                    ><g-icon name="sell" class="muted" /><input
                                        class="bare"
                                        name="t"
                                        [(ngModel)]="f.tags"
                                        placeholder="viagem, presente…" /></span
                            ></label>
                            <label class="tx-row"
                                ><span class="lbl">Observação</span
                                ><span class="tx-val"
                                    ><g-icon name="notes" class="muted" /><textarea
                                        class="bare"
                                        name="obs"
                                        rows="2"
                                        [(ngModel)]="f.notes"
                                        placeholder="Opcional"
                                    ></textarea></span
                            ></label>
                            <div class="tx-row">
                                <span class="lbl">Anexos</span>
                                <div class="att-list">
                                    @for (a of f.attachments; track a) {
                                        <span class="att"
                                            ><button type="button" (click)="openAtt(a)" [title]="'Abrir ' + attName(a)">
                                                <g-icon [name]="a.endsWith('.pdf') ? 'description' : 'image'" [size]="18" />{{ attName(a) }}
                                            </button>
                                            <button
                                                type="button"
                                                class="att-x"
                                                (click)="f.attachments = f.attachments.filter((x) => x !== a)"
                                                [attr.aria-label]="'Tirar ' + attName(a)"
                                            >
                                                <g-icon name="close" [size]="16" /></button
                                        ></span>
                                    }
                                    <label class="btn ghost att-add"
                                        ><g-icon name="attach_file" [size]="18" />{{ uploading() ? 'Enviando…' : 'Adicionar anexo' }}
                                        <input
                                            type="file"
                                            accept="image/*,application/pdf"
                                            multiple
                                            hidden
                                            (change)="upload($event)"
                                            [disabled]="uploading()"
                                    /></label>
                                </div>
                            </div>
                        </div>
                    </div>
                }
            </div>

            @if (keypad()) {
                <div class="keypad-sheet" gSheetDrag (dismissed)="keypad.set(false)">
                    <span class="grabber"></span>
                    <g-keypad
                        (key)="$event < 0 ? money()?.back() : money()?.press($event)"
                        (op)="onOp($event)"
                        (done)="onOp('='); keypad.set(false)"
                    />
                </div>
            }

            <footer>
                <div class="row">
                    @if (draft().id) {
                        <button type="button" class="btn ghost icon danger" (click)="remove()" aria-label="Excluir" title="Excluir">
                            <g-icon name="delete" [size]="22" />
                        </button>
                        @if (kind() !== 'transfer' && !inv()) {
                            <button
                                type="button"
                                class="btn ghost icon"
                                (click)="duplicate()"
                                aria-label="Duplicar"
                                title="Duplicar (novo lançamento igual, com data de hoje)"
                            >
                                <g-icon name="content_copy" [size]="22" />
                            </button>
                        }
                    }
                </div>
                <div class="row">
                    @if (!draft().id && !inv()) {
                        <button type="button" class="btn ghost" [disabled]="busy()" (click)="save(true)" title="Salvar e lançar outro">
                            + Outro
                        </button>
                    }
                    <button class="btn save" [disabled]="busy()"><g-icon name="check" [size]="22" />Salvar</button>
                </div>
            </footer>
        </form>
    `,
})
export class TxForm implements OnInit {
    store = inject(Store);
    router = inject(Router);
    draft = input<TxDraft>({});
    /** id do primeiro lançamento salvo, ou null se cancelou/excluiu */
    /** fecha o formulário: id salvo, ou null se cancelou (não usa "close", que é evento nativo) */
    closed = output<string | null>();
    busy = signal(false);
    more = signal(false);
    /** celular: começa pelo teclado numérico (como no Organizze) */
    mobile = matchMedia('(max-width: 860px)').matches;
    keypad = signal(false);
    kind = signal<TxKind>('expense');
    hints = signal<{ id: string; name: string }[]>([]);
    topCats = signal<string[]>([]);
    private cdr = inject(ChangeDetectorRef);
    money = viewChild(Money);
    private desc = viewChild<ElementRef<HTMLInputElement>>('desc');
    fmt = (c: number) => brl(Math.round(c));
    private timer?: ReturnType<typeof setTimeout>;

    f = {
        description: '',
        cents: 0,
        date: today(),
        paid: true,
        origin: '',
        to: '',
        category_id: '',
        repeat: 'none' as 'none' | 'parcelado' | 'fixo',
        times: 2,
        tags: '',
        notes: '',
        attachments: [] as string[],
    };
    parcOptions = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24];
    /** valor de cada parcela (a 1ª leva os centavos que sobram, como no save) */
    per = (n: number) => Math.floor(this.f.cents / n);
    first = (n: number) => this.f.cents - this.per(n) * (n - 1);
    uploading = signal(false);
    /** enviados nesta abertura e ainda não salvos: saem do Storage se o formulário fechar sem salvar */
    private uploaded: string[] = [];
    attName = (p: string) =>
        p
            .split('/')
            .pop()!
            .replace(/^[0-9a-f-]{36}-/, '');
    /** comprovantes: bucket privado "anexos", pasta do usuário; abre por link assinado de 10 min */
    async upload(e: Event) {
        const input = e.target as HTMLInputElement,
            uid = this.store.session()?.user.id;
        if (!uid || !input.files?.length) return;
        this.uploading.set(true);
        try {
            for (const file of Array.from(input.files)) {
                if (file.size > 10 * 1024 * 1024) {
                    notify(`${file.name}: máximo 10 MB`, { tone: 'error' });
                    continue;
                }
                const path = `${uid}/${crypto.randomUUID()}-${file.name.normalize('NFD').replace(/[^\w.-]+/g, '_')}`;
                const { error } = await sb.storage.from('anexos').upload(path, file, { contentType: file.type });
                if (error) {
                    notify(error.message, { tone: 'error' });
                    continue;
                }
                this.f.attachments = [...this.f.attachments, path];
                this.uploaded.push(path);
            }
        } finally {
            this.uploading.set(false);
            input.value = '';
        }
    }
    async openAtt(path: string) {
        const { data, error } = await sb.storage.from('anexos').createSignedUrl(path, 600);
        if (error) return notify(error.message, { tone: 'error' });
        window.open(data.signedUrl, '_blank', 'noopener');
    }

    accounts = computed(() => this.store.accounts().filter((a) => !a.archived));
    cards = computed(() => this.store.cards().filter((c) => !c.archived));
    /** pagamento de fatura (aberto em Cartões, como no Organizze): só valor, conta, data e anexos */
    inv = computed(() => !!this.draft().pays_card_id);
    /** novo, ou avulso já salvo: compra parcelada que chegou da notificação/banco como um valor só vira parcelas aqui */
    repeatable = computed(() => {
        const d = this.draft();
        return !this.inv() && !(d.id && (d.group_id || d.installments || d.recurring || d.transfer_id));
    });
    title = computed(() =>
        this.inv()
            ? this.draft().id
                ? 'Pagamento de fatura'
                : 'Pagar fatura ' + (this.store.originName().get(this.draft().pays_card_id!) ?? '').trim()
            : (this.draft().id ? 'Editar ' : 'Nova ') + { expense: 'despesa', income: 'receita', transfer: 'transferência' }[this.kind()],
    );

    constructor() {
        afterNextRender(() => {
            if (!this.mobile) this.money()?.focus();
        });
        // voltar do Android: fecha o teclado do valor primeiro, depois o formulário
        const arm = (): (() => void) =>
            (this.unback = onBack(() => {
                if (!this.keypad()) return this.closed.emit(null);
                this.keypad.set(false);
                arm();
            }));
        arm();
        // teclado do sistema: --kb e classe kb em <html> (ui-state) fazem a folha terminar em cima dele, com topo compacto
        inject(DestroyRef).onDestroy(() => {
            this.unback();
            void this.store.dropUnusedFiles(this.uploaded);
        });
    }
    private unback = () => {};

    /** categoria nova direto na lista (Organizze): cria com o nome e já seleciona; cor e ícone se ajustam em Ajustes */
    async newCat(name: string) {
        const c = await must(
            sb
                .from('categories')
                .insert({ name, kind: this.kind() === 'income' ? 'income' : 'expense', color: '#1f6f4a' })
                .select('id')
                .single(),
        );
        await this.store.load();
        this.f.category_id = c.id;
        notify(`Categoria ${name} criada`);
    }

    // métodos (não computed): dependem de campos do formulário, que não são signals
    cats() {
        const k = this.kind() === 'income' ? 'income' : 'expense';
        const all = this.store.categories().filter((c) => c.kind === k && !c.archived);
        return all.filter((c) => !c.parent_id).flatMap((p) => [p, ...all.filter((c) => c.parent_id === p.id)]);
    }
    originName() {
        const [, id] = this.f.origin.split(':');
        return this.store.originName().get(id) ?? '';
    }
    originInstitution() {
        const [t, id] = this.f.origin.split(':');
        return (
            (t === 'c'
                ? this.store.cards().find((c) => c.id === id)?.institution
                : this.store.accounts().find((a) => a.id === id)?.institution) ?? null
        );
    }
    toName() {
        return this.store.originName().get(this.f.to) ?? '';
    }
    openKeypad() {
        this.keypad.set(true);
    }
    Math = Math;
    catOptions(): ChipOption[] {
        const all = this.cats().map((c) => ({
            value: c.id,
            label: c.name,
            icon: catIcon(c),
            color: c.color,
            sub: !!c.parent_id,
            group: 'Todas',
        }));
        const top = this.topCats()
            .map((id) => all.find((o) => o.value === id))
            .filter((o): o is NonNullable<typeof o> => !!o)
            .map((o) => ({ ...o, group: 'Mais usadas', sub: false }));
        return top.length ? [...top, ...all] : all.map((o) => ({ ...o, group: undefined }));
    }
    invoiceHint() {
        const [t, id] = this.f.origin.split(':');
        const c = t === 'c' ? this.store.cards().find((x) => x.id === id) : undefined;
        if (!c) return null;
        const due = invoiceDue(this.f.date, c.closing_day, c.due_day);
        return new Date(due + 'T12:00:00').toLocaleDateString('pt-BR', { month: 'long' }) + ` (vence ${due.slice(8)}/${due.slice(5, 7)})`;
    }
    originOptions(): ChipOption[] {
        return [
            ...this.accounts().map((a) => ({
                value: 'a:' + a.id,
                label: a.name,
                group: 'Contas',
                bank: { name: a.name, institution: a.institution },
            })),
            ...this.cards().map((c) => ({
                value: 'c:' + c.id,
                label: c.name,
                group: 'Cartões de crédito',
                hint: 'Cartão de crédito' + (c.last4 ? ' · final ' + c.last4 : ''),
                card: { name: c.name, institution: c.institution, color: c.color },
            })),
        ];
    }
    accountOptions(prefix: string): ChipOption[] {
        return this.accounts().map((a) => ({ value: prefix + a.id, label: a.name, bank: { name: a.name, institution: a.institution } }));
    }
    catColor() {
        return this.store.catById().get(this.f.category_id)?.color ?? 'var(--muted)';
    }
    catIconName() {
        return this.f.category_id ? catIcon(this.store.catById().get(this.f.category_id)) : 'category';
    }

    ngOnInit() {
        const d = this.draft();
        this.kind.set(d.kind ?? (d.transfer_id ? 'transfer' : (d.amount ?? -1) > 0 ? 'income' : 'expense'));
        Object.assign(this.f, {
            description: d.description ?? '',
            cents: d.amount ? Math.abs(d.amount) : 0,
            date: d.date ?? today(),
            paid: d.paid ?? true,
            origin: d.card_id
                ? 'c:' + d.card_id
                : d.account_id
                  ? 'a:' + d.account_id
                  : this.accounts()[0]
                    ? 'a:' + this.accounts()[0].id
                    : '',
            category_id: d.category_id ?? '',
            tags: (d.tags ?? []).join(', '),
            notes: d.notes ?? '',
            attachments: [...(d.attachments ?? [])],
            ...d.typed,
        });
        // transferência aberta por uma das pernas: as duas contas vêm do par
        if (d.id && d.transfer_id && !d.typed)
            sb.from('transactions')
                .select('account_id, amount')
                .eq('transfer_id', d.transfer_id)
                .then(({ data }) => {
                    for (const l of data ?? []) {
                        if (l.amount < 0) this.f.origin = 'a:' + l.account_id;
                        else this.f.to = l.account_id;
                    }
                    this.cdr.markForCheck(); // f não é signal
                });
        this.more.set(!!(d.tags?.length || d.notes || d.attachments?.length));
        this.keypad.set(this.mobile && !d.id && !d.amount);
        if (!d.id && d.description) this.suggestSoon();
        sb.rpc('report_by_category', { p_from: addMonths(today(), -2), p_to: today() }).then(({ data }) =>
            this.topCats.set(
                ((data ?? []) as { category_id: string; expense: number; income: number }[])
                    .filter((r) => r.category_id)
                    .sort((a, b) => b.expense + b.income - (a.expense + a.income))
                    .slice(0, 5)
                    .map((r) => r.category_id),
            ),
        );
    }

    setKind(k: TxKind) {
        this.kind.set(k);
        // transferência sai de uma conta: o cartão escolhido antes vira a primeira conta
        if (k === 'transfer' && this.f.origin.startsWith('c:')) this.f.origin = this.accounts()[0] ? 'a:' + this.accounts()[0].id : '';
        if (this.f.category_id && this.store.catById().get(this.f.category_id)?.kind !== (k === 'income' ? 'income' : 'expense'))
            this.f.category_id = '';
        void this.loadCatHints();
    }

    /** descrições já usadas que contêm o texto digitado (janela e origem configuráveis em Ajustes) */
    descHints = signal<{ description: string; category_id: string | null }[]>([]);
    useDesc(h: { description: string; category_id: string | null }) {
        this.f.description = h.description;
        if (
            !this.f.category_id &&
            h.category_id &&
            this.store.catById().get(h.category_id)?.kind === (this.kind() === 'income' ? 'income' : 'expense')
        )
            this.f.category_id = h.category_id;
        this.descHints.set([]);
        this.hints.set([]);
    }
    clearDesc() {
        this.f.description = '';
        this.descHints.set([]);
        this.hints.set([]);
        this.desc()?.nativeElement.focus();
    }
    /** saiu da descrição (sem ser para a própria lista): fecha a lista */
    leaveDesc(e: FocusEvent) {
        if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node | null)) this.descHints.set([]);
    }
    private async loadDescHints(desc: string) {
        if (desc.length < 2) return this.descHints.set([]);
        const pr = suggestPrefs(),
            id = this.draft().id;
        let q = sb
            .from('transactions')
            .select('description, category_id')
            .ilike('description', '%' + desc.replace(/[%_\\]/g, '\\$&') + '%')
            .is('transfer_id', null)
            .is('pays_card_id', null);
        if (id) q = q.neq('id', id); // a descrição que ele já tem não é sugestão
        if (pr.months) q = q.gte('date', addMonths(today(), -pr.months));
        if (pr.sameOrigin) {
            const o = this.origin();
            q = o.card_id ? q.eq('card_id', o.card_id) : o.account_id ? q.eq('account_id', o.account_id) : q;
        }
        const { data } = await q.order('date', { ascending: false }).limit(120);
        // resposta atrasada: já escreveu outra coisa ou saiu do campo
        if (desc !== this.f.description.trim() || document.activeElement !== this.desc()?.nativeElement) return;
        // mais usadas primeiro; a mesma descrição (sem espaço/caixa) conta uma vez, com a categoria mais recente
        const seen = new Map<string, { description: string; category_id: string | null; n: number }>();
        for (const r of (data ?? []) as { description: string; category_id: string | null }[]) {
            const k = r.description.trim().toLowerCase();
            if (k === desc.toLowerCase()) continue;
            const e = seen.get(k);
            if (e) e.n++;
            else seen.set(k, { description: r.description.trim(), category_id: r.category_id, n: 1 });
        }
        this.descHints.set([...seen.values()].sort((a, b) => b.n - a.n).slice(0, 5));
    }

    /** shortcut: só os 1000 últimos com categoria (uma página da API); se faltar histórico antigo, levar a conta para o banco */
    private history?: Promise<Example[]>;
    private async loadCatHints() {
        if (this.f.description.trim().length < 3 || this.f.category_id) return this.hints.set([]);
        const history = await (this.history ??= Promise.resolve(
            sb
                .from('transactions')
                .select('description, category_id')
                .not('category_id', 'is', null)
                .is('transfer_id', null)
                .is('pays_card_id', null)
                .lte('date', today())
                .order('date', { ascending: false })
                .limit(1000),
        ).then(({ data }) => (data ?? []) as Example[]));
        const cats = this.cats();
        this.hints.set(
            suggestCategories(this.f.description, history, cats).map((id) => ({ id, name: cats.find((c) => c.id === id)!.name })),
        );
    }

    suggestSoon() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => {
            const desc = this.f.description.trim();
            void this.loadDescHints(desc);
            void this.loadCatHints();
        }, 300);
    }

    private origin() {
        const [t, id] = this.f.origin.split(':');
        return { account_id: t === 'a' ? id : null, card_id: t === 'c' ? id : null };
    }

    /** calculadora do valor (como no Organizze): acumulado + operação pendente; o número digitado é o próximo termo */
    calc = signal<{ acc: number; op: '+' | '-' } | null>(null);
    onOp(o: '+' | '-' | '=' | 'C') {
        if (o === 'C') {
            this.f.cents = 0;
            this.calc.set(null);
            return;
        }
        const c = this.calc(),
            cur = this.f.cents;
        const acc = !c ? cur : !cur ? c.acc : c.op === '+' ? c.acc + cur : c.acc - cur;
        if (o === '=') {
            this.f.cents = Math.max(0, acc);
            this.calc.set(null);
        } else {
            this.calc.set({ acc, op: o });
            this.f.cents = 0;
        }
    }
    /** desktop: + − = no campo do valor */
    calcKey(e: KeyboardEvent) {
        const o = e.key === '+' ? '+' : e.key === '-' ? '-' : e.key === '=' ? '=' : null;
        if (o) {
            e.preventDefault();
            this.onOp(o);
        }
    }

    /** Fecha no toque: a tela já mostra o resultado (store.commit) e a rede corre atrás. Falhou: o aviso reabre com o que foi digitado. */
    save(another = false) {
        if (this.busy()) return; // toque duplo durante a saída da folha
        if (this.calc()) this.onOp('=');
        const total = this.f.cents;
        if (total <= 0) {
            if (this.mobile) this.keypad.set(true);
            else this.money()?.focus();
            return notify('Digite o valor', { tone: 'error' });
        }
        if (!this.f.origin) return notify('Escolha a conta', { tone: 'error' });
        const d = this.draft();
        const transfer = this.kind() === 'transfer';
        const description = this.f.description.trim();
        if (!transfer && !description) {
            this.keypad.set(false);
            this.desc()?.nativeElement.focus();
            return notify('Digite a descrição', { tone: 'error' });
        }
        const op = transfer ? this.transferOp(total) : this.txOp(total, description);
        if (!op) return notify('Escolha contas diferentes', { tone: 'error' });
        this.busy.set(true);
        const files = [...(d.attachments ?? []), ...this.uploaded];
        this.uploaded = [];
        const typed: TxDraft = { ...d, kind: this.kind(), typed: { ...this.f } };
        const done = this.store.form()?.done;
        const saving = this.store.commit(op.changes, op.run);
        this.store.saving = saving;
        saving.then(
            () => {
                // anexo tirado (ou enviado e não salvo, como na transferência): sai do Storage se nenhum lançamento usa
                void this.store.dropUnusedFiles(files);
                if (d.id && !transfer && this.f.category_id && this.f.category_id !== d.category_id)
                    void this.store.offerSameDesc({ id: d.id, description }, typed.typed!.category_id);
            },
            () =>
                notify('Não foi possível salvar. Nada do que você digitou se perdeu.', {
                    tone: 'error',
                    action: { label: 'Abrir', run: () => this.store.open(typed, done) },
                }),
        );
        this.saidSaved();
        if (another) {
            // mantém tipo, conta e data; limpa o resto (como "salvar e incluir outro" do Meu Dinheiro)
            Object.assign(this.f, { cents: 0, description: '', category_id: '', repeat: 'none', tags: '', notes: '', attachments: [] });
            this.hints.set([]);
            this.busy.set(false);
            if (this.mobile) this.keypad.set(true);
            else this.money()?.focus();
            return;
        }
        this.closed.emit(op.id);
    }

    /** aviso de salvo, ou um convite no lugar dele quando é o momento natural */
    private saidSaved() {
        const d = this.draft();
        // conta a pagar/receber: oferecer o aviso no vencimento
        const bill = !d.id && this.kind() !== 'transfer' && !!this.origin().account_id && (!this.f.paid || this.f.repeat === 'fixo');
        // lançou à mão sem banco conectado: mostrar que dá para chegar sozinho (Open Finance)
        const manual = !d.id && !this.inv() && this.kind() !== 'transfer' && (d.source ?? 'manual') === 'manual';
        if (bill && offerPush('Salvo. Quer um aviso no dia do vencimento?')) return;
        if (
            manual &&
            offerBank('Salvo. Quer que os lançamentos cheguem sozinhos do banco? Conecte pelo Open Finance, grátis.', () =>
                this.router.navigate(['/ajustes'], { fragment: 'bancos' }),
            )
        )
            return;
        notify(
            d.id
                ? 'Alterações salvas'
                : this.inv()
                  ? 'Fatura paga. Limite liberado.'
                  : this.kind() === 'transfer'
                    ? 'Transferência registrada'
                    : 'Lançamento salvo',
        );
    }

    /** o que muda na tela, como gravar e o id do lançamento */
    private transferOp(total: number): SaveOp | null {
        const d = this.draft(),
            { account_id } = this.origin(),
            to = this.f.to;
        if (!to || account_id === to) return null;
        const description = this.f.description.trim() || 'Transferência',
            date = this.f.date;
        const leg = (out: boolean) => ({ description, date, amount: out ? -total : total, account_id: out ? account_id : to });
        if (d.id && d.transfer_id) {
            const transfer_id = d.transfer_id;
            return {
                id: d.id,
                changes: [[d.id, leg(d.amount! < 0)]],
                run: async () => {
                    const legs = await must(sb.from('transactions').select('id, amount').eq('transfer_id', transfer_id));
                    await Promise.all(
                        legs.map((l) =>
                            must(
                                sb
                                    .from('transactions')
                                    .update(leg(l.amount < 0))
                                    .eq('id', l.id),
                            ),
                        ),
                    );
                },
            };
        }
        const transfer_id = crypto.randomUUID();
        const rows = [true, false].map((out) => ({ id: crypto.randomUUID(), ...leg(out), transfer_id }));
        return {
            id: rows[0].id,
            changes: rows.map((r) => [r.id, { ...NEW_TX, ...r }]),
            run: () => must(sb.from('transactions').insert(rows)),
        };
    }

    private txOp(total: number, description: string): SaveOp {
        const d = this.draft(),
            sign = this.kind() === 'income' ? 1 : -1,
            { account_id, card_id } = this.origin(),
            card = this.store.cards().find((c) => c.id === card_id);
        const base = {
            description,
            account_id,
            card_id,
            category_id: this.f.category_id || null,
            tags: this.tagList(),
            notes: this.f.notes || null,
            paid: card_id ? true : this.f.paid,
            ...(this.f.attachments.length || d.attachments?.length ? { attachments: this.f.attachments } : {}),
            ...(d.pays_card_id ? { pays_card_id: d.pays_card_id, invoice_date: d.invoice_date } : {}),
        };
        /** a fatura quem decide é o banco de dados (gatilho); na tela, a mesma regra até ele responder */
        const onScreen = (date: string) =>
            !card || (d.id && d.date === date && d.card_id === card.id)
                ? {}
                : { invoice_date: invoiceDue(date, card.closing_day, card.due_day) };
        if (d.id && this.f.repeat === 'none') {
            const id = d.id,
                patch = { ...base, amount: sign * total, date: this.f.date, reviewed: true };
            return {
                id,
                changes: [[id, { ...patch, ...onScreen(patch.date) }]],
                run: () => must(sb.from('transactions').update(patch).eq('id', id)),
            };
        }
        const n = this.f.repeat === 'parcelado' ? Math.max(2, this.f.times) : this.f.repeat === 'fixo' ? 12 : 1;
        const group_id = n > 1 ? crypto.randomUUID() : null;
        const per = this.f.repeat === 'parcelado' ? Math.floor(total / n) : total;
        // ponytail: "fixo" gera 12 meses; estender quando precisar (ou virar tabela de recorrências)
        const rows = Array.from({ length: n }, (_, i) => ({
            // já salvo: ele vira a 1ª (mantém ext_id do banco)
            id: i === 0 && d.id ? d.id : crypto.randomUUID(),
            ...base,
            amount: sign * (i === 0 && this.f.repeat === 'parcelado' ? total - per * (n - 1) : per),
            date: addMonths(this.f.date, i),
            paid: i === 0 ? base.paid : !!card_id,
            group_id,
            installment: this.f.repeat === 'parcelado' ? i + 1 : null,
            installments: this.f.repeat === 'parcelado' ? n : null,
            recurring: this.f.repeat === 'fixo',
            source: d.source ?? 'manual',
        }));
        const [{ id, ...first }, ...rest] = rows;
        return {
            id,
            changes: rows.map((r) => [r.id, { ...NEW_TX, ...r, ...onScreen(r.date) }]),
            run: async () => {
                if (!d.id) return must(sb.from('transactions').insert(rows));
                // insere as próximas antes, para uma falha não deixar só a 1ª
                await must(sb.from('transactions').insert(rest));
                return must(
                    sb
                        .from('transactions')
                        .update({ ...first, reviewed: true })
                        .eq('id', id),
                );
            },
        };
    }
    private tagList = () =>
        this.f.tags
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);

    /** Data futura nasce "a pagar"/"a receber": o dinheiro ainda não saiu (o banco confirma na sincronização). Dá para trocar no polegar. */
    setDate(v: string) {
        if (v > today() && v !== this.f.date) this.f.paid = false;
        this.f.date = v;
    }

    /** Abre um lançamento novo com os mesmos dados (data de hoje), como no Organizze. */
    duplicate() {
        const draft: TxDraft = {
            kind: this.kind(),
            description: this.f.description,
            amount: (this.kind() === 'income' ? 1 : -1) * this.f.cents,
            date: today(),
            paid: this.f.paid,
            category_id: this.f.category_id || null,
            notes: this.f.notes || null,
            ...this.origin(),
            tags: this.tagList(),
        };
        this.store.form.set(null); // recria o formulário
        setTimeout(() => this.store.open(draft));
    }

    async remove() {
        const d = this.draft();
        if (!d.id) return;
        if (await this.store.removeTx(d)) this.closed.emit(null);
    }
}
