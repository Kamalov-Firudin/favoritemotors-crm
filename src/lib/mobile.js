// src/lib/mobile.js — мобильная вёрстка (09.12.2026). Только отображение, логику не трогает.
import { useEffect, useState } from 'react';

export const MOBILE_QUERY = '(max-width: 760px)';

// true, когда экран узкий (телефон). Обновляется при повороте экрана.
export function useIsMobile() {
  const get = () => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches;
  const [m, setM] = useState(get);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const on = () => setM(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return m;
}

// Таблицы с классом .m-cards на телефоне показываются карточками.
// Подписи для ячеек берутся из заголовков <th> и кладутся в data-label —
// так не нужно трогать разметку каждой ячейки во всех экранах.
function labelTables(root) {
  root.querySelectorAll('table.m-cards').forEach((table) => {
    const heads = [...table.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    table.querySelectorAll('tbody tr').forEach((tr) => {
      let col = 0;
      [...tr.children].forEach((td) => {
        const label = (td.colSpan || 1) > 1 ? '' : (heads[col] || ''); // строка «пусто» на всю ширину — без подписи
        if (td.getAttribute('data-label') !== label) td.setAttribute('data-label', label);
        col += td.colSpan || 1;
      });
    });
  });
}

export function useMobileTableLabels() {
  useEffect(() => {
    let raf = 0;
    const run = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        labelTables(document);
        // Открыто окно → прячем нижнее меню, чтобы кнопки «Отмена/Сохранить» не оказались под ним
        document.body.classList.toggle('m-modal-open', !!document.querySelector('.overlay'));
      });
    };
    run();
    const obs = new MutationObserver(run);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => { obs.disconnect(); cancelAnimationFrame(raf); document.body.classList.remove('m-modal-open'); };
  }, []);
}
