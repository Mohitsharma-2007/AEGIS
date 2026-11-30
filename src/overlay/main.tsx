import React from 'react';
import ReactDOM from 'react-dom/client';
import '../renderer/index.css';
import { OverlayApp } from './OverlayApp.js';

ReactDOM.createRoot(document.getElementById('overlay-root')!).render(
  <React.StrictMode>
    <OverlayApp />
  </React.StrictMode>,
);
