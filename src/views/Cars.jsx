import React, { useState, useEffect, useCallback } from 'react';
import { cars as carsApi, rentals as rentalsApi } from '../lib/api.js';
import { CURRENCIES, toMinor, fromMinor, fmtMoney, fmtDate } from '../App.jsx';
import { usePerms } from '../lib/perms.js';
import { toast, confirmDialog } from '../lib/ui.jsx';
import CarCard from './CarCard.jsx';
import { InstallmentFields, emptyInstallment, instToRow, forceRow, instFromRow } from './Installments.jsx';
import { installments as instApi } from '../lib/api.js';

// «Продана» возвращена 15.12.2026 вместе с миграцией migration_cars_sold.sql (sold в cars_status_check,
// поля sold_at / sale_price / sale_currency). Деньги от продажи — инвестора: в Кассу и прибыль не идут.
const STATUS = [['free', 'Свободна'], ['maintenance', 'На ремонте'], ['sold', 'Продана'], ['hidden', 'Скрыта']];
const TRANSMISSIONS = ['Автомат', 'Робот', 'Механика', 'Вариатор'];
const BODY_TYPES = ['Хетчбек', 'Седан', 'Универсал', 'Минивен', 'SUV'];
const EMPTY = {
  brand: '', model: '', plate: '', status: 'free',
  body_type: '', color: '', year: '', transmission: '', seats: '',
  purchase_date: '', purchase_price: '', purchase_currency: 'EUR', note: '',
  sold_at: '', sale_price: '', sale_currency: 'TRY',
};

export default function Cars({ onChange }) {
  const { canWrite, canPurge, role } = usePerms();
  const isAdmin = role === 'admin';
  const [rows, setRows] = useState([]);
  const [rentals, setRentals] = useState([]);
  const [form, setForm] = useState(null);
  const [history, setHistory] = useState(null);
  const [view, setView] = useState('active'); // active | sold
  const [inst, setInst] = useState(null); // рассрочка в форме (null — без рассрочки)
  const [instList, setInstList] = useState([]); // оформленные рассрочки (для окна «Изменить»)

  const load = useCallback(async () => {
    const [c, r, i] = await Promise.all([carsApi.list(), rentalsApi.list(), instApi.list().catch(() => [])]);
    setRows(c); setRentals(r); setInstList(i || []);
  }, []);
  useEffect(() => { load(); }, [load]);

  const shown = rows.filter((c) => (view === 'sold' ? c.status === 'sold' : c.status !== 'sold'));

  const openNew = () => setForm({ ...EMPTY });
  const instOf = (carId) => instList.find((x) => x.car_id === carId) || null;
  const openEdit = (c) => {
    const ex = instOf(c.id);
    setInst(ex ? { ...instFromRow(ex), _payTouched: true } : null);
    openEditForm(c);
  };
  const openEditForm = (c) => setForm({ ...EMPTY, ...c, purchase_price: c.purchase_price ? fromMinor(c.purchase_price) : '', sale_price: c.sale_price ? fromMinor(c.sale_price) : '', sold_at: c.sold_at || '', sale_currency: c.sale_currency || 'TRY' });

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const save = async () => {
    if (!form.brand.trim() && !form.model.trim()) return toast('Укажите марку или модель');
    const isSold = form.status === 'sold';
    if (isSold) {
      if (!form.sold_at) return toast('Укажите дату продажи');
      // нельзя продать машину с активной арендой или бронью на дату продажи и позже
      const busy = rentals.find((r) => r.car_id === form.id && !r.deleted_at && (
        r.status === 'active' || (r.status === 'reserved' && (r.due_at || r.issued_at) >= form.sold_at)));
      if (busy) return toast(`Нельзя отметить «Продана»: у машины ${busy.status === 'active' ? 'активная аренда' : 'бронь'} №${busy.id} (${busy.client_name || ''}, ${busy.issued_at}). Сначала завершите или отмените её.`, 'error');
    }
    // новая машина в рассрочку: цена покупки = цена по договору
    let instRow = null;
    const existingInst = form.id ? instOf(form.id) : null;
    if (inst) {
      const r = instToRow(inst);
      if (r.error) return toast(r.error);
      if (r.warn && !(await confirmDialog(r.warn + ' Сохранить как есть?', { okText: 'Сохранить' }))) return;
      instRow = r.row || forceRow(inst);
    }
    // галочку сняли у оформленной рассрочки — спросить
    if (existingInst && !inst && !(await confirmDialog('Убрать рассрочку у этой машины? График и отметка рассрочки исчезнут; уже внесённые платежи в «Распределении» останутся.', { okText: 'Убрать', danger: true }))) return;
    const t = (v) => (typeof v === 'string' ? v.trim() || null : v);
    const payload = {
      ...form,
      brand: t(form.brand), model: t(form.model), plate: t(form.plate),
      body_type: t(form.body_type), color: t(form.color), transmission: t(form.transmission) || null,
      year: form.year ? Number(form.year) : null,
      seats: form.seats ? Number(form.seats) : null,
      mileage: form.mileage ? Number(form.mileage) : 0,
      purchase_date: t(form.purchase_date) || null,
      purchase_price: instRow ? instRow.total_amount : toMinor(form.purchase_price),
      purchase_currency: instRow ? instRow.currency : form.purchase_currency,
      note: t(form.note),
      sold_at: isSold ? form.sold_at : null,
      sale_price: isSold && form.sale_price ? toMinor(form.sale_price) : null,
      sale_currency: isSold && form.sale_price ? form.sale_currency : null,
    };
    try {
      if (form.id) {
        await carsApi.update(payload);
        try {
          if (instRow && existingInst) await instApi.update({ ...instRow, id: existingInst.id, car_id: form.id });
          else if (instRow) await instApi.create({ ...instRow, car_id: form.id });
          else if (existingInst) await instApi.remove(existingInst.id);
        } catch (e) { toast(`Машина сохранена, но рассрочка нет: ${e.message}`, 'error'); }
      } else {
        const created = await carsApi.create(payload);
        if (instRow) {
          try { await instApi.create({ ...instRow, car_id: created.id }); }
          catch (e) { toast(`Машина добавлена, но рассрочка не сохранилась: ${e.message}. Оформите её в карточке машины → «Рассрочка».`, 'error'); }
        }
      }
    } catch (e) {
      const m = String(e?.message || '').match(/PLATE_DUP\|(.*)/);
      if (m) { toast(`Госномер уже используется машиной: ${m[1]}.\nПроверьте — возможно, это та же машина.`, 'error'); return; }
      throw e;
    }
    setForm(null); setInst(null); await load(); onChange?.();
  };

  const hide = async (c) => {
    if (!(await confirmDialog(`Скрыть «${c.name}» в корзину? Машина исчезнет из списков, данные сохранятся.`, { okText: 'Скрыть' }))) return;
    try { await carsApi.hide(c.id); await load(); onChange?.(); }
    catch (e) { toast('Ошибка: ' + (e?.message || ''), 'error'); }
  };

  return (
    <>
      <div className="head">
        <h1>Машины</h1>
        {canWrite && <button className="btn" onClick={openNew}>+ Добавить машину</button>}
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
        <button className={`btn sm ${view === 'active' ? '' : 'ghost'}`} onClick={() => setView('active')}>В работе ({rows.filter((c) => c.status !== 'sold').length})</button>
        <button className={`btn sm ${view === 'sold' ? '' : 'ghost'}`} onClick={() => setView('sold')}>Проданные ({rows.filter((c) => c.status === 'sold').length})</button>
      </div>

      <div className="card">
        {shown.length === 0 ? (
          view === 'sold' ? <div className="empty"><b>Проданных машин нет</b>Отметьте машину статусом «Продана» в «Изм.».</div> :
          <div className="empty"><b>Пока нет машин</b>Добавьте первую — она появится в выборе при создании аренды.</div>
        ) : (
          <table className="m-cards">
            <thead><tr><th>Марка / модель</th><th>Госномер</th><th>Тип</th><th>Год</th><th>Коробка</th><th>Статус</th><th></th></tr></thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id}>
                  <td><b>{c.name}</b>{c.color ? <span className="muted"> · {c.color}</span> : ''}</td>
                  <td className="mono">{c.plate || '—'}</td>
                  <td className="muted">{c.body_type || '—'}</td>
                  <td className="mono muted">{c.year || '—'}</td>
                  <td className="muted">{c.transmission || '—'}</td>
                  <td><span className={`badge ${c.status}`}>{STATUS.find((s) => s[0] === c.status)?.[1] || c.status}</span>
                    {c.status === 'sold' && <div className="muted" style={{ fontSize: 11, marginTop: 2 }}>{fmtDate(c.sold_at)}{c.sale_price ? ` · ${fmtMoney(c.sale_price, c.sale_currency)}` : ''}</div>}</td>
                  <td><div className="row-actions">
                    <button className="btn ghost sm" onClick={() => setHistory(c)}>История</button>
                    {canWrite && <button className="btn ghost sm" onClick={() => openEdit(c)}>Изм.</button>}
                    {canWrite && c.status !== 'sold' && <button className="btn ghost sm" onClick={() => hide(c)}>Скрыть</button>}
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {form && (
        <div className="overlay">
          <div className="modal">
            <div className="modal-head"><h3>{form.id ? 'Изменить машину' : 'Новая машина'}</h3><button className="x" onClick={() => { setForm(null); setInst(null); }}>×</button></div>
            <div className="modal-body">
              <div className="field"><label>Марка *</label><input value={form.brand} onChange={set('brand')} placeholder="Hyundai" /></div>
              <div className="field"><label>Модель</label><input value={form.model} onChange={set('model')} placeholder="Accent" /></div>
              <div className="field"><label>Госномер</label><input value={form.plate} onChange={set('plate')} placeholder="07 ABC 123" /></div>
              <div className="field"><label>Статус</label><select value={form.status} onChange={set('status')}>{STATUS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
              <div className="field"><label>Тип кузова</label>
                <select value={form.body_type || ''} onChange={set('body_type')}>
                  <option value="">— не указано —</option>
                  {BODY_TYPES.map((t) => <option key={t}>{t}</option>)}
                  {form.body_type && !BODY_TYPES.includes(form.body_type) && <option>{form.body_type}</option>}
                </select>
              </div>
              <div className="field"><label>Цвет</label><input value={form.color} onChange={set('color')} /></div>
              <div className="field"><label>Год</label><input value={form.year} onChange={set('year')} placeholder="2020" /></div>
              <div className="field"><label>Коробка</label><select value={form.transmission} onChange={set('transmission')}><option value="">— не указано —</option>{TRANSMISSIONS.map((t) => <option key={t}>{t}</option>)}</select></div>
              <div className="field"><label>Кол-во мест</label><input value={form.seats} onChange={set('seats')} placeholder="5" /></div>
              <div className="field"></div>
              <div className="field"><label>Дата покупки</label><input type="date" value={form.purchase_date || ''} onChange={set('purchase_date')} /></div>
              {!inst && <div className="field"><label>Цена покупки</label><div className="amount-row"><input value={form.purchase_price} onChange={set('purchase_price')} placeholder="0.00" /><select value={form.purchase_currency} onChange={set('purchase_currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div></div>}
              {isAdmin && (
                <div className="field full inst-check">
                  <label>
                    <input type="checkbox" checked={!!inst} onChange={(e) => setInst(e.target.checked ? (form.id && instOf(form.id) ? { ...instFromRow(instOf(form.id)), _payTouched: true } : { ...emptyInstallment(form.purchase_currency || 'TRY'), down_date: form.purchase_date || '', paid_before: '0' }) : null)} />
                    <span>Куплена в рассрочку</span>
                  </label>
                </div>
              )}
              {isAdmin && inst && <>
                <InstallmentFields f={inst} setF={setInst} showPaidBefore={!!form.id} />
                <div className="field full hint" style={{ fontSize: 12, color: 'var(--muted)' }}>Цена покупки = цена по договору. Платежи вносятся в «Финансы → Распределение» и уменьшают долю Инвестора.</div>
              </>}
              {form.status === 'sold' && (<>
                <div className="field"><label>Дата продажи *</label><input type="date" value={form.sold_at || ''} onChange={set('sold_at')} /></div>
                <div className="field"><label>Цена продажи</label><div className="amount-row"><input value={form.sale_price} onChange={set('sale_price')} placeholder="0.00" /><select value={form.sale_currency} onChange={set('sale_currency')}>{CURRENCIES.map((c) => <option key={c}>{c}</option>)}</select></div></div>
                <div className="field full hint" style={{ fontSize: 12, color: 'var(--muted)' }}>Деньги от продажи — инвестора: в Кассу и прибыль не попадают. История аренд и расходов машины сохраняется.</div>
              </>)}
              <div className="field full"><label>Заметка</label><textarea value={form.note} onChange={set('note')} /></div>
            </div>
            <div className="modal-foot"><button className="btn ghost" onClick={() => { setForm(null); setInst(null); }}>Отмена</button><button className="btn" onClick={save}>Сохранить</button></div>
          </div>
        </div>
      )}

      {history && <CarCard car={history} rentals={rentals} onClose={() => setHistory(null)} onChange={() => { load(); onChange?.(); }} />}
    </>
  );
}
