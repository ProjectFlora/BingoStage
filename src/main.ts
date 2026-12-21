import { mountHost } from './host';
import './style.css';

const root = document.querySelector<HTMLElement>('#app');
if (!root) {
  throw new Error('BingoStage: #app element not found');
}

mountHost(root);
