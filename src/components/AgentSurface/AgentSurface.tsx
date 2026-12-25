import { useEffect, useState } from 'react'
import { AboutDialog } from '../AboutDialog/AboutDialog'
import { useShallow } from 'zustand/react/shallow'
import { useModelStore } from '../../store/modelStore'
import { serializeModel, summarizeModel } from '../../lib/modelDocument'
import { getAgentError, subscribeAgentError } from '../../lib/agentStatus'
import { planeIdFromPose } from '../../lib/planePose'
import styles from './AgentSurface.module.css'

export function AgentSurface() {
  const snapshot = useModelStore(useShallow((state) => ({
    mode: state.mode,
    activePlane: state.activePlane,
    sketches: state.sketches,
    extrudes: state.extrudes,
    revolves: state.revolves,
    lofts: state.lofts,
    sweeps: state.sweeps,
    shells: state.shells,
    patterns: state.patterns,
    wraps: state.wraps,
    parameters: state.parameters,
    sketchElements: state.sketchElements,
    sketchTexts: state.sketchTexts,
    sketchConstraints: state.sketchConstraints,
    editingSketchId: state.editingSketchId,
    documentName: state.documentName,
  })))
  const [lastError, setLastError] = useState(getAgentError())
  const [showAbout, setShowAbout] = useState(false)

  useEffect(() => subscribeAgentError(() => setLastError(getAgentError())), [])

  const model = serializeModel(snapshot)
  const summary = summarizeModel(model)
  const status = snapshot.mode === 'sketch' && snapshot.activePlane
    ? `Sketching on ${planeIdFromPose(snapshot.activePlane)}`
    : 'View'

  useEffect(() => {
    document.documentElement.dataset.gliderMode = snapshot.mode
    document.documentElement.dataset.gliderSummary = summary
    document.documentElement.dataset.gliderError = lastError ?? ''
  }, [snapshot.mode, summary, lastError])

  return (
    <>
      <div className={styles.surface}>
        <p id="app-status" data-testid="app-status" className={styles.status}>{status}</p>
        <p id="model-summary" data-testid="model-summary" className={styles.summary}>{summary}</p>
        {lastError && (
          <p id="app-error" data-testid="app-error" className={styles.error} role="alert">{lastError}</p>
        )}
        {!lastError && (
          <p id="app-error" data-testid="app-error" className={styles.hidden} hidden></p>
        )}
        <p className={styles.note}>AI-friendly 3D CAD designer</p>
        <button
          className={styles.aboutBtn}
          onClick={() => setShowAbout(true)}
          title="About this AI-friendly 3D CAD designer"
          aria-label="About"
          data-testid="about"
        >
          About
        </button>
        <pre id="model-json" data-testid="model-json" hidden>{JSON.stringify(model)}</pre>
      </div>
      {showAbout && <AboutDialog onClose={() => setShowAbout(false)} />}
    </>
  )
}
