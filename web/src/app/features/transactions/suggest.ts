// Categoria sugerida pela descrição inteira, com o histórico da própria pessoa. Sem dependências: testável no Node.
import { normDesc } from '../reports/recurring.ts';

export interface Example {
    description: string;
    category_id: string;
}

const STOP = new Set('a o e as os um uma de da do das dos no na nos nas em com por pra para pro ao'.split(' '));
/** "Casa, reserva e presentes" → casa, reserva, presente (sem acento, número, ligação e plural) */
const words = (s: string) => [
    ...new Set(
        normDesc(s)
            .split(' ')
            .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w))
            .map((w) => w.replace(/s$/, '')),
    ),
];

/**
 * Cada palavra vota nas categorias em que já apareceu, em qualquer posição da frase. Palavra rara pesa mais que a comum
 * (idf), e a frase inteira conta como mais uma palavra: repetir uma descrição antiga ganha. O nome da categoria entra como
 * exemplo, então "presente" acha "Presentes e doações" mesmo sem histórico.
 */
export function suggestCategories(desc: string, history: Example[], categories: { id: string; name: string }[], max = 3): string[] {
    const typed = words(desc);
    if (!typed.length) return [];
    const allowed = new Set(categories.map((c) => c.id));
    const docs = [...history, ...categories.map((c) => ({ description: c.name, category_id: c.id }))]
        .filter((d) => allowed.has(d.category_id))
        .map((d) => ({ cat: d.category_id, phrase: normDesc(d.description), words: words(d.description) }));

    const score = new Map<string, number>();
    const vote = (hits: typeof docs) => {
        const weight = Math.log(1 + docs.length / (hits.length || 1));
        for (const d of hits) score.set(d.cat, (score.get(d.cat) ?? 0) + weight / (hits.length + 1)); // +1: visto uma vez só vale metade
    };
    const phrase = normDesc(desc);
    vote(docs.filter((d) => d.phrase === phrase));
    // a última palavra pode estar pela metade ("pres")
    typed.forEach((w, i) => vote(docs.filter((d) => d.words.some((x) => x === w || (i === typed.length - 1 && x.startsWith(w))))));
    return [...score]
        .sort((a, b) => b[1] - a[1])
        .slice(0, max)
        .map(([id]) => id);
}
