import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App'
import { initManifold } from './lib/manifoldBoolean'
import { initSketchFonts } from './lib/sketchFont'
import { installAgentBridge } from './lib/agentBridge'

void initManifold()
void initSketchFonts()
installAgentBridge()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
