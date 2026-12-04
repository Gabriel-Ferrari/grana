-- Avisos para evitar o que a conciliação com os bancos achou (04/12/2026):
--  * saldo previsto da conta fica negativo nos próximos 7 dias
--  * fatura do grana diferente do total que o banco cobra (gravado pela sincronização Pluggy)

-- Total da fatura segundo o banco (Open Finance): compras − estornos dos lançamentos do mesmo billId
create table invoice_checks (
  card_id uuid not null references cards on delete cascade,
  invoice_date date not null,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  bank_total bigint not null,                  -- positivo = valor a pagar, como invoices.total
  checked_at timestamptz not null default now(),
  primary key (card_id, invoice_date)
);
alter table invoice_checks enable row level security;
create policy owner on invoice_checks for all using (user_id = auth.uid()) with check (user_id = auth.uid());

create or replace function push_reminders(d date default (now() at time zone 'America/Sao_Paulo')::date)
returns table (user_id uuid, tag text, title text, body text, url text)
language sql stable security definer set search_path = public as $$
  -- contas (não cartão) que vencem hoje, pagar e receber separados
  select h.user_id,
         case when h.saida then 'pagar' else 'receber' end,
         case when h.saida then case when h.n = 1 then 'Conta a pagar hoje' else h.n || ' contas a pagar hoje' end
              else case when h.n = 1 then 'Valor a receber hoje' else h.n || ' valores a receber hoje' end end,
         fmt_brl(abs(h.total)) || ' · ' || left(h.descs, 140),
         '/lancamentos?de=' || d || '&ate=' || d
  from (select t.user_id, t.amount < 0 as saida, count(*) as n, sum(t.amount) as total,
               string_agg(trim(t.description), ', ' order by abs(t.amount) desc) as descs
        from transactions t
        where not t.paid and t.account_id is not null and t.transfer_id is null and t.date = d
        group by 1, 2) h
  union all
  -- fatura que vence hoje e ainda tem valor a pagar (já com crédito/débito das anteriores)
  select c.user_id, 'fatura-' || c.id, 'Fatura ' || c.name || ' vence hoje', fmt_brl(i.due) || ' a pagar',
         '/cartoes?c=' || c.id
  from invoices i join cards c on c.id = i.card_id
  where i.invoice_date = d and i.due > 0 and not c.archived
  union all
  -- fatura fecha amanhã (compras depois de amanhã já vão para a próxima)
  select c.user_id, 'fecha-' || c.id, 'Fatura ' || c.name || ' fecha amanhã', 'Até agora ' || fmt_brl(i.total),
         '/cartoes?c=' || c.id
  from cards c
  join invoices i on i.card_id = c.id and i.invoice_date = invoice_due(d + 1, c.closing_day, c.due_day)
  where not c.archived and i.total > 0
    and invoice_due(d + 2, c.closing_day, c.due_day) <> invoice_due(d + 1, c.closing_day, c.due_day)
  union all
  -- limite do mês: avisa no dia em que passou de 90% e no dia em que estourou (gasto até ontem x até anteontem)
  select b.user_id, 'limite-' || b.category_id,
         case when b.s1 >= b.amount then 'Limite de ' || b.name || ' estourado' else b.name || ' chegou a 90% do limite' end,
         fmt_brl(b.s1) || ' de ' || fmt_brl(b.amount) || ' no mês', '/limites'
  from (select b.user_id, b.category_id, b.amount, c.name,
               -coalesce(sum(r.amount) filter (where r.date <= d - 1), 0) as s1,
               -coalesce(sum(r.amount) filter (where r.date <= d - 2), 0) as s0
        from budgets b
        join categories c on c.id = b.category_id
        left join report_rows r on r.root_category_id = b.category_id and r.amount < 0
             and r.date >= date_trunc('month', d - 1)::date
        group by 1, 2, 3, 4) b
  where (b.s1 >= b.amount and b.s0 < b.amount) or (b.s1 >= b.amount * 0.9 and b.s0 < b.amount * 0.9)
  union all
  -- atrasados: resumo só às segundas, para não virar spam
  select t.user_id, 'atrasados',
         count(*) || case when count(*) = 1 then ' lançamento atrasado' else ' lançamentos atrasados' end,
         fmt_brl(abs(sum(t.amount))) || ' em aberto. Toque para ver e marcar como pago.', '/'
  from transactions t
  where extract(isodow from d) = 1 and not t.paid and t.account_id is not null and t.transfer_id is null and t.date < d
  group by t.user_id
  union all
  -- saldo previsto fica negativo nos próximos 7 dias (o que está a pagar/receber até lá, na ordem das datas)
  select a.user_id, 'negativo-' || a.id,
         'Saldo ' || trim(a.name) || ' fica negativo em ' || to_char(n.date, 'DD/MM'),
         'Previsto ' || fmt_brl(n.bal) || '. Cubra antes para não usar o cheque especial.',
         '/lancamentos?de=' || d || '&ate=' || n.date
  from accounts a
  join account_balances b on b.id = a.id
  cross join lateral (
    select x.date, x.bal
    from (select t.date, b.balance + sum(t.amount) over (order by t.date, t.id) as bal
          from transactions t
          where t.account_id = a.id and not t.paid and t.date between d and d + 7) x
    where x.bal < 0
    order by x.date
    limit 1) n
  where not a.archived
  union all
  -- fatura diferente do que o banco cobra, até vencer (compra que não chegou, ajuste, fatura errada)
  select c.user_id, 'confere-' || c.id, 'Fatura ' || trim(c.name) || ' diferente do banco',
         'Vence ' || to_char(k.invoice_date, 'DD/MM') || ': grana ' || fmt_brl(coalesce(i.total, 0)) || ', banco ' || fmt_brl(k.bank_total),
         '/cartoes?c=' || c.id
  from invoice_checks k
  join cards c on c.id = k.card_id
  left join invoices i on i.card_id = k.card_id and i.invoice_date = k.invoice_date
  where k.invoice_date >= d and not c.archived and abs(coalesce(i.total, 0) - k.bank_total) >= 100
$$;
