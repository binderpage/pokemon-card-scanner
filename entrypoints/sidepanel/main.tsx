import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './style.css';

// 跟随 Chrome 系统明暗色自动切换 .dark 类，与主站保持一致
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');
const syncTheme = (matches: boolean) => {
  document.documentElement.classList.toggle('dark', matches);
};
syncTheme(darkQuery.matches);
darkQuery.addEventListener('change', (event) => syncTheme(event.matches));

const rootEl = document.getElementById('root');
if (rootEl) {
  ReactDOM.createRoot(rootEl).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}
