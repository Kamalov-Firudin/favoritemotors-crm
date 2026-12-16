// src/views/Distribution.jsx — «Распределение» прибыли по долям (16.12.2026, макет partners_mockup_v1).
// Прибыль к разделу = общая прибыль месяца из «Отчётов», переведённая в $ по курсу месяца.
// Выплаты — только в $ (лиры в конце месяца меняют на доллары через «⇄ Перевод / обмен» в Кассе).
// Платежи по рассрочке — в валюте договора, из доли Инвестора вычитаются в $ по курсу месяца. Вносит только админ.
// В Кассе выплаты уходят из кассы отдельной строкой «Выплаты партнёрам» и прибыль бизнеса не уменьшают.
// Телефон: карточки партнёров друг под другом, список выплат — карточками (table.m-cards), окно — на весь экран.
import { useEffect, useMemo, useState } from 'react';
import { rentals as rentalsApi, cars as carsApi, carExpenses as carExpApi, officeExpenses as offExpApi,
  partners as partnersApi, installments as instApi, partnerPayouts, cashAccounts, fxRates,
  cashMovements, payments as paymentsApi } from '../lib/api.js';
import { convert } from '../lib/fx.js';
import FxModal from './FxModal.jsx';
import { summary } from '../lib/reports.js';
import { distribution, installmentSchedule, DISTRIBUTION_START, shiftYm, ymRange, cashCheck, sumUsd } from '../lib/partners.js';
import { fmtMoney, fmtDate, toMinor } from '../lib/helpers.js';
import { localToday } from '../lib/cash.js';
import { usePerms } from '../lib/perms.js';
import { toast, confirmDialog } from '../lib/ui.jsx';

const ORDER = ['TRY', 'USD', 'EUR'];
const MONTHS_FULL = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const mName = (ym) => `${MONTHS_FULL[Number(ym.slice(5)) - 1]} ${ym.slice(0, 4)}`;
const multi = (o, color) => {
  const ks = ORDER.filter((c) => o && o[c]);
  if (!ks.length) return <span className="muted">—</span>;
  return ks.map((c, i) => <span key={c} style={{ color: color ?? (o[c] < 0 ? 'var(--warn)' : undefined), whiteSpace: 'nowrap' }}>{i ? ' · ' : ''}{fmtMoney(o[c], c)}</span>);
};

function PayoutModal({ kind, partner, partnersList, month, insts, cars, accounts, payouts, onClose, onSaved }) {
  const today = localToday();
  const isInst = kind === 'installment';
  const firstInst = insts[0];
  const instDefault = (i) => { const s = i ? installmentSchedule(i, payouts, today) : null; return s?.next ? String(s.next.amount / 100) : ''; };
  const [f, setF] = useState({
    partner_id: partner?.id || partnersList[0]?.id, installment_id: firstInst?.id || '', pay_date: today,
    amount: isInst ? instDefault(firstInst) : '', currency: isInst ? (firstInst?.currency || 'TRY') : 'USD', account_id: '', from_share: true, note: '',
  });
  const [saving, setSaving] = useState(false);
  const set = (k) => (e) => {
    const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (k === 'installment_id') { const i = insts.find((x) => String(x.id) === String(v)); return setF({ ...f, installment_id: v, currency: i?.currency || f.currency, amount: instDefault(i), account_id: '' }); }
    if (k === 'currency') return setF({ ...f, currency: v, account_id: '' });
    setF({ ...f, [k]: v });
  };
  const accs = accounts.filter((a) => a.currency === f.currency && a.is_active !== false);
  const save = async () => {
    const amount = toMinor(f.amount);
    if (!(amount > 0)) return toast('Укажите сумму больше нуля');
    if (isInst && !f.installment_id) return toast('Выберите машину с рассрочкой');
    if (!f.pay_date) return toast('Укажите дату');
    setSaving(true);
    try {
      const pid = isInst ? (partnersList.find((p) => p.role === 'investor')?.id || f.partner_id) : Number(f.partner_id);
      await partnerPayouts.create({ pay_date: f.pay_date, month, partner_id: pid, kind, installment_id: isInst ? Number(f.installment_id) : null,
        amount, currency: f.currency, account_id: f.account_id ? Number(f.account_id) : null, from_share: isInst ? !!f.from_share : true, note: f.note });
      toast(isInst ? 'Платёж по рассрочке сохранён' : 'Выплата сохранена'); onSaved();
    } catch (e) { toast(String(e.message || e)); } finally { setSaving(false); }
  };
  const carName = (i) => cars.find((c) => c.id === i.car_id)?.name || `машина #${i.car_id}`;
  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 560 }}>
        <div className="modal-head"><h3>{isInst ? 'Платёж по рассрочке' : 'Выплата'} · за {mName(month)}</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="modal-body">
          {isInst ? (
            <div className="field full"><label>Машина *</label>
              <select value={f.installment_id} onChange={set('installment_id')}>
                {insts.map((i) => { const s = installmentSchedule(i, payouts, today); return <option key={i.id} value={i.id}>{carName(i)} — {s.done ? 'выплачена' : s.flexible ? `осталось ${fmtMoney(s.left, i.currency)}` : `платёж ${s.paidCount + 1} из ${i.payments_count}`}</option>; })}
              </select></div>
          ) : (
            <div className="field full"><label>Кому *</label>
              <select value={f.partner_id} onChange={set('partner_id')}>{partnersList.map((p) => <option key={p.id} value={p.id}>{p.title} · {Number(p.share_pct)}%</option>)}</select></div>
          )}
          <div className="field"><label>Дата *</label><input type="date" value={f.pay_date} onChange={set('pay_date')} /></div>
          <div className="field"><label>Сумма *</label>
            <div className="amount-row"><input inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="0" />
              <select value={f.currency} disabled>{ORDER.map((c) => <option key={c}>{c}</option>)}</select></div></div>
          <div className="field"><label>Из кассы</label>
            <select value={f.account_id} onChange={set('account_id')}>
              <option value="">Наличные (по умолчанию)</option>
              {accs.filter((a) => !a.is_default).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select></div>
          {isInst && (
            <div className="field"><label>За счёт</label>
              <select value={f.from_share ? '1' : '0'} onChange={(e) => setF({ ...f, from_share: e.target.value === '1' })}>
                <option value="1">доли Инвестора (уменьшит его выплату)</option>
                <option value="0">общих денег бизнеса</option>
              </select></div>
          )}
          <div className="field full"><label>Заметка</label><input value={f.note} onChange={set('note')} /></div>
          {isInst && <div className="field full muted" style={{ fontSize: 12 }}>Сумма подставлена из графика рассрочки — её можно поменять. Из доли Инвестора вычитается в $ по курсу {mName(month)}.</div>}
          {!isInst && <div className="field full muted" style={{ fontSize: 12 }}>Выплаты — только в долларах. Если $ не хватает, сначала обменяйте лиры: Касса → «⇄ Перевод / обмен».</div>}
        </div>
        <div className="modal-foot"><button className="btn ghost" onClick={onClose}>Отмена</button><button className="btn" disabled={saving} onClick={save}>{saving ? 'Сохраняю…' : 'Сохранить'}</button></div>
      </div>
    </div>
  );
}

// «Сверка с кассой»: почему прибыль ≠ деньги в кассе и хватает ли денег на выплату (16.12.2026).
function CashCheck({ data, today, ym, remaining }) {
  const c = cashCheck(data, today);
  const cashU = sumUsd(c.cash, data.rates, ym), advU = sumUsd(c.adv, data.rates, ym), freeU = sumUsd(c.free, data.rates, ym), debtU = sumUsd(c.debts, data.rates, ym);
  const noRate = [...new Set([...cashU.missing, ...advU.missing, ...freeU.missing, ...debtU.missing])];
  const usd = (v) => fmtMoney(v, 'USD');
  const approx = (u) => (u.missing.length ? null : <span className="muted"> ≈ {usd(u.usd)}</span>);
  const enough = freeU.usd - remaining;
  const hasAdv = Object.values(c.adv).some(Boolean);
  return (
    <section className="card dist-card dist-check">
      <h3>Сверка с кассой · на {fmtDate(today)}</h3>
      <div className="dist-line"><span>В кассе сейчас</span><span className="mono">{multi(c.cash)}{approx(cashU)}</span></div>
      <div className="dist-line"><span>− Получено заранее <span className="muted">(оплачено клиентами за дни после {fmtDate(today)} — ещё не заработано)</span></span>
        <span className="mono">{hasAdv ? <>{multi(c.adv, 'var(--warn)')}{approx(advU)}</> : <span className="muted">—</span>}</span></div>
      <div className="dist-line total"><span>= Свободные деньги</span><span className="mono">{multi(c.free)}{approx(freeU)}</span></div>
      <div className="dist-line"><span>Осталось выплатить партнёрам</span><span className="mono">{usd(remaining)}</span></div>
      {noRate.length > 0
        ? <div className="dist-warn">Нет курса за {mName(ym)} — не могу сравнить лиры/евро с долларами. Сверка по валютам выше.</div>
        : <div className={`dist-verdict ${enough >= 0 ? 'ok' : 'bad'}`}>{enough >= 0
          ? <>✓ Денег хватает. После всех выплат в кассе останется ≈ {usd(enough)}.</>
          : <>✗ Не хватает ≈ {usd(-enough)}. Подождите оплат от клиентов{Object.keys(c.debts).length ? ' (долги ниже)' : ''} или выплатите часть — остаток перейдёт на следующий месяц.</>}</div>}
      {c.debtCount > 0 && (
        <div className="dist-line"><span>Долги клиентов <span className="muted">(заработано, ещё не оплачено · {c.debtCount} {c.debtCount === 1 ? 'аренда' : c.debtCount < 5 ? 'аренды' : 'аренд'}) — придут в кассу позже</span></span>
          <span className="mono">{multi(c.debts)}{approx(debtU)}</span></div>
      )}
      <div className="dist-hint">Почему прибыль ≠ касса: в кассе лежат все деньги — остаток прошлых месяцев, оплаты вперёд, обмены валюты; прибыль — только то, что заработано по дням аренды за месяц минус расходы. Выплачивайте из «свободных денег»: деньги «получено заранее» принадлежат будущим дням аренды. В $ — по курсу {mName(ym)}.</div>
    </section>
  );
}

export default function Distribution() {
  const { role } = usePerms();
  const isAdmin = role === 'admin';
  const today = localToday();
  const curYm = today.slice(0, 7) < DISTRIBUTION_START ? DISTRIBUTION_START : today.slice(0, 7);
  const [ym, setYm] = useState(curYm);
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [modal, setModal] = useState(null); // { kind, partner }
  const [fxOpen, setFxOpen] = useState(false);

  const load = async () => {
    try {
      const [rentals, cars, carExpenses, officeExpenses, partnersList, insts, payouts, accounts, rates, movements, payments] = await Promise.all([
        rentalsApi.list(), carsApi.listAll(), carExpApi.listAll(), offExpApi.list(), partnersApi.list(), instApi.list(), partnerPayouts.list(), cashAccounts.list(), fxRates.list(),
        cashMovements.until(localToday()).catch(() => null), paymentsApi.listAll().catch(() => null)]);
      setData({ rentals, cars, carExpenses, officeExpenses, partnersList, insts, payouts, accounts, rates, movements, payments });
    } catch (e) { setErr(String(e.message || e)); }
  };
  useEffect(() => { load(); }, []);

  const profitFor = useMemo(() => {
    const cache = {};
    return (m) => {
      if (!data) return {};
      if (!cache[m]) { const { from, to } = ymRange(m); cache[m] = summary(data, from, to, today).total; }
      return cache[m];
    };
  }, [data, today]);

  if (err) return <div className="card" style={{ padding: 16, color: 'var(--warn)' }}>Не удалось загрузить: {err}</div>;
  if (!data) return <div className="card muted" style={{ padding: 16 }}>Загрузка…</div>;
  if (!data.partnersList.length) return (
    <div className="card" style={{ padding: 16 }}>
      <b>Распределение ещё не подключено.</b>
      <div className="muted" style={{ marginTop: 6 }}>Нужно один раз выполнить в Supabase файл <span className="mono">migration_partners.sql</span> из папки проекта.</div>
    </div>
  );

  const dist = distribution(ym, data.partnersList, data.payouts, profitFor, data.rates);
  const profit = profitFor(ym);
  const usd = (v) => fmtMoney(v, 'USD');
  const rateDec = (data.rates || []).find((x) => String(x.month).slice(0, 7) === ym);
  const profitUsd = ORDER.reduce((a, c) => { if (!profit[c]) return a; const v = convert(data.rates, ym, profit[c], c, 'USD'); return v == null ? a : a + v; }, 0);
  const missing = [...new Set(dist.flatMap((d) => d.missing))].sort();
  const fxMonths = (() => { const out = []; for (let m = curYm; m >= DISTRIBUTION_START; m = shiftYm(m, -1)) out.push(m); return out; })();
  const running = ym === today.slice(0, 7);
  const months = []; for (let m = DISTRIBUTION_START; m <= curYm; m = shiftYm(m, 1)) months.push(m);
  const carOf = (instId) => { const i = data.insts.find((x) => x.id === instId); return data.cars.find((c) => c.id === i?.car_id)?.name || 'машина'; };
  const accName = (id, cur) => data.accounts.find((a) => a.id === id)?.name || data.accounts.find((a) => a.is_default && a.currency === cur)?.name || 'по умолчанию';
  const monthPayouts = data.payouts.filter((x) => String(x.month).slice(0, 7) === ym).sort((a, b) => (a.pay_date < b.pay_date ? -1 : 1));
  const removePayout = async (x) => {
    if (!(await confirmDialog(`Удалить ${x.kind === 'installment' ? 'платёж по рассрочке' : 'выплату'} ${fmtMoney(x.amount, x.currency)} от ${fmtDate(x.pay_date)}? Деньги вернутся в Кассу, остаток пересчитается.`, { danger: true, okText: 'Удалить' }))) return;
    try { await partnerPayouts.remove(x.id); toast('Удалено'); load(); } catch (e) { toast(String(e.message || e)); }
  };
  const shareBar = data.partnersList.map((p, i) => ({ p, color: i === 0 ? '#8a5316' : '#2f5d8a' }));

  return (
    <div className="dist">
      <div className="rep-bar">
        <button className="btn ghost sm" disabled={ym <= DISTRIBUTION_START} onClick={() => setYm(shiftYm(ym, -1))}>‹</button>
        {months.slice(-4).map((m) => <button key={m} className={`btn sm ${m === ym ? '' : 'ghost'}`} onClick={() => setYm(m)}>{mName(m)}</button>)}
        <button className="btn ghost sm" disabled={ym >= curYm} onClick={() => setYm(shiftYm(ym, 1))}>›</button>
      </div>

      <section className="card dist-card">
        <h3>Прибыль к разделу · {mName(ym)}{running && <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}> · месяц ещё идёт, по {fmtDate(today)}</span>}</h3>
        <div className="dist-big">≈ {usd(profitUsd)}{missing.includes(ym) && <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}> + лиры/евро без курса</span>}</div>
        <div className="muted" style={{ fontSize: 13 }}>{multi(profit)}{rateDec ? <> · курс {mName(ym)}: 1 $ = {String(Number(rateDec.usd_try)).replace('.', ',')} ₺{rateDec.eur_try ? <>, 1 € = {String(Number(rateDec.eur_try)).replace('.', ',')} ₺</> : null}</> : null}</div>
        {missing.length > 0 && (
          <div className="dist-warn">Нет курса за {missing.map(mName).join(', ')} — лиры и евро не переведены в $, раздел неполный.{isAdmin && <> <a href="#" onClick={(e) => { e.preventDefault(); setFxOpen(true); }}>Ввести курс ▸</a></>}<div className="muted" style={{ fontSize: 12 }}>Совет: введите курс, по которому вы меняли лиры на доллары в конце месяца.</div></div>
        )}
        <div className="muted" style={{ fontSize: 12.5 }}>Общая прибыль из «Отчётов»: заработано по дням аренды − расходы машин − расходы офиса, в $ по курсу месяца. Продажа машин и залоги не входят.</div>
        <div className="dist-shares">{shareBar.map(({ p, color }) => <b key={p.id} style={{ width: `${Number(p.share_pct)}%`, background: color }} />)}</div>
        <div className="muted" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}>{shareBar.map(({ p }) => <span key={p.id}>{p.title} {Number(p.share_pct)}%</span>)}</div>
      </section>

      <div className="dist-grid">
        {dist.map(({ partner: p, share, carry, deductions, remaining }) => (
          <section key={p.id} className="card dist-who">
            <div className="dist-name">{p.title} <span className="dist-pct">{Number(p.share_pct)}%</span></div>
            <div className="dist-line"><span>Доля за {MONTHS_FULL[Number(ym.slice(5)) - 1]}</span><span className="mono">{usd(share)}</span></div>
            {carry !== 0 && <div className="dist-line"><span className="muted">Осталось с прошлых месяцев</span><span className="mono">{usd(carry)}</span></div>}
            {deductions.map((x) => (
              <div key={x.id} className="dist-line">
                <span>− {x.kind === 'installment' ? <>Рассрочка {carOf(x.installment_id)} <span className="dist-tag inst">рассрочка</span></> : <>Выплачено {fmtDate(x.pay_date)}</>}
                  {x.from_share === false && <span className="dist-tag grey">из общих</span>}</span>
                <span className="mono" style={{ color: x.from_share === false ? 'var(--ink-soft)' : 'var(--warn)', textAlign: 'right' }}>{fmtMoney(x.amount, x.currency)}{x.currency !== 'USD' && <div className="muted" style={{ fontSize: 11.5 }}>{x.usd ? `≈ ${usd(x.usd)}` : 'нет курса'}</div>}</span>
              </div>
            ))}
            <div className="dist-line total"><span>{remaining < 0 ? 'Итого (минус — выплачено больше доли)' : 'Осталось выплатить'}</span><span className="mono" style={{ color: remaining < 0 ? 'var(--warn)' : undefined }}>{usd(remaining)}</span></div>
            {isAdmin && (
              <div className="dist-actions">
                <button className="btn sm" onClick={() => setModal({ kind: 'payout', partner: p })}>+ Выплата</button>
                {p.role === 'investor' && data.insts.length > 0 && <button className="btn ghost sm" onClick={() => setModal({ kind: 'installment', partner: p })}>+ Платёж по рассрочке</button>}
              </div>
            )}
            {isAdmin && p.role === 'investor' && data.insts.length === 0 && (
              <div className="dist-hint">Рассрочек пока нет. Оформите её у машины: Машины → машина → вкладка «Рассрочка» → «Оформить рассрочку». После этого здесь появится кнопка «+ Платёж по рассрочке».</div>
            )}
          </section>
        ))}
      </div>

      {ym === curYm && data.movements && data.payments && <CashCheck data={data} today={today} ym={ym} remaining={dist.reduce((a, d) => a + Math.max(0, d.remaining), 0)} />}

      <section className="card dist-card">
        <h3>Выплаты за {MONTHS_FULL[Number(ym.slice(5)) - 1]}</h3>
        {monthPayouts.length === 0 ? <div className="muted">Выплат пока нет.</div> : (
          <table className="m-cards">
            <thead><tr><th>Дата</th><th>Кому / что</th><th>Из кассы</th><th className="num">Сумма</th>{isAdmin && <th></th>}</tr></thead>
            <tbody>{monthPayouts.map((x) => {
              const p = data.partnersList.find((q) => q.id === x.partner_id);
              const inst = data.insts.find((i) => i.id === x.installment_id);
              const s = inst ? installmentSchedule(inst, data.payouts, today) : null;
              return (
                <tr key={x.id}>
                  <td><b>{fmtDate(x.pay_date)}</b></td>
                  <td>{p?.title}{' '}{x.kind === 'installment'
                    ? <span className="dist-tag inst">рассрочка {carOf(x.installment_id)}{s && !s.flexible ? ` · ${s.paidCount} из ${inst.payments_count}` : ''}</span>
                    : <span className="dist-tag">выплата</span>}{x.from_share === false && <span className="dist-tag grey">из общих</span>}{x.note ? <div className="muted" style={{ fontSize: 12 }}>{x.note}</div> : null}</td>
                  <td>{accName(x.account_id, x.currency)}</td>
                  <td className="num mono">{fmtMoney(x.amount, x.currency)}</td>
                  {isAdmin && <td><button className="btn ghost sm" onClick={() => removePayout(x)}>Удалить</button></td>}
                </tr>
              );
            })}</tbody>
          </table>
        )}
        <div className="dist-hint">В Кассе выплаты уходят из кассы отдельной строкой «Выплаты партнёрам» — прибыль бизнеса они не уменьшают. Невыплаченный остаток переходит на следующий месяц.</div>
      </section>

      {modal && <PayoutModal kind={modal.kind} partner={modal.partner} partnersList={data.partnersList} month={ym} insts={data.insts} cars={data.cars}
        accounts={data.accounts} payouts={data.payouts} onClose={() => setModal(null)} onSaved={() => { setModal(null); load(); }} />}
      {fxOpen && <FxModal months={fxMonths} rates={data.rates} onClose={() => setFxOpen(false)} onSaved={load} />}
    </div>
  );
}
