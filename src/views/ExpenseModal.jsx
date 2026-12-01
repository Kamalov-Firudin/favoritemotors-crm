// src/views/ExpenseModal.jsx — быстрый ввод расхода из «Кассы» (01.12.2026).
// Те же поля, проверки и запись, что в «Финансы (как было)»: kind='car' → car_expenses, kind='office' → office_expenses.
// Пустая «Касса» = наличные по умолчанию в валюте расхода.
import { useState } from 'react';
import { carExpenses, officeExpenses, METHOD_BY_KIND } from '../lib/api.js';
import { CURRENCIES, CAR_EXPENSE_CATS, OFFICE_EXPENSE_CATS, toMinor } from '../lib/helpers.js';
import { toast } from '../lib/ui.jsx';

export const newExpenseForm = (kind, date) => (kind === 'car'
  ? { date, category: 'ТО', description: '', amount: '', currency: 'TRY', note: '', car_id: '', account_id: '' }
  : { date, category: 'Аренда', description: '', amount: '', currency: 'TRY', note: '', account_id: '' });

export default function ExpenseModal({ kind, cars, accounts, form, setForm, onDone }) {
  const [saving, setSaving] = useState(false);
  const isCar = kind === 'car';
  const cats = isCar ? CAR_EXPENSE_CATS : OFFICE_EXPENSE_CATS;
  const set = (k) => (e) => {
    const v = e.target.value;
    // при смене валюты сбрасываем кассу другой валюты
    setForm(k === 'currency' ? { ...form, currency: v, account_id: '' } : { ...form, [k]: v });
  };

  const save = async () => {
    if (isCar && !form.car_id) return toast('Выберите машину');
    if (!String(form.description || '').trim()) return toast('Укажите описание');
    const amount = toMinor(form.amount);
    if (!(amount > 0)) return toast('Укажите сумму больше нуля');
    const acc = accounts.find((a) => String(a.id) === String(form.account_id || ''));
    if (acc && acc.currency !== form.currency) return toast(`Касса «${acc.name}» в другой валюте — выберите кассу в ${form.currency}`);
    const payload = { ...form, amount, account_id: acc ? acc.id : null, method: acc ? METHOD_BY_KIND[acc.kind] : null };
    setSaving(true);
    try {
      if (isCar) await carExpenses.create(payload);
      else await officeExpenses.create(payload);
      toast('Расход сохранён');
      onDone();
    } catch (e) {
      toast(String(e.message || e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overlay">
      <div className="modal" style={{ maxWidth: 480 }}>
        <div className="modal-head"><h3>{isCar ? 'Расход машины' : 'Расход офиса'}</h3><button className="x" onClick={() => setForm(null)}>×</button></div>
        <div className="modal-body">
          {isCar && (
            <div className="field">
              <label>Машина *</label>
              <select value={form.car_id} onChange={set('car_id')}>
                <option value="">— выберите —</option>
                {cars.map((c) => <option key={c.id} value={c.id}>{c.name}{c.plate ? ` · ${c.plate}` : ''}</option>)}
              </select>
            </div>
          )}
          <div className="field"><label>Дата *</label><input type="date" value={form.date} onChange={set('date')} /></div>
          <div className="field">
            <label>Категория</label>
            <select value={form.category} onChange={set('category')}>
              {cats.map((c) => <option key={c}>{c}</option>)}
            </select>
          </div>
          <div className="field full"><label>Описание *</label><input value={form.description} onChange={set('description')} placeholder={isCar ? 'Замена масла + фильтр' : 'Аренда офиса декабрь'} /></div>
          <div className="field">
            <label>Сумма *</label>
            <div className="amount-row">
              <input value={form.amount} onChange={set('amount')} placeholder="0.00" />
              <select value={form.currency} onChange={set('currency')}>
                {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
              </select>
            </div>
          </div>
          <div className="field">
            <label>Касса</label>
            <select value={form.account_id || ''} onChange={set('account_id')}>
              <option value="">Наличные (по умолчанию)</option>
              {accounts.filter((a) => a.currency === form.currency && a.is_active && !a.is_default && !a.deleted_at).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
          <div className="field full"><label>Заметка</label><input value={form.note || ''} onChange={set('note')} /></div>
        </div>
        <div className="modal-foot">
          <button className="btn ghost" onClick={() => setForm(null)}>Отмена</button>
          <button className="btn" disabled={saving} onClick={save}>{saving ? 'Сохраняю…' : 'Сохранить'}</button>
        </div>
      </div>
    </div>
  );
}
