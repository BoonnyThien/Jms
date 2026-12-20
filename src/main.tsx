import React from 'react';
import ReactDOM from 'react-dom/client';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import App from './App';
import { PinWindowView } from './components/snip/PinWindowView';
import './index.css';

let pinId: string | null = null;
if (isTauri()) {
  try {
    const label = getCurrentWebviewWindow().label;
    if (label && label.startsWith('pin-')) {
      pinId = label;
    }
  } catch {
    pinId = null;
  }
}

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    {pinId ? <PinWindowView pinId={pinId} /> : <App />}
  </React.StrictMode>,
);
