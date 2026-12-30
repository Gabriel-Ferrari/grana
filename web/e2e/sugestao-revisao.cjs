// Revisar um lançamento do banco: ao digitar, sugere descrições já usadas. Cria e apaga os próprios dados.
const { chromium } = require('playwright');
const URL = process.env.TARGET_URL || 'http://localhost:4200', OUT = process.env.OUT_DIR;
const API = 'http://127.0.0.1:54321/rest/v1/', KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';
const ok = (n, c, x = '') => console.log(`${c ? '✅' : '❌'} ${n}${x ? ' — ' + x : ''}`);
(async () => {
    const b = await chromium.launch({ headless: true });
    const page = await b.newPage({ viewport: { width: 390, height: 844 } });
    const uid = Date.now().toString(36), USED = `Imposto de renda ${uid}`, BANK = `PIX ENVIADO ${uid}`;
    let rest;
    try {
        await page.goto(URL);
        await page.getByLabel('E-mail').fill(process.env.TEST_EMAIL);
        await page.getByLabel('Senha', { exact: true }).fill(process.env.TEST_PASSWORD);
        await page.getByRole('button', { name: 'Entrar', exact: true }).click();
        const token = await (await page.waitForFunction(() => {
            const k = Object.keys(localStorage).find((x) => /^sb-.*-auth-token$/.test(x));
            return k && JSON.parse(localStorage.getItem(k)).access_token;
        })).jsonValue();
        rest = async (path, method = 'GET', body) => {
            const r = await fetch(API + path, {
                method,
                headers: { apikey: KEY, authorization: `Bearer ${token}`, 'content-type': 'application/json', prefer: 'return=representation' },
                body: body && JSON.stringify(body),
            });
            if (!r.ok) throw new Error(`${method} ${path}: ${await r.text()}`);
            return r.json();
        };
        const [acc] = await rest('accounts?select=id&limit=1');
        const [cat] = await rest('categories?select=id,name&kind=eq.expense&archived=is.false&limit=1');
        const date = new Date().toISOString().slice(0, 10), row = { account_id: acc.id, amount: -82800, date, paid: true };
        await rest('transactions', 'POST', [
            { ...row, description: USED, category_id: cat.id, reviewed: true },
            { ...row, description: BANK, category_id: null, reviewed: false },
        ]);
        await page.goto(URL + '/revisar');
        await page.locator('.rev-item', { hasText: BANK }).locator('.title').click();
        const input = page.locator('input[name=d]'), hints = page.locator('.desc-hints button');
        await input.waitFor();
        await page.waitForTimeout(800);
        ok('abrir não mostra a lista sozinha', (await hints.count()) === 0);
        await input.fill(BANK.slice(0, -1));
        await page.waitForTimeout(1200);
        ok('não sugere a descrição do próprio lançamento', !(await hints.allInnerTexts()).some((h) => h.includes(BANK)));
        await input.fill('impos');
        const hit = hints.filter({ hasText: USED });
        await hit.waitFor({ timeout: 5000 }).catch(() => null);
        ok('sugere descrição já usada na revisão', (await hit.count()) === 1, (await hints.allInnerTexts()).join(' | ').replace(/\n/g, ' '));
        await page.screenshot({ path: `${OUT}/sugestao-revisao.png` });
        await hit.click();
        ok('tocar preenche a descrição', (await input.inputValue()) === USED);
        await page.locator('.btn.save').click();
        await page.locator('.rev-item', { hasText: BANK }).waitFor({ state: 'detached' });
        await page.waitForTimeout(1000);
        const saved = await rest(`transactions?select=category_id,reviewed&description=eq.${encodeURIComponent(USED)}`);
        ok('salvou revisado e com a categoria', saved.length === 2 && saved.every((t) => t.reviewed && t.category_id === cat.id), cat.name);
    } catch (e) {
        console.log('💥', e.message);
    } finally {
        if (rest) await rest(`transactions?description=like.*${uid}`, 'DELETE');
        await b.close();
    }
})();
