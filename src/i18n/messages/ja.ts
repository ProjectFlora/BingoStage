import type { Messages } from './en';

export const ja: Messages = {
  appName: 'BingoStage',
  numberRange: (min, max) => `番号 ${min}〜${max}`,
  openProjection: 'プロジェクション画面を開く',
  projectionConnected: 'プロジェクション接続中',
  projectionNotConnected: '未接続',
  projectionBlocked:
    'ブラウザーがプロジェクション画面をブロックしました。このサイトのポップアップを許可してから、もう一度お試しください。',
  projectionWindowTitle: 'BingoStage – プロジェクション',
  projectionWaiting: '最初の抽選を待っています',
  projectionNoOperator: 'このウィンドウは操作画面から開いてください。',
  projectionDisplayMode: { effect: '表示: 抽選演出', board: '表示: 番号ボード' },
};
