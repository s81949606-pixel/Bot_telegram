/* ============================================================
   SVG-иконки в стиле мессенджеров (24×24)
   Использование: icon('send') -> строка <svg>…</svg>
   ============================================================ */

const _S2 = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  // — отправка (заполненный бумажный самолётик, как в Telegram) —
  send: `<svg viewBox="0 0 24 24" fill="currentColor"><path d="M9.04 15.31l-.38 4.56c.54 0 .78-.23 1.06-.51l2.55-2.44 5.28 3.87c.97.53 1.65.26 1.94-.9l3.52-16.5c.31-1.42-.52-1.97-1.47-1.62L1.18 10.33c-1.39.54-1.37 1.32-.24 1.67l5.26 1.64L18.31 6.7c.57-.35 1.1-.16.67.19l-9.94 8.42z"/></svg>`,

  // — скрепка (вложение) —
  attach: `<svg viewBox="0 0 24 24" ${_S2}><path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 1 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>`,

  // — эмодзи —
  smile: `<svg viewBox="0 0 24 24" ${_S2}><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>`,

  // — меню-гамбургер —
  menu: `<svg viewBox="0 0 24 24" ${_S2}><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></svg>`,

  // — поиск —
  search: `<svg viewBox="0 0 24 24" ${_S2}><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>`,

  // — назад —
  back: `<svg viewBox="0 0 24 24" ${_S2}><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>`,

  // — звонок —
  phone: `<svg viewBox="0 0 24 24" ${_S2}><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>`,

  // — троеточие —
  more: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="19" r="1.8"/></svg>`,

  // — одна галочка (отправлено) —
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5 10-11"/></svg>`,

  // — две галочки (прочитано) —
  checks: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 13l4 4 8.5-9.5"/><path d="M9.5 17L13 20.5 22 10.5"/></svg>`,

  // — закрыть —
  close: `<svg viewBox="0 0 24 24" ${_S2}><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`,

  // — луна (тёмная тема) —
  moon: `<svg viewBox="0 0 24 24" ${_S2}><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>`,

  // — солнце (светлая тема) —
  sun: `<svg viewBox="0 0 24 24" ${_S2}><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>`,

  // — выход —
  logout: `<svg viewBox="0 0 24 24" ${_S2}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,

  // — информация —
  info: `<svg viewBox="0 0 24 24" ${_S2}><circle cx="12" cy="12" r="10"/><line x1="12" y1="16" x2="12" y2="12"/><line x1="12" y1="8" x2="12.01" y2="8"/></svg>`,

  // — колокол / заглушить —
  bell: `<svg viewBox="0 0 24 24" ${_S2}><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
  bellOff: `<svg viewBox="0 0 24 24" ${_S2}><path d="M13.73 21a2 2 0 0 1-3.46 0"/><path d="M18.63 13A17.89 17.89 0 0 1 18 8"/><path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14"/><path d="M18 8a6 6 0 0 0-9.33-5"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`,

  // — корзина (очистить) —
  trash: `<svg viewBox="0 0 24 24" ${_S2}><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`,

  // — новый чат (карандаш) —
  edit: `<svg viewBox="0 0 24 24" ${_S2}><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/></svg>`,

  // — файл —
  file: `<svg viewBox="0 0 24 24" ${_S2}><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><polyline points="13 2 13 9 20 9"/></svg>`,

  // — скачать —
  download: `<svg viewBox="0 0 24 24" ${_S2}><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,

  // — группа —
  users: `<svg viewBox="0 0 24 24" ${_S2}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,

  // — пользователь —
  user: `<svg viewBox="0 0 24 24" ${_S2}><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`,

  // — картинка —
  image: `<svg viewBox="0 0 24 24" ${_S2}><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>`,
};

/** Возвращает строку svg для иконки */
function icon(name) {
  return ICONS[name] || '';
}
