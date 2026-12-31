import { LocalLogin } from './features/settings/LocalLogin'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { applyAppearance, loadPreferences } from './features/settings/preferences'

// Accent and motion apply before the first paint.
applyAppearance(loadPreferences())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocalLogin><App /></LocalLogin>
  </StrictMode>,
)
