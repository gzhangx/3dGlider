import { useModelStore } from '../store/modelStore'
import { createScriptingAPI, type ScriptingAPI } from './scriptingAPI'

declare global {
  interface Window {
    glider: ScriptingAPI
  }
}

let installed: ScriptingAPI | null = null

export function getGliderAPI(): ScriptingAPI {
  if (!installed) installed = createScriptingAPI(useModelStore)
  return installed
}

export function installAgentBridge(): ScriptingAPI {
  const api = getGliderAPI()
  if (typeof window !== 'undefined') {
    window.glider = api
  }
  return api
}
