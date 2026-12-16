// src/views/FinancesHub.jsx — раздел «Финансы» (макет v6, 01.12.2026):
//   Касса (главная) · Отчёты · История · Финансы (как было)
// «Финансы (как было)» — прежний экран Finances.jsx без изменений расчётов: история до 01.12,
// «Месяц» по начислению, «Отчёт», выгрузки, внесение расходов.
import { useState } from 'react';
import Kassa from './Kassa.jsx';
import FinHistory from './FinHistory.jsx';
import Finances from './Finances.jsx';
import Reports from './Reports.jsx';
import Distribution from './Distribution.jsx';

const TABS = [['kassa', 'Касса'], ['reports', 'Отчёты'], ['dist', 'Распределение'], ['history', 'История'], ['old', 'Финансы (как было)']];

export default function FinancesHub() {
  const [tab, setTab] = useState('kassa');
  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
        <h1 style={{ margin: 0 }}>Финансы</h1>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {TABS.map(([k, l]) => <button key={k} className={tab === k ? 'btn' : 'btn ghost'} style={{ fontSize: 13 }} onClick={() => setTab(k)}>{l}</button>)}
        </div>
      </div>
      {tab === 'kassa' && <Kassa />}
      {tab === 'reports' && <Reports />}
      {tab === 'dist' && <Distribution />}
      {tab === 'history' && <FinHistory />}
      {tab === 'old' && (<>
        <div style={{ background: '#fff9ec', border: '1px solid #e2c98c', color: '#6b4e0f', borderRadius: 8, padding: '8px 12px', fontSize: 12.5, marginBottom: 12 }}>
          Старый вид. Считает по начислению (доход делится по дням аренды) — цифры могут отличаться от «Кассы». Здесь вся история до 01.12 и внесение расходов.
        </div>
        <Finances />
      </>)}
    </div>
  );
}
