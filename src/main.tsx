import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const appUrl = new URL(window.location.href);
if (appUrl.searchParams.has('app_refresh')) {
  appUrl.searchParams.delete('app_refresh');
  window.history.replaceState(window.history.state, '', appUrl);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
