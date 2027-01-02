import { LocalLogin } from './features/settings/LocalLogin'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { watchSurfaces } from './metal'
import App from './App.tsx'
import { applyAppearance, loadPreferences } from './features/settings/preferences'

// Accent and motion apply before the first paint.
applyAppearance(loadPreferences())

const root=document.getElementById('root')!
const cleanup=watchSurfaces(root)
if(import.meta.hot)import.meta.hot.dispose(()=>cleanup?.())
createRoot(root).render(
  <StrictMode>
    <LocalLogin><App /></LocalLogin>
  </StrictMode>,
)
