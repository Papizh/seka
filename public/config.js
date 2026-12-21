// Адреса сервера гри.
// На самому сервері (Render: https://seka-y29a.onrender.com) гра з'єднується з тим самим сайтом.
// Зі сторінок на GitHub Pages гра йде на сервер Render. Якщо сервер переїде, змініть адресу нижче (з /ws у кінці).
window.SEKA_SERVER = window.SEKA_SERVER ||
  (/\.github\.io$/.test(location.hostname) ? 'wss://seka-y29a.onrender.com/ws' : '');
