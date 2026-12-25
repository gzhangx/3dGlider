import type {
  AppMode,
  ExtrudeFeature,
  LoftFeature,
  ModelState,
  Parameter,
  PatternFeature,
  RevolveFeature,
  ShellFeature,
  Sketch,
  SketchConstraint,
  SketchElement,
  SketchPlanePose,
  SweepFeature,
  WrapFeature,
} from './modelStore'

export interface ModelHistorySnapshot {
  mode: AppMode
  activePlane: SketchPlanePose | null
  sketchElements: SketchElement[]
  sketchTexts: ModelState['sketchTexts']
  sketchText: string
  sketchTextHeightMm: number
  sketchTextAngleDeg: number
  sketchFontId: string
  sketchConstraints: SketchConstraint[]
  sketches: Sketch[]
  extrudes: ExtrudeFeature[]
  revolves: RevolveFeature[]
  lofts: LoftFeature[]
  sweeps: SweepFeature[]
  shells: ShellFeature[]
  patterns: PatternFeature[]
  wraps: WrapFeature[]
  parameters: Parameter[]
  editingSketchId: string | null
  documentName: string
  lineCounter: number
  rectCounter: number
  circleCounter: number
  arcCounter: number
}

const HISTORY_LIMIT = 80
const COALESCE_MS = 350

let past: ModelHistorySnapshot[] = []
let future: ModelHistorySnapshot[] = []
let applying = false
let dragBase: ModelHistorySnapshot | null = null
let lastPushAt = 0
let groupingTurn = false

export function takeHistorySnapshot(state: ModelState): ModelHistorySnapshot {
  return structuredClone({
    mode: state.mode,
    activePlane: state.activePlane,
    sketchElements: state.sketchElements,
    sketchTexts: state.sketchTexts,
    sketchText: state.sketchText,
    sketchTextHeightMm: state.sketchTextHeightMm,
    sketchTextAngleDeg: state.sketchTextAngleDeg,
    sketchFontId: state.sketchFontId,
    sketchConstraints: state.sketchConstraints,
    sketches: state.sketches,
    extrudes: state.extrudes,
    revolves: state.revolves,
    lofts: state.lofts,
    sweeps: state.sweeps,
    shells: state.shells,
    patterns: state.patterns,
    wraps: state.wraps,
    parameters: state.parameters,
    editingSketchId: state.editingSketchId,
    documentName: state.documentName,
    lineCounter: state.lineCounter,
    rectCounter: state.rectCounter,
    circleCounter: state.circleCounter,
    arcCounter: state.arcCounter,
  })
}

export function historySnapshotsEqual(a: ModelHistorySnapshot, b: ModelHistorySnapshot): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function documentChanged(state: ModelState, prev: ModelState): boolean {
  return !historySnapshotsEqual(takeHistorySnapshot(state), takeHistorySnapshot(prev))
}

function isCoalesceableChange(prev: ModelHistorySnapshot, next: ModelHistorySnapshot): boolean {
  const strip = (snap: ModelHistorySnapshot) => ({
    ...snap,
    documentName: '',
    sketchText: '',
    sketchTextHeightMm: 0,
    sketchTextAngleDeg: 0,
    sketchFontId: '',
    sketches: snap.sketches.map((sketch) => ({ ...sketch, name: '', color: '', opacity: 1 })),
    extrudes: snap.extrudes.map((ext) => ({ ...ext, color: '', opacity: 1 })),
    revolves: snap.revolves.map((rev) => ({ ...rev, color: '', opacity: 1 })),
    parameters: snap.parameters.map((param) => ({ ...param, name: '', value: 0 })),
  })
  return historySnapshotsEqual(strip(prev), strip(next))
}

function pushPast(snapshot: ModelHistorySnapshot) {
  past.push(snapshot)
  if (past.length > HISTORY_LIMIT) past.shift()
  future = []
  lastPushAt = Date.now()
}

function beginHistoryTurn() {
  if (groupingTurn) return
  groupingTurn = true
  queueMicrotask(() => {
    groupingTurn = false
  })
}

export function historyFlags() {
  return { canUndo: past.length > 0, canRedo: future.length > 0 }
}

export function clearHistory() {
  past = []
  future = []
  dragBase = null
  lastPushAt = 0
  groupingTurn = false
}

export function isApplyingHistory() {
  return applying
}

export function recordHistoryChange(state: ModelState, prev: ModelState) {
  if (applying) return
  if (!documentChanged(state, prev)) {
    if (!state.isDraggingPoint && prev.isDraggingPoint && dragBase) {
      const now = takeHistorySnapshot(state)
      if (!historySnapshotsEqual(dragBase, now)) pushPast(dragBase)
      dragBase = null
    }
    return
  }

  if (state.isDraggingPoint) {
    if (!dragBase) dragBase = takeHistorySnapshot(prev)
    return
  }

  if (dragBase) {
    const now = takeHistorySnapshot(state)
    if (!historySnapshotsEqual(dragBase, now)) pushPast(dragBase)
    dragBase = null
    return
  }

  if (groupingTurn) {
    future = []
    lastPushAt = Date.now()
    return
  }

  const prevSnap = takeHistorySnapshot(prev)
  const nextSnap = takeHistorySnapshot(state)
  const now = Date.now()
  if (past.length > 0 && now - lastPushAt < COALESCE_MS && isCoalesceableChange(prevSnap, nextSnap)) {
    lastPushAt = now
    future = []
    beginHistoryTurn()
    return
  }
  pushPast(prevSnap)
  beginHistoryTurn()
}

export function undoHistory(
  get: () => ModelState,
  set: (partial: Partial<ModelState>) => void,
) {
  const previous = past.pop()
  if (!previous) return
  applying = true
  future.push(takeHistorySnapshot(get()))
  set({
    ...previous,
    selectedElementId: null,
    selectedElementId2: null,
    selectedElementIds: [],
    selectedPointRefs: [],
    highlightElementIds: [],
    previewExtrude: null,
    hoveredFeatureId: null,
    ...historyFlags(),
  })
  applying = false
}

export function redoHistory(
  get: () => ModelState,
  set: (partial: Partial<ModelState>) => void,
) {
  const next = future.pop()
  if (!next) return
  applying = true
  past.push(takeHistorySnapshot(get()))
  set({
    ...next,
    selectedElementId: null,
    selectedElementId2: null,
    selectedElementIds: [],
    selectedPointRefs: [],
    highlightElementIds: [],
    previewExtrude: null,
    hoveredFeatureId: null,
    ...historyFlags(),
  })
  applying = false
}
