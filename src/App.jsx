import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { supabase } from './lib/supabase.js';
import { getStats, getNotifications, getMyProfile } from './lib/api.js';
import { PermsContext, permsForRole } from './lib/perms.js';
import Login from './views/Login.jsx';
import ForcePasswordChange from './views/ForcePasswordChange.jsx';
import Cars from './views/Cars.jsx';
import Clients from './views/Clients.jsx';
import Rentals from './views/Rentals.jsx';
import Calendar from './views/Calendar.jsx';
import FinancesHub from './views/FinancesHub.jsx'; // Касса · История · Финансы (как было)
import Maintenance from './views/Maintenance.jsx';
import AuditLog from './views/AuditLog.jsx';
import Trash from './views/Trash.jsx';
import { UIRoot, toast, confirmDialog } from './lib/ui.jsx';
import { exportBackup } from './lib/backup.js';
import { useIsMobile, useMobileTableLabels } from './lib/mobile.js';

// Общие функции живут в src/lib/helpers.js (чистые, покрыты тестами); здесь — реэкспорт для старых импортов.
export { CURRENCIES, toMinor, fromMinor, fmtMoney, fmtDate, rentalDays, rentalDaysT, clientBalance } from './lib/helpers.js';
import { fmtMoney } from './lib/helpers.js';

const TYPE_STYLE = {
  overdue: { dot: '#b4472b', bg: '#fdf0ed', text: '#7a2710' },
  urgent:  { dot: '#c2762a', bg: '#fef6ed', text: '#7a4814' },
  warn:    { dot: '#b08a00', bg: '#fefbe8', text: '#6b5400' },
  info:    { dot: '#3f7d52', bg: '#edf5ef', text: '#1e4d30' },
};

export default function App() {
  const [session, setSession] = useState(undefined); // undefined = loading
  const [role, setRole] = useState(null);
  const [mustChange, setMustChange] = useState(false);
  const perms = permsForRole(role);
  const [tab, setTab] = useState(() => localStorage.getItem('fm_tab') || 'bookings');

  const switchTab = (t) => { setTab(t); localStorage.setItem('fm_tab', t); setMoreOpen(false); };
  const [stats, setStats] = useState({ total: 0, out: 0, free: 0, reserved: 0, maintenance: 0 });
  const [cars, setCars] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [notifOpen, setNotifOpen] = useState(false);
  const [readCount, setReadCount] = useState(0);
  const panelRef = useRef(null);
  const sheetRef = useRef(null); // телефон: панель уведомлений вынесена в body
  const isMobile = useIsMobile();
  const [moreOpen, setMoreOpen] = useState(false);
  useMobileTableLabels();

  // Авторизация
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => setSession(session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => subscription.unsubscribe();
  }, []);

  // Роль и флаг смены пароля
  useEffect(() => {
    if (!session) { setRole(null); setMustChange(false); return; }
    getMyProfile().then(p => { setRole(p.role); setMustChange(p.mustChange); });
  }, [session]);

  const refreshAll = useCallback(async () => {
    if (!session) return;
    const [s, carsData, notes] = await Promise.all([
      getStats(),
      supabase.from('cars').select('*').not('status', 'in', '(hidden,sold)').order('name').then(r => r.data || []),
      getNotifications(),
    ]);
    setStats(s);
    setCars(carsData);
    setNotifications(notes);
  }, [session]);

  useEffect(() => { refreshAll(); }, [refreshAll]);

  // Закрыть панель уведомлений при клике вне
  useEffect(() => {
    if (!notifOpen) return;
    const handler = (e) => {
      const inside = (panelRef.current && panelRef.current.contains(e.target)) || (sheetRef.current && sheetRef.current.contains(e.target));
      if (!inside) setNotifOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [notifOpen]);

  const unread = Math.max(0, notifications.length - readCount);
  const openNotif = () => { setNotifOpen(v => { if (!v) setReadCount(notifications.length); return !v; }); };
  const goToTab = (t) => { switchTab(t); setNotifOpen(false); };
  const [backingUp, setBackingUp] = useState(false);
  const doBackup = async () => {
    // Файл не зашифрован: в нём паспорта и телефоны клиентов, все платежи и расходы.
    if (!(await confirmDialog('Файл бэкапа НЕ зашифрован и содержит персональные данные клиентов (паспорта, телефоны) и все финансы. Храните его только у себя, не пересылайте в мессенджеры и не оставляйте в «Загрузках». Скачать?', { okText: 'Скачать' }))) return;
    setBackingUp(true);
    try {
      const tables = await exportBackup();
      const total = Object.values(tables).reduce((s, t) => s + t.length, 0);
      toast(`Бэкап скачан. Всего записей: ${total}`, 'success');
    } catch (e) {
      toast('Ошибка: ' + e.message, 'error');
    } finally {
      setBackingUp(false);
    }
  };

  const signOut = () => supabase.auth.signOut();

  // Загрузка
  if (session === undefined) return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100vh', color: 'var(--ink-soft)' }}>
      Загрузка...
    </div>
  );

  // Не авторизован
  if (!session) return <Login />;

  // Первый вход — обязательная смена пароля
  if (mustChange) return (
    <ForcePasswordChange
      email={session.user.email}
      onDone={() => { setMustChange(false); getMyProfile().then(p => setRole(p.role)); }}
    />
  );

  const NAV = [
    ['bookings',    'Брони'],
    ['rentals',     'Аренда'],
    ['calendar',    'Календарь'],
    ['cars',        'Машины'],
    ['clients',     'Клиенты'],
    ['finances',    'Финансы'],
    ['maintenance', 'Техсостояние'],
    ['audit',       'Журнал'],
    ...(perms.canWrite ? [['trash', 'Корзина']] : []),
  ];

  const notifList = (
    <>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--line)', display: 'flex', justifyContent: 'space-between' }}>
        <b style={{ fontSize: 14 }}>Уведомления</b>
        <span style={{ fontSize: 12, color: 'var(--ink-soft)' }}>{notifications.length} событий</span>
      </div>
      {notifications.length === 0
        ? <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--ink-soft)', fontSize: 13 }}>Всё в порядке</div>
        : notifications.map(n => {
          const s = TYPE_STYLE[n.type] || TYPE_STYLE.info;
          return (
            <div key={n.id} onClick={() => goToTab(n.tab)}
              style={{ padding: '11px 16px', borderBottom: '1px solid var(--line)', cursor: 'pointer', display: 'flex', gap: 10 }}
              onMouseEnter={e => e.currentTarget.style.background = s.bg}
              onMouseLeave={e => e.currentTarget.style.background = ''}
            >
              <span style={{ width: 8, height: 8, borderRadius: '50%', background: s.dot, flexShrink: 0, marginTop: 5 }} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 500, color: s.text }}>{n.text}</div>
                <div style={{ fontSize: 12, color: 'var(--ink-soft)', marginTop: 2 }}>{n.sub}</div>
              </div>
            </div>
          );
        })
      }
    </>
  );

  return (
   <PermsContext.Provider value={perms}>
    <UIRoot />
    <div className="app">
      <aside className="rail">
        <div className="brand">FavoriteMotors<small>учёт аренды</small></div>
        <nav className="nav">
          {NAV.map(([key, label]) => (
            <button key={key} className={tab === key ? 'active' : ''} onClick={() => switchTab(key)}>{label}</button>
          ))}
        </nav>
        <div className="rail-foot">
          {perms.canPurge && ( /* только администратор; роль проверяется и внутри exportBackup */
            <button className="backup-btn" onClick={doBackup} disabled={backingUp}>
              {backingUp ? 'Выгрузка...' : '↓ Скачать бэкап'}
            </button>
          )}
          <button className="backup-btn" onClick={signOut} style={{ marginTop: 4, opacity: 0.7 }}>
            Выйти ({session.user.email})
          </button>
        </div>
      </aside>

      <div className="main">
        <div className="topbar">
          <div className="chip"><div className="v">{stats.total}</div><div className="l">Всего машин</div></div>
          <div className="chip out"><div className="v">{stats.out}</div><div className="l">В аренде</div></div>
          {stats.reserved > 0 && <div className="chip"><div className="v">{stats.reserved}</div><div className="l">Броней</div></div>}
          <div className="chip free"><div className="v">{stats.free}</div><div className="l">Свободно</div></div>
          {stats.maintenance > 0 && <div className="chip"><div className="v">{stats.maintenance}</div><div className="l">На ремонте</div></div>}

          {/* Колокольчик */}
          <div ref={panelRef} className="notif-wrap" style={{ marginLeft: 'auto', position: 'relative' }}>
            <button onClick={openNotif} style={{
              position: 'relative', background: 'none', border: '1px solid var(--line)',
              borderRadius: 10, padding: '8px 12px', cursor: 'pointer', fontSize: 18,
              color: unread > 0 ? 'var(--accent)' : 'var(--ink-soft)',
            }}>
              🔔
              {unread > 0 && (
                <span style={{
                  position: 'absolute', top: -6, right: -6,
                  background: '#b4472b', color: '#fff', borderRadius: 999,
                  fontSize: 11, fontWeight: 700, minWidth: 18, height: 18,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 4px',
                }}>{unread > 99 ? '99+' : unread}</span>
              )}
            </button>

            {notifOpen && !isMobile && (
              <div className="notif-panel" style={{
                position: 'absolute', top: 'calc(100% + 8px)', right: 0,
                width: 380, maxHeight: 480, overflowY: 'auto',
                background: 'var(--panel)', border: '1px solid var(--line)',
                borderRadius: 12, boxShadow: '0 8px 32px rgba(0,0,0,.15)', zIndex: 100,
              }}>
                {notifList}
              </div>
            )}
            {/* Телефон: панель поверх всего экрана (через portal — иначе Safari обрезает её прокручиваемой шапкой) */}
            {notifOpen && isMobile && createPortal(
              <div className="m-notif-overlay" onClick={() => setNotifOpen(false)}>
                <div className="m-notif-sheet" ref={sheetRef} onClick={(e) => e.stopPropagation()}>{notifList}</div>
              </div>,
              document.body,
            )}
          </div>
        </div>

        <div className="content">
          {tab === 'bookings'    && <Rentals mode="reserved" onChange={refreshAll} />}
          {tab === 'rentals'     && <Rentals mode="active"   onChange={refreshAll} />}
          {tab === 'calendar'    && <Calendar onChange={refreshAll} />}
          {tab === 'cars'        && <Cars onChange={refreshAll} />}
          {tab === 'clients'     && <Clients />}
          {tab === 'finances'    && <FinancesHub />}
          {tab === 'maintenance' && <Maintenance cars={cars} />}
          {tab === 'audit'       && <AuditLog />}
          {tab === 'trash'       && perms.canWrite && <Trash onChange={refreshAll} />}
        </div>
      </div>

      {/* Телефон: нижнее меню. Основные разделы + «Ещё» (остальное, бэкап, выход) */}
      {isMobile && (() => {
        const MAIN = ['rentals', 'bookings', 'clients', 'finances']; // порядок задан владельцем 09.12.2026
        const more = NAV.filter(([k]) => !MAIN.includes(k));
        const moreActive = more.some(([k]) => k === tab);
        return (<>
          <nav className="m-tabbar">
            {MAIN.map((k) => NAV.find(([key]) => key === k)).filter(Boolean).map(([key, label]) => (
              <button key={key} className={tab === key && !moreOpen ? 'active' : ''} onClick={() => switchTab(key)}>{label}</button>
            ))}
            <button className={moreOpen || moreActive ? 'active' : ''} onClick={() => setMoreOpen((v) => !v)}>Ещё</button>
          </nav>
          {moreOpen && (
            <div className="m-sheet-overlay" onClick={() => setMoreOpen(false)}>
              <div className="m-sheet" onClick={(e) => e.stopPropagation()}>
                {more.map(([key, label]) => (
                  <button key={key} className={tab === key ? 'active' : ''} onClick={() => switchTab(key)}>{label}</button>
                ))}
                <div className="m-sheet-foot">
                  {perms.canPurge && (
                    <button onClick={() => { setMoreOpen(false); doBackup(); }} disabled={backingUp}>
                      {backingUp ? 'Выгрузка...' : '↓ Скачать бэкап'}
                    </button>
                  )}
                  <button onClick={signOut}>Выйти ({session.user.email})</button>
                </div>
              </div>
            </div>
          )}
        </>);
      })()}
    </div>
   </PermsContext.Provider>
  );
}
