import { afterEach, describe, expect, it } from 'vitest'
import { clearHistory } from '../src/store/modelHistory'
import { useModelStore } from '../src/store/modelStore'

function resetStore() {
  clearHistory()
  useModelStore.setState({
    mode: 'view',
    activePlane: null,
    sketchElements: [],
    sketchConstraints: [],
    sketches: [],
    extrudes: [],
    revolves: [],
    lofts: [],
    sweeps: [],
    shells: [],
    patterns: [],
    wraps: [],
    parameters: [],
    editingSketchId: null,
    documentName: 'Untitled',
    lineCounter: 0,
    rectCounter: 0,
    circleCounter: 0,
    arcCounter: 0,
    isDraggingPoint: false,
    canUndo: false,
    canRedo: false,
  })
  clearHistory()
  useModelStore.setState({ canUndo: false, canRedo: false })
}

describe('model history', () => {
  afterEach(() => {
    resetStore()
  })

  it('undoes and redoes a document edit', () => {
    resetStore()
    useModelStore.getState().setDocumentName('Maze')

    expect(useModelStore.getState().documentName).toBe('Maze')
    expect(useModelStore.getState().canUndo).toBe(true)

    useModelStore.getState().undo()
    expect(useModelStore.getState().documentName).toBe('Untitled')
    expect(useModelStore.getState().canRedo).toBe(true)

    useModelStore.getState().redo()
    expect(useModelStore.getState().documentName).toBe('Maze')
  })

  it('treats a point drag as one undo step', () => {
    resetStore()
    useModelStore.getState().addSketchElement({
      type: 'line',
      id: 'l1',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 0 },
    })
    useModelStore.getState().setIsDraggingPoint(true)
    useModelStore.getState().updateSketchElement('l1', { end: { x: 2, y: 0 } })
    useModelStore.getState().updateSketchElement('l1', { end: { x: 3, y: 0 } })
    useModelStore.getState().setIsDraggingPoint(false)

    useModelStore.getState().undo()
    const restored = useModelStore.getState().sketchElements[0]
    expect(restored?.type).toBe('line')
    if (restored?.type === 'line') expect(restored.end.x).toBe(1)

    useModelStore.getState().undo()
    expect(useModelStore.getState().sketchElements).toHaveLength(0)
  })

  it('groups a same-turn burst of sketch edits into one undo step', async () => {
    resetStore()
    const store = useModelStore.getState()
    store.addSketchElement({ type: 'line', id: 'l1', start: { x: 0, y: 0 }, end: { x: 2, y: 0 } })
    store.addSketchElement({ type: 'line', id: 'l2', start: { x: 2, y: 0 }, end: { x: 2, y: 1 } })
    store.addSketchConstraint({
      id: 'c1',
      type: 'coincident',
      p1: { elementId: 'l1', which: 'end' },
      p2: { elementId: 'l2', which: 'start' },
    })

    expect(useModelStore.getState().sketchElements).toHaveLength(2)
    useModelStore.getState().undo()
    expect(useModelStore.getState().sketchElements).toHaveLength(0)
    expect(useModelStore.getState().sketchConstraints).toHaveLength(0)

    await Promise.resolve()
    useModelStore.getState().addSketchElement({
      type: 'line',
      id: 'l3',
      start: { x: 0, y: 0 },
      end: { x: 1, y: 1 },
    })
    useModelStore.getState().undo()
    expect(useModelStore.getState().sketchElements).toHaveLength(0)
  })

  it('clears history when a model is loaded', () => {
    resetStore()
    useModelStore.getState().setDocumentName('Before')
    const loaded = useModelStore.getState().loadModel({
      version: 1,
      name: 'Loaded',
      sketches: [],
      extrudes: [],
    })

    expect(loaded).toBe(true)
    expect(useModelStore.getState().documentName).toBe('Loaded')
    expect(useModelStore.getState().canUndo).toBe(false)
    useModelStore.getState().undo()
    expect(useModelStore.getState().documentName).toBe('Loaded')
  })
})
