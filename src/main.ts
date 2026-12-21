import { mountHost } from './host';
import { resolveLocale } from './i18n';
import './style.css';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('BingoStage: #app element not found');
}

// Follow the browser's language until a saved language setting exists (#28).
const preferred = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
mountHost(root, resolveLocale(preferred));
