// src/views/FinHistory.jsx — «История»: все движения денег по кассам одной лентой (с даты старта кассы).
// Только просмотр: исправления делаются там, где операция заведена (аренда → «Платежи», расходы, переводы).
import { useEffect, useState } from 'react';
import { cashAccounts as accountsApi, cashMovements as movementsApi, cars as carsApi, cashTransfers as transfersApi } from '../lib/api.js';
import { fmtMoney, fmtDate } from '../lib/helpers.js';
import { monthRange, localToday, MOVEMENT_LABELS, CUR_ORDER } from '../lib/cash.js';
import { usePerms } from '../lib/perms.js';
import { toast, confirmDialog } from '../lib/ui.jsx';

const KIND_LABELS = { damage: 'Повреждение', fine: 'Штраф', other: 'Прочий приход' };

export default function FinHistory() {
  const { canPurge } = usePerms();
  const [range, setRange] = useState(monthRange(localToday().slice(0, 7)));
  const [f, setF] = useState({ type: '', account: '', car: '', currency: '', q: '' });
  const [data, setData] = useState(null);
  const [err, setErr] = useState(null);

  const load = async () => {
    setErr(null);
    try {
      const [accounts, movements, cars] = await Promise.all([accountsApi.list(), movementsApi.until(range.to), carsApi.listAll()]);
      setData({ accounts, movements, cars });
    } catch (e) { setErr(String(e.message || e)); }
  };
  useEffect(() => { load(); }, [range.to]); // eslint-disable-line react-hooks/exhaustive-deps

  if (err) return <div className="card" style={{ padding: 16, color: '#993C1D' }}>Не удалось загрузить историю: {err}</div>;
  if (!data) return <div className="muted" style={{ padding: 16 }}>Загрузка…</div>;

  const { accounts, movements, cars } = data;
  const carsById = Object.fromEntries(cars.map((c) => [c.id, c]));
  const accName = (id) => accounts.find((a) => a.id === id)?.name || '—';
  const typeOf = (m) => (m.source === 'payment' && m.kind && m.kind !== 'rental' ? KIND_LABELS[m.kind] : m.source === 'payment' ? 'Оплата аренды' : MOVEMENT_LABELS[m.source]);
  const q = f.q.trim().toLowerCase().replace(/^№\s*/, '');

  const rows = movements
    .filter((m) => m.op_date >= range.from && m.op_date <= range.to)
    .filter((m) => !f.type || (f.type === 'transfer' ? m.source.startsWith('transfer') : f.type === 'other' ? m.source === 'payment' && m.kind && m.kind !== 'rental' : f.type === 'payment' ? m.source === 'payment' && (!m.kind || m.kind === 'rental') : m.source === f.type))
    .filter((m) => !f.account || String(m.account_id) === f.account)
    .filter((m) => !f.car || String(m.car_id) === f.car)
    .filter((m) => !f.currency || m.currency === f.currency)
    .filter((m) => !q || String(m.rental_id) === q || `${m.note || ''} ${m.category || ''} ${carsById[m.car_id]?.name || ''}`.toLowerCase().includes(q))
    .sort((a, b) => (a.op_date < b.op_date ? 1 : a.op_date > b.op_date ? -1 : b.source_id - a.source_id));

  const totals = {};
  for (const m of rows) if (!m.source.startsWith('transfer')) totals[m.currency] = (totals[m.currency] || 0) + Number(m.amount);

  const removeTransfer = async (m) => {
    if (!(await confirmDialog('Убрать этот перевод в корзину? Остатки обеих касс пересчитаются.', { okText: 'Убрать' }))) return;
    try { await transfersApi.remove(m.source_id); toast('Перевод убран', 'success'); load(); }
    catch (e) { toast(String(e.message || e), 'error'); }
  };

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <div>
      <div style={{ display: 'flex', gap: 8, marginBottom: 14, flexWrap: 'wrap', alignItems: 'center' }}>
        <input type="date" value={range.from} onChange={(e) => setRange({ ...range, from: e.target.value })} style={{ fontSize: 13 }} />
        <input type="date" value={range.to} onChange={(e) => setRange({ ...range, to: e.target.value })} style={{ fontSize: 13 }} />
        <select value={f.type} onChange={set('type')} style={{ fontSize: 13 }}>
          <option value="">Все типы</option><option value="payment">Оплата аренды</option><option value="refund">Возврат клиенту</option>
          <option value="other">Прочий приход</option><option value="car_expense">Расход машины</option><option value="office_expense">Расход офиса</option><option value="transfer">Переводы</option>
        </select>
        <select value={f.account} onChange={set('account')} style={{ fontSize: 13 }}><option value="">Все кассы</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        <select value={f.car} onChange={set('car')} style={{ fontSize: 13 }}><option value="">Все машины</option>{cars.map((c) => <option key={c.id} value={c.id}>{c.name}{c.plate ? ` · ${c.plate}` : ''}</option>)}</select>
        <select value={f.currency} onChange={set('currency')} style={{ fontSize: 13 }}><option value="">Все валюты</option>{CUR_ORDER.map((c) => <option key={c}>{c}</option>)}</select>
        <input value={f.q} onChange={set('q')} placeholder="№ аренды, описание…" style={{ fontSize: 13, minWidth: 200 }} />
        <span className="muted" style={{ marginLeft: 'auto', fontSize: 12.5 }}>{rows.length} операций</span>
      </div>
      <div className="card" style={{ overflowX: 'auto' }}>
        <table className="m-cards">
          <thead><tr><th>Дата</th><th>Тип</th><th>Касса</th><th>Машина / статья</th><th>Аренда</th><th>Описание</th><th style={{ textAlign: 'right' }}>Сумма</th><th></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={8} className="muted">Операций нет. Касса ведётся с {fmtDate(accounts[0]?.opening_date)}; более ранние — во вкладке «Финансы (как было)».</td></tr>}
            {rows.map((m) => {
              const neg = Number(m.amount) < 0, tr = m.source.startsWith('transfer');
              return (
                <tr key={m.source + m.source_id}>
                  <td className="mono">{fmtDate(m.op_date)}</td>
                  <td style={{ color: m.source === 'refund' ? '#993C1D' : undefined, fontWeight: m.source === 'refund' ? 600 : 400 }}>{typeOf(m)}</td>
                  <td>{accName(m.account_id)}</td>
                  <td>{m.car_id ? `${carsById[m.car_id]?.name || '—'}` : ''}{m.category ? `${m.car_id ? ' · ' : ''}${m.category}` : ''}</td>
                  <td className="mono">{m.rental_id ? `№${m.rental_id}` : ''}</td>
                  <td className="muted" style={{ whiteSpace: 'normal', maxWidth: 320 }}>{m.note || ''}</td>
                  <td className="mono" style={{ textAlign: 'right', color: tr ? 'var(--ink-soft)' : neg ? '#993C1D' : '#3B6D11', fontWeight: 600 }}>{neg ? '' : '+'}{fmtMoney(m.amount, m.currency)}</td>
                  <td>{tr && canPurge && m.source === 'transfer_out' && <button className="btn ghost sm" onClick={() => removeTransfer(m)}>Убрать</button>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {Object.keys(totals).length > 0 && (
        <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          Итого по выборке (без переводов): {CUR_ORDER.filter((c) => totals[c]).map((c) => fmtMoney(totals[c], c)).join(' · ')}
        </div>
      )}
    </div>
  );
}
