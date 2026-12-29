import { signal } from '@angular/core';
import type { Tx } from './models';

/**
 * Último resultado de cada consulta, em memória (stale-while-revalidate): ao voltar para uma tela ela aparece
 * na hora com o que já tinha e se atualiza quando a rede responde. Limpo ao trocar de usuário.
 */
const memo = new Map<string, unknown>();
/** consulta cujo resultado está na tela agora (uma tela com swr por vez): buscar de novo depois de uma alteração
 *  não esmaece nada, só atualiza; esmaecer fica para o que ainda não tem dado na tela (trocar de mês). */
let shown = '';

/** Alterações que a tela já mostra e as buscas ainda não trouxeram: id (ou transfer_id) → campos novos; null = saiu.
 *  Ficam por cima do que vem da rede (ver `live`), então uma busca que saiu antes da gravação não faz o item voltar. */
export const edits = signal<ReadonlyMap<string, Partial<Tx> | null>>(new Map());
let reads = 0,
    writing = 0,
    /** alguma busca em andamento pode ter saído antes de uma gravação: o que ela trouxer é velho */
    dirty = false;

export function edit(changes: Iterable<[string, Partial<Tx> | null]>) {
    edits.update((m) => {
        const all = new Map(m);
        // duas seguidas no mesmo lançamento (pago, depois categoria): valem as duas
        for (const [id, patch] of changes) all.set(id, patch && { ...all.get(id), ...patch });
        return all;
    });
}
export function forget(ids: string[]) {
    edits.update((m) => new Map([...m].filter(([id]) => !ids.includes(id))));
}
/** Toda gravação passa por aqui. */
export async function write<T>(work: PromiseLike<T>): Promise<T> {
    writing++;
    dirty = true;
    try {
        return await work;
    } finally {
        writing--;
    }
}
export const isWriting = () => writing > 0;

/** Busca o que vai para a tela. Quando a última termina sem gravação no meio, a rede já traz tudo e `edits` zera. */
export async function read<T>(load: () => PromiseLike<T>, apply: (v: T, fresh: boolean) => void) {
    if (!reads++ && !writing) dirty = false;
    let ok = false;
    try {
        const v = await load();
        apply(v, !dirty);
        ok = true;
    } finally {
        if (!--reads && ok && !dirty) edits.set(new Map());
    }
}

/** Linhas da rede com as alterações pendentes por cima. `accepts`: quem pertence à lista (entram as novas, saem as que mudaram). */
export function live(rows: Tx[], accepts: (t: Tx) => boolean = () => true): Tx[] {
    const m = edits();
    if (!m.size) return rows.filter(accepts);
    const ids = new Set(rows.map((t) => t.id));
    const added = [...m.values()].filter((t): t is Tx => !!t?.id && !ids.has(t.id));
    return [...added, ...rows.map((t) => (m.get(t.id) ? { ...t, ...m.get(t.id) } : t))].filter(
        (t) => m.get(t.id) !== null && m.get(t.transfer_id ?? '') !== null && accepts(t),
    );
}

/** Aplica o resultado guardado (se houver), busca de novo e aplica o novo. Devolve se havia algo guardado. */
export async function swr<T>(key: string, load: () => Promise<T>, apply: (v: T) => void): Promise<boolean> {
    const hit = memo.has(key);
    if (hit) apply(memo.get(key) as T);
    await read(load, (v, fresh) => {
        if (fresh) memo.set(key, v);
        shown = key;
        apply(v);
    });
    return hit;
}
export const cached = (key: string) => memo.has(key) || key === shown;
export function clearCache() {
    memo.clear();
}
