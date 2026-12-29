// Open Finance fora da tela de Ajustes (abertura do app, formulário): sem o componente, para não pesar o carregamento inicial.
import { computed, signal } from '@angular/core';
import { notify, sb } from '../../core';

/** Sincronização em andamento: ids dos bancos prontos, de quantos; null = parada. Barra do topo, Início e Ajustes leem daqui. */
export const bankSync = signal<{ done: string[]; total: number } | null>(null);
/** até onde a barra anda: o que já terminou mais quase todo o banco da vez (o CSS leva devagar; só encosta quando termina) */
export const bankSyncPct = computed(() => {
    const s = bankSync();
    if (!s?.total) return 0;
    return s.done.length >= s.total ? 100 : ((s.done.length + 0.85) / s.total) * 100;
});
const stamps = async () =>
    new Map(((await sb.from('pluggy_items').select('id, last_sync_at')).data ?? []).map((i) => [i.id as string, i.last_sync_at as string]));

/** Sincroniza com a Pluggy (função no Supabase). Usado pelo painel e ao abrir o app. null = falhou ou já estava rodando. */
export async function pluggySync(): Promise<{ inserted: number; merged: number; errors: string[] } | null> {
    if (bankSync()) return null;
    bankSync.set({ done: [], total: 0 });
    const before = await stamps();
    bankSync.set({ done: [], total: before.size });
    // a função grava last_sync_at ao terminar cada banco: é o progresso de verdade
    const poll = setInterval(async () => {
        const now = await stamps();
        const done = [...now].filter(([id, at]) => at !== before.get(id)).map(([id]) => id);
        if (bankSync() && done.length > bankSync()!.done.length) bankSync.set({ done, total: before.size });
    }, 1500);
    const { data, error } = await sb.functions.invoke('pluggy', { body: { action: 'sync' } });
    clearInterval(poll);
    if (error) {
        bankSync.set(null);
        notify('Falha ao sincronizar com o banco', { tone: 'error' });
        return null;
    }
    bankSync.set({ done: [...before.keys()], total: before.size });
    setTimeout(() => bankSync.set(null), 500); // a barra chega ao fim antes de sair
    return data;
}
export const syncSummary = (r: { inserted: number }) =>
    r.inserted ? `${r.inserted} ${r.inserted > 1 ? 'lançamentos novos' : 'lançamento novo'} do banco` : 'Bancos em dia, nada novo';

/** bancos conectados (null = ainda não sei); quem preenche: abertura do app e esta tela */
export const bankCount = signal<number | null>(null);
/** pedido para abrir o guia de conexão (vem do convite em outra tela) */
export const ofGuide = signal(false);
/** Convite para conectar o banco no momento certo (salvou lançamento à mão, criou conta), como o dos avisos:
 *  só sem banco conectado e no máximo a cada 14 dias. `go` leva até Ajustes > Bancos. true = mostrou o convite. */
export function offerBank(text: string, go: () => unknown): boolean {
    if (bankCount() !== 0) return false;
    if (Date.now() - Number(localStorage.getItem('grana.bank.ask') ?? 0) < 14 * 864e5) return false;
    localStorage.setItem('grana.bank.ask', String(Date.now()));
    notify(text, {
        action: {
            label: 'Conectar',
            run: () => {
                ofGuide.set(true);
                return go();
            },
        },
    });
    return true;
}
