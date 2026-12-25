import { useEffect } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Viewport3D } from './components/Viewport3D/Viewport3D'
import { Toolbar } from './components/Toolbar/Toolbar'
import { SketchSidebar } from './components/SketchSidebar/SketchSidebar'
import { SketchNavigator } from './components/SketchNavigator/SketchNavigator'
import { FeatureTree } from './components/FeatureTree/FeatureTree'
import { AgentSurface } from './components/AgentSurface/AgentSurface'
import { useModelStore, SketchTool } from './store/modelStore'
import styles from './App.module.css'

const KEY_TOOL: Record<string, SketchTool> = {
  s: 'select', l: 'line', r: 'rect', c: 'circle', a: 'arc', p: 'polygon', t: 'text', x: 'cut', o: 'coincidence',
}

export default function App() {
  const { mode, showSketchNavigator, activeTool, setActiveTool, undo, redo } = useModelStore(useShallow((state) => ({
    mode: state.mode,
    showSketchNavigator: state.showSketchNavigator,
    activeTool: state.activeTool,
    setActiveTool: state.setActiveTool,
    undo: state.undo,
    redo: state.redo,
  })))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement).tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      const key = e.key.toLowerCase()
      if ((e.ctrlKey || e.metaKey) && key === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
        return
      }
      if ((e.ctrlKey || e.metaKey) && key === 'y') {
        e.preventDefault()
        redo()
        return
      }
      if (mode !== 'sketch') return
      const tool = KEY_TOOL[key]
      if (!tool) return
      setActiveTool(tool === 'select' && activeTool === 'select' ? null : tool)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mode, activeTool, setActiveTool, undo, redo])

  return (
    <div className={styles.app}>
      <Toolbar />
      <AgentSurface />
      <div className={styles.main}>
        <SketchSidebar />
        {showSketchNavigator && <SketchNavigator />}
        <div className={styles.canvas}>
          <Viewport3D />
        </div>
        <FeatureTree />
      </div>
    </div>
  )
}
