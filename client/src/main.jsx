import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';
import Intro from './intro.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Intro />
    <div className="bubbles" aria-hidden="true">
      {Array.from({ length: 9 }).map((_, i) => <span key={i} />)}
    </div>
    <App />
  </StrictMode>
);