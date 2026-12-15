// src/views/FxModal.jsx — ввод курса валют по месяцам (15.12.2026). Только админ (проверяется и в базе, RLS).
// Курс: сколько ₺ стоит 1 $ и 1 € в этом месяце. Нужен для окупаемости машин, купленных в одной валюте и сдающихся в другой.
import { useState } from 'react';
import { fxRates } from '../lib/api.js';
import { toast } from '../lib/ui.jsx';

const MONTHS_FULL = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];
const parse = (v) => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 10000) / 10000 : null; };
const show = (v) => (v == null || v === '' ? '' : String(Number(v)).replace('.', ','));

export default function FxModal({ months, rates, onClose, onSaved }) {
  const byMonth = Object.fromEntries((rates || []).map((r) => [String(r.month).slice(0, 7), r]));
  const [form, setForm] = useState(() => Object.fromEntries(months.map((ym) => [ym, { usd: show(byMonth[ym]?.usd_try), eur: show(byMonth[ym]?.eur_try) }])));
  const [saving, setSaving] = useState(null);

  const set = (ym, k) => (e) => setForm({ ...form, [ym]: { ...form[ym], [k]: e.target.value } });
  const changed = (ym) => show(byMonth[ym]?.usd_try) !== form[ym].usd || show(byMonth[ym]?.eur_try) !== form[ym].eur;

  const save = async (ym) => {
    const usd = parse(form[ym].usd), eur = parse(form[ym].eur);
    if ((form[ym].usd && usd == null) || (form[ym].eur && eur == null)) return toast('Курс — число больше нуля, например 34,55');
    if (usd == null && eur == null) return toast('Введите хотя бы один курс');
    setSaving(ym);
    try { await fxRates.save({ month: ym, usd_try: usd, eur_try: eur }); toast(`Курс за ${MONTHS_FULL[Number(ym.slice(5)) - 1].toLowerCase()} сохранён`); onSaved(); }
    catch (e) { toast(String(e.message || e)); }
    finally { setSaving(null); }
  };

  return (
    <div className="overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 560 }}>
        <div className="modal-head"><h3>Курсы валют по месяцам</h3><button className="x" onClick={onClose}>×</button></div>
        <div className="modal-body" style={{ display: 'block' }}>
          <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>
            Сколько лир стоил 1 $ и 1 € в этом месяце (например, средний курс или курс на конец месяца — главное, вводить одинаково).
            Нужен только для окупаемости машин. Вводить достаточно раз в месяц.
          </div>
          <table className="m-cards fx-table">
            <thead><tr><th>Месяц</th><th>1 $ = ₺</th><th>1 € = ₺</th><th></th></tr></thead>
            <tbody>
              {months.map((ym) => (
                <tr key={ym}>
                  <td><b>{MONTHS_FULL[Number(ym.slice(5)) - 1]} {ym.slice(0, 4)}</b>{!byMonth[ym] && <span className="muted" style={{ fontSize: 12 }}> · нет курса</span>}</td>
                  <td><input inputMode="decimal" value={form[ym].usd} onChange={set(ym, 'usd')} placeholder="34,55" /></td>
                  <td><input inputMode="decimal" value={form[ym].eur} onChange={set(ym, 'eur')} placeholder="37,20" /></td>
                  <td>{changed(ym) && <button className="btn sm" disabled={saving === ym} onClick={() => save(ym)}>{saving === ym ? '…' : 'Сохранить'}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="modal-foot"><button className="btn ghost" onClick={onClose}>Закрыть</button></div>
      </div>
    </div>
  );
}
