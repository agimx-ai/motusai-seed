import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../styles.css';
import { MeetingOverlayApp } from './MeetingOverlayApp';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MeetingOverlayApp />
  </StrictMode>,
);
