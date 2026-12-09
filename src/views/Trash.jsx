import React, { useState, useEffect, useCallback } from 'react';
import { cars as carsApi, clients as clientsApi, rentals as rentalsApi, carExpenses, officeExpenses, payments as paymentsApi } from '../lib/api.js';
import { fmtMoney, fmtDate } from '../App.jsx';
import { usePerms } from '../lib/perms.js';
import { toast, confirmDialog } from '../lib/ui.jsx';

// Превращаем сырые ошибки БД в понятный текст
function humanError(e, tab) {
  const m = String(e?.message || '');
  if (m.startsWith('PAYMENTS_EXIST|')) {
    const n = m.split('|')[1];
    return `Нельзя удалить навсегда: у аренды есть платежи (${n}, включая скрытые в корзину). Удаление стёрло бы историю денег. Аренда остаётся в корзине.`;
  }
  if (m.includes('foreign key') || m.includes('_fkey') || m.includes('violates')) {
    if (tab === 'clients') return 'Нельзя удалить навсегда: по клиенту есть аренды в истории. Сначала удалите его аренды — или оставьте клиента скрытым в корзине.';
    if (tab === 'cars') return 'Нельзя удалить навсегда: по машине есть аренды или расходы в истории. Сначала удалите их — или оставьте машину скрытой.';
    return 'Нельзя удалить навсегда: на эту запись ссылаются другие данные. Сначала удалите связанные записи.';
  }
  return 'Ошибка: ' + (m || 'не удалось выполнить');
}

const TABS = [
  ['clients', 'Клиенты'],
  ['rentals', 'Аренды'],
  ['payments', 'Платежи'],
  ['carExp', 'Расходы машин'],
  ['offExp', 'Расходы офиса'],
  ['cars', 'Машины'],
];

export default function Trash({ onChange }) {
  const { canPurge } = usePerms();
  const [tab, setTab] = useState('clients');
  const [data, setData] = useState({ clients: [], rentals: [], payments: [], carExp: [], offExp: [], cars: [] });
  const [busy, setBusy] = useState(false);
  // Число платежей (включая скрытые) у каждой аренды в корзине — чтобы не дать удалить её навсегда.
  // null = ещё не загружено или не удалось: тогда кнопка тоже заблокирована (безопасный отказ).
  const [rentalPayCounts, setRentalPayCounts] = useState(null);

  // Каждая вкладка грузится независимо: если один список упал, остальные всё равно показываются,
  // а ошибка видна в плашке (раньше одна ошибка молча опустошала всю корзину).
  const load = useCallback(async () => {
    const keys = ['clients', 'rentals', 'payments', 'carExp', 'offExp', 'cars'];
    const labels = { clients: 'Клиенты', rentals: 'Аренды', payments: 'Платежи', carExp: 'Расходы машин', offExp: 'Расходы офиса', cars: 'Машины' };
    const results = await Promise.allSettled([
      clientsApi.trash(), rentalsApi.trash(), paymentsApi.trash(), carExpenses.trash(), officeExpenses.trash(), carsApi.trash(),
    ]);
    const next = {};
    results.forEach((res, i) => {
      if (res.status === 'fulfilled') next[keys[i]] = res.value || [];
      else {
        next[keys[i]] = [];
        toast(`Корзина, вкладка «${labels[keys[i]]}» не загрузилась: ${res.reason?.message || res.reason}`, 'error');
      }
    });
    setData(next);
    try {
      setRentalPayCounts(await paymentsApi.countByRentals((next.rentals || []).map((r) => r.id)));
    } catch (e) {
      setRentalPayCounts(null);
      toast('Не удалось проверить платежи аренд — удаление аренд навсегда заблокировано: ' + (e.message || e), 'error');
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const api = { clients: clientsApi, rentals: rentalsApi, payments: paymentsApi, carExp: carExpenses, offExp: officeExpenses, cars: carsApi };

  const restore = async (id) => {
    setBusy(true);
    try { await api[tab].restore(id); await load(); onChange?.(); }
    catch (e) { toast(humanError(e, tab), 'error'); }
    finally { setBusy(false); }
  };
  const purge = async (id) => {
    if (!(await confirmDialog('Удалить НАВСЕГДА? Это действие необратимо — запись не восстановить.', { danger: true, okText: 'Удалить навсегда' }))) return;
    setBusy(true);
    try { await api[tab].purge(id); await load(); onChange?.(); }
    catch (e) { toast(humanError(e, tab), 'error'); }
    finally { setBusy(false); }
  };

  const rows = data[tab] || [];

  const renderRow = (r) => {
    if (tab === 'clients') return <><b>{r.name || '—'}</b> <span className="muted">{r.phone || ''}</span></>;
    if (tab === 'rentals') return <><b>{r.car_name || r.cars?.name || '—'}</b> — {r.client_name || r.clients?.name || '—'} <span className="muted mono">{fmtDate(r.issued_at)}</span></>;
    if (tab === 'payments') return <><b>{fmtMoney(r.amount, r.currency)}</b> <span className="muted mono">{fmtDate(r.paid_at)}</span> <span className="muted">{[r.rentals?.car_name, r.rentals?.client_name].filter(Boolean).join(' — ')}{r.note ? ` · ${r.note}` : ''}</span></>;
    if (tab === 'carExp') return <><b>{r.description || '—'}</b> <span className="muted">{r.car_name || ''} · {fmtMoney(r.amount, r.currency)}</span></>;
    if (tab === 'offExp') return <><b>{r.description || '—'}</b> <span className="muted">{r.category || ''} · {fmtMoney(r.amount, r.currency)}</span></>;
    if (tab === 'cars') return <><b>{r.name || '—'}</b> <span className="muted">{r.plate || ''}</span></>;
    return null;
  };

  return (
    <>
      <div className="head">
        <h1>Корзина</h1>
        <span style={{ fontSize: 13, color: 'var(--ink-soft)' }}>
          Скрытые записи. Восстановить может сотрудник; удалить навсегда — только администратор.
        </span>
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
        {TABS.map(([key, label]) => (
          <button key={key} className={tab === key ? 'btn sm' : 'btn ghost sm'} onClick={() => setTab(key)}>
            {label} {data[key]?.length ? `(${data[key].length})` : ''}
          </button>
        ))}
      </div>

      <div className="card">
        {rows.length === 0 ? (
          <div className="empty"><b>Пусто</b>Здесь нет скрытых записей.</div>
        ) : (
          <table className="m-cards">
            <thead><tr><th>Запись</th><th style={{ width: 220 }}></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{renderRow(r)}</td>
                  <td><div className="row-actions">
                    <button className="btn ghost sm" disabled={busy} onClick={() => restore(r.id)}>↩ Восстановить</button>
                    {canPurge && (() => {
                      if (tab !== 'rentals') return <button className="btn danger sm" disabled={busy} onClick={() => purge(r.id)}>Удалить навсегда</button>;
                      const n = rentalPayCounts ? (rentalPayCounts[r.id] || 0) : null;
                      if (n === 0) return <button className="btn danger sm" disabled={busy} onClick={() => purge(r.id)}>Удалить навсегда</button>;
                      return <button className="btn danger sm" disabled title={n === null ? 'Проверка платежей не выполнена' : 'У аренды есть платежи — удалить навсегда нельзя, чтобы не потерять историю денег'}>
                        {n === null ? 'Проверка…' : `Есть платежи: ${n}`}
                      </button>;
                    })()}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
