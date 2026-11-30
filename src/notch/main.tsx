import React from 'react';
import ReactDOM from 'react-dom/client';
import '../renderer/index.css';
import { NotchApp } from './NotchApp.js';

ReactDOM.createRoot(document.getElementById('notch-root')!).render(
  <React.StrictMode>
    <NotchApp />
  </React.StrictMode>,
);
