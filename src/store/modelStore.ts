import { create } from 'zustand'
import {
  clearHistory,
  historyFlags,
  recordHistoryChange,
  redoHistory,
  undoHistory,
} from './modelHistory'
import { reapplyParametricConstraints, solveConstraints, solveConstraintsDetailed, type ConstraintSolveResult, type SolverDebugLog } from '../lib/constraintSolve'
import { constraintElementIds, constraintsEquivalent, remapConstraintsAfterRemoval } from '../lib/constraintUtils'
import { defaultSketchTextAngleDeg } from '../lib/planePose'
import { sketchTextLines } from '../lib/sketchFont'
import { SCENE_TO_MM } from '../lib/units'

export type PlaneId = 'XY' | 'XZ' | 'YZ'
export type AppMode = 'view' | 'sketch'
export type SketchTool = 'select' | 'line' | 'rect' | 'circle' | 'arc' | 'polygon' | 'text' | 'cut' | 'coincidence'

export interface SketchPlanePose {
  rotation: [number, number, number]
  offset: number
}

export const PRESET_PLANE_ROTATION: Record<PlaneId, [number, number, number]> = {
  XY: [0, 0, 0],
  XZ: [-Math.PI / 2, 0, 0],
  YZ: [0, Math.PI / 2, 0],
}

export function presetPlanePose(plane: PlaneId, offset = 0): SketchPlanePose {
  const [rx, ry, rz] = PRESET_PLANE_ROTATION[plane]
  return { rotation: [rx, ry, rz], offset }
}

export type SketchPoint = { x: number; y: number }

export interface SketchLine {
  type: 'line'; id: string; start: SketchPoint; end: SketchPoint
  construction?: boolean
  name?: string
  textId?: string
}

export interface SketchTextItem {
  id: string
  text: string
  origin: SketchPoint
  height: number
  angleDeg: number
  fontId: string
  tracking: number
}
export interface SketchRect {
  type: 'rect'; id: string; start: SketchPoint; end: SketchPoint
  construction?: boolean
  name?: string
}
export interface SketchCircle {
  type: 'circle'; id: string; center: SketchPoint; radius: number
  construction?: boolean
  name?: string
}
export interface SketchArc {
  type: 'arc'; id: string; center: SketchPoint; radius: number; startAngle: number; endAngle: number
  construction?: boolean
  name?: string
}
export type SketchElement = SketchLine | SketchRect | SketchCircle | SketchArc

// â”€â”€ Sketch constraints â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export type PointRef = { elementId: string; which: 'start' | 'end' | 'center' }
export interface LengthConstraint       { id: string; type: 'length';       elementId: string; value: number; dimension?: 'width' | 'height' | 'radius'; paramRef?: string }
export interface AngleConstraint        { id: string; type: 'angle';        elementId1: string; elementId2: string; value: number; paramRef?: string }
export interface CoincidentConstraint   { id: string; type: 'coincident';   p1: PointRef; p2: PointRef }
export interface PointOnLineConstraint  { id: string; type: 'pointOnLine';  p: PointRef; lineId: string }
export interface PointOnAxisConstraint  { id: string; type: 'pointOnAxis';  p: PointRef; axis: 'x' | 'y' }
export interface PointAtOriginConstraint { id: string; type: 'pointAtOrigin'; p: PointRef }
export interface ParallelConstraint     { id: string; type: 'parallel';     elementId1: string; elementId2: string }
export interface PerpendicularConstraint{ id: string; type: 'perpendicular'; elementId1: string; elementId2: string }
export interface HorizontalConstraint   { id: string; type: 'horizontal';   elementId: string }
export interface VerticalConstraint     { id: string; type: 'vertical';     elementId: string }
export interface EqualConstraint        { id: string; type: 'equal';        elementId1: string; elementId2: string }
export interface TangentConstraint      { id: string; type: 'tangent';      elementId1: string; elementId2: string }
export interface PointOnCircleConstraint { id: string; type: 'pointOnCircle'; p: PointRef; circleId: string }
export type SketchConstraint =
  | LengthConstraint | AngleConstraint | CoincidentConstraint | PointOnLineConstraint | PointOnAxisConstraint | PointAtOriginConstraint
  | ParallelConstraint | PerpendicularConstraint
  | HorizontalConstraint | VerticalConstraint | EqualConstraint | TangentConstraint
  | PointOnCircleConstraint

export interface Sketch {
  id: string
  plane: SketchPlanePose
  elements: SketchElement[]
  texts?: SketchTextItem[]
  constraints?: SketchConstraint[]
  name?: string
  color?: string
  opacity?: number
  visible?: boolean
}

// â”€â”€ Named parameters â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
export interface Parameter { id: string; name: string; value: number }

export interface ExtrudeFeature {
  id: string
  sketchId: string
  operation: 'add' | 'cut'
  depth: number  // units along the extrusion direction
  direction?: [number, number, number]  // world-space unit vector; omit = plane normal
  symmetric?: boolean  // extrude depth/2 on each side of the sketch plane
  color?: string
  opacity?: number
  visible?: boolean
}

export type RevolveAxis = 'x' | 'y' | 'z' | 'element'

export interface RevolveFeature {
  id: string
  sketchId: string
  axisType: RevolveAxis
  axisElementId?: string  // line element id within the sketch, only when axisType === 'element'
  angle: number           // degrees, 1–360
  operation?: 'add' | 'cut'
  color?: string
  opacity?: number
  visible?: boolean
}

export type PatternAxis = 'x' | 'y' | 'z'
export type PatternSourceKind = 'extrude' | 'revolve' | 'loft' | 'sweep'

export interface PatternFeature {
  id: string
  sourceId: string
  sourceKind: PatternSourceKind
  count: number
  angle: number
  axis: PatternAxis
  visible?: boolean
}

export type WrapAxis = 'x' | 'y' | 'z' | 'element'

export interface WrapPlacement {
  axis?: WrapAxis
  axisSketchId?: string
  axisElementId?: string
  origin?: [number, number, number]
  offset?: number
  angle?: number
}

export interface WrapFeature {
  id: string
  sketchId: string
  radius: number
  depth: number
  operation: 'add' | 'cut'
  axis?: WrapAxis
  axisSketchId?: string
  axisElementId?: string
  origin?: [number, number, number]
  offset?: number
  angle?: number
  color?: string
  opacity?: number
  visible?: boolean
}

export interface LoftFeature {
  id: string
  sketchId1: string
  sketchId2: string
  operation: 'add' | 'cut'
  color?: string
  opacity?: number
  visible?: boolean
}

export interface SweepFeature {
  id: string
  profileSketchId: string
  pathSketchId: string
  operation: 'add' | 'cut'
  color?: string
  opacity?: number
  visible?: boolean
}

export interface ShellFeature {
  id: string
  sketchId: string
  thickness: number
  color?: string
  opacity?: number
  visible?: boolean
}

export interface ModelData {
  version: number
  name?: string
  sketches: Sketch[]
  extrudes: ExtrudeFeature[]
  revolves: RevolveFeature[]
  lofts?: LoftFeature[]
  sweeps?: SweepFeature[]
  shells?: ShellFeature[]
  patterns?: PatternFeature[]
  wraps?: WrapFeature[]
  parameters?: Parameter[]
}

function isSketchPlanePose(value: unknown): value is SketchPlanePose {
  if (!value || typeof value !== 'object') return false
  const pose = value as SketchPlanePose
  return Array.isArray(pose.rotation)
    && pose.rotation.length === 3
    && pose.rotation.every((n) => typeof n === 'number' && Number.isFinite(n))
    && typeof pose.offset === 'number'
    && Number.isFinite(pose.offset)
}

function isSketchElement(value: unknown): value is SketchElement {
  if (!value || typeof value !== 'object') return false
  const el = value as { type?: unknown }
  return el.type === 'line' || el.type === 'rect' || el.type === 'circle' || el.type === 'arc'
}

function isSketchTextItem(value: unknown): value is SketchTextItem {
  if (!value || typeof value !== 'object') return false
  const item = value as SketchTextItem
  return typeof item.id === 'string'
    && typeof item.text === 'string'
    && !!item.origin
    && typeof item.origin.x === 'number'
    && typeof item.origin.y === 'number'
    && typeof item.height === 'number'
    && Number.isFinite(item.height)
    && typeof item.angleDeg === 'number'
    && Number.isFinite(item.angleDeg)
    && typeof item.fontId === 'string'
    && typeof item.tracking === 'number'
    && Number.isFinite(item.tracking)
}

function namedTextLines(lines: SketchLine[], startCounter: number): { lines: SketchLine[]; lineCounter: number } {
  let lineCounter = startCounter
  return {
    lines: lines.map((line) => {
      if (line.name) return line
      lineCounter += 1
      return { ...line, name: `Line${lineCounter}` }
    }),
    lineCounter,
  }
}

function replaceTextOutlines(
  elements: SketchElement[],
  item: SketchTextItem,
  lineCounter: number,
): { elements: SketchElement[]; lineCounter: number } {
  const kept = elements.filter((el) => !(el.type === 'line' && el.textId === item.id))
  try {
    const named = namedTextLines(sketchTextLines(item), lineCounter)
    return { elements: [...kept, ...named.lines], lineCounter: named.lineCounter }
  } catch {
    return { elements: kept, lineCounter }
  }
}

function textLineIds(elements: SketchElement[], textId: string): string[] {
  return elements.filter((el): el is SketchLine => el.type === 'line' && el.textId === textId).map((el) => el.id)
}

function dissolveTextIds(elements: SketchElement[], textIds: Set<string>): SketchElement[] {
  if (textIds.size === 0) return elements
  return elements.map((el) => {
    if (el.type !== 'line' || !el.textId || !textIds.has(el.textId)) return el
    const { textId, ...rest } = el
    void textId
    return rest
  })
}

function sanitizeModelData(value: unknown): { sketches: Sketch[]; extrudes: ExtrudeFeature[]; revolves: RevolveFeature[]; lofts: LoftFeature[]; sweeps: SweepFeature[]; shells: ShellFeature[]; patterns: PatternFeature[]; wraps: WrapFeature[]; parameters: Parameter[]; name?: string } | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Partial<ModelData>
  // sketches is required; other arrays are optional and will default to empty arrays
  if (!Array.isArray(raw.sketches)) return null

  const rawExtrudes = Array.isArray(raw.extrudes) ? raw.extrudes : []
  const rawRevolves = Array.isArray(raw.revolves) ? raw.revolves : []
  const rawLofts = Array.isArray(raw.lofts) ? raw.lofts : []
  const rawSweeps = Array.isArray(raw.sweeps) ? raw.sweeps : []
  const rawShells = Array.isArray(raw.shells) ? raw.shells : []
  const rawPatterns = Array.isArray(raw.patterns) ? raw.patterns : []
  const rawWraps = Array.isArray(raw.wraps) ? raw.wraps : []
  const rawParameters = Array.isArray(raw.parameters) ? raw.parameters : []

  const sketches: Sketch[] = raw.sketches
    .filter((s): s is Sketch => !!s
      && typeof s.id === 'string'
      && isSketchPlanePose(s.plane)
      && Array.isArray(s.elements)
      && s.elements.every(isSketchElement))
    .map((s) => {
      const r = s as Sketch & { color?: unknown; opacity?: unknown; constraints?: unknown }
      const constraints: SketchConstraint[] = Array.isArray(r.constraints)
        ? (r.constraints as unknown[]).filter((c): c is SketchConstraint => {
            if (!c || typeof c !== 'object') return false
            const cc = c as { type?: unknown }
            return cc.type === 'length' || cc.type === 'angle' || cc.type === 'coincident'
              || cc.type === 'parallel' || cc.type === 'perpendicular' || cc.type === 'horizontal' || cc.type === 'vertical'
              || cc.type === 'equal' || cc.type === 'tangent' || cc.type === 'pointOnCircle'
              || cc.type === 'pointOnLine' || cc.type === 'pointOnAxis' || cc.type === 'pointAtOrigin'
          })
        : []
      return {
        id: s.id,
        plane: {
          rotation: [s.plane.rotation[0], s.plane.rotation[1], s.plane.rotation[2]],
          offset: s.plane.offset,
        },
        elements: s.elements,
        ...(Array.isArray((s as Sketch).texts) ? { texts: ((s as Sketch).texts ?? []).filter(isSketchTextItem) } : {}),
        ...(constraints.length > 0 ? { constraints } : {}),
        ...(typeof r.name === 'string' ? { name: r.name } : {}),
        ...(typeof r.color === 'string' ? { color: r.color } : {}),
        ...(typeof r.opacity === 'number' && Number.isFinite(r.opacity) ? { opacity: r.opacity } : {}),
        ...(r.visible === false ? { visible: false } : {}),
      }
    })

  const validSketchIds = new Set(sketches.map((s) => s.id))
  const extrudes: ExtrudeFeature[] = rawExtrudes
    .filter((e): e is ExtrudeFeature => !!e
      && typeof e.id === 'string'
      && typeof e.sketchId === 'string'
      && (e.operation === 'add' || e.operation === 'cut')
      && typeof e.depth === 'number'
      && Number.isFinite(e.depth)
      && validSketchIds.has(e.sketchId))
    .map((e) => {
      const rawE = e as ExtrudeFeature & { direction?: unknown; color?: unknown; opacity?: unknown }
      const dir = Array.isArray(rawE.direction)
        && rawE.direction.length === 3
        && rawE.direction.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? rawE.direction as [number, number, number]
        : undefined
      return {
        id: e.id, sketchId: e.sketchId, operation: e.operation, depth: e.depth,
        ...(dir ? { direction: dir } : {}),
        ...(rawE.symmetric === true ? { symmetric: true } : {}),
        ...(typeof rawE.color === 'string' ? { color: rawE.color } : {}),
        ...(typeof rawE.opacity === 'number' && Number.isFinite(rawE.opacity) ? { opacity: rawE.opacity } : {}),
        ...(rawE.visible === false ? { visible: false } : {}),
      }
    })

  const revolves: RevolveFeature[] = Array.isArray(rawRevolves)
    ? rawRevolves
        .filter((r): r is RevolveFeature => !!r
          && typeof r.id === 'string'
          && typeof r.sketchId === 'string'
          && (r.axisType === 'x' || r.axisType === 'y' || r.axisType === 'z' || r.axisType === 'element')
          && typeof r.angle === 'number'
          && Number.isFinite(r.angle)
          && validSketchIds.has(r.sketchId))
        .map((r) => {
          const rawR = r as RevolveFeature & { color?: unknown; opacity?: unknown }
          return {
            id: r.id, sketchId: r.sketchId, axisType: r.axisType, angle: r.angle,
            ...(rawR.operation === 'cut' ? { operation: 'cut' as const } : {}),
            ...(r.axisType === 'element' && typeof r.axisElementId === 'string' ? { axisElementId: r.axisElementId } : {}),
            ...(typeof rawR.color === 'string' ? { color: rawR.color } : {}),
            ...(typeof rawR.opacity === 'number' && Number.isFinite(rawR.opacity) ? { opacity: rawR.opacity } : {}),
            ...(rawR.visible === false ? { visible: false } : {}),
          }
        })
    : []

  const lofts: LoftFeature[] = Array.isArray(rawLofts)
    ? rawLofts
        .filter((l): l is LoftFeature => !!l
          && typeof l.id === 'string'
          && typeof l.sketchId1 === 'string'
          && typeof l.sketchId2 === 'string'
          && (l.operation === 'add' || l.operation === 'cut')
          && validSketchIds.has(l.sketchId1)
          && validSketchIds.has(l.sketchId2)
          && l.sketchId1 !== l.sketchId2)
        .map((l) => {
          const rawL = l as LoftFeature & { color?: unknown; opacity?: unknown }
          return {
            id: l.id,
            sketchId1: l.sketchId1,
            sketchId2: l.sketchId2,
            operation: l.operation,
            ...(typeof rawL.color === 'string' ? { color: rawL.color } : {}),
            ...(typeof rawL.opacity === 'number' && Number.isFinite(rawL.opacity) ? { opacity: rawL.opacity } : {}),
            ...(rawL.visible === false ? { visible: false } : {}),
          }
        })
    : []

  const sweeps: SweepFeature[] = Array.isArray(rawSweeps)
    ? rawSweeps
        .filter((sw): sw is SweepFeature => !!sw
          && typeof sw.id === 'string'
          && typeof sw.profileSketchId === 'string'
          && typeof sw.pathSketchId === 'string'
          && (sw.operation === 'add' || sw.operation === 'cut')
          && validSketchIds.has(sw.profileSketchId)
          && validSketchIds.has(sw.pathSketchId)
          && sw.profileSketchId !== sw.pathSketchId)
        .map((sw) => {
          const rawSw = sw as SweepFeature & { color?: unknown; opacity?: unknown }
          return {
            id: sw.id,
            profileSketchId: sw.profileSketchId,
            pathSketchId: sw.pathSketchId,
            operation: sw.operation,
            ...(typeof rawSw.color === 'string' ? { color: rawSw.color } : {}),
            ...(typeof rawSw.opacity === 'number' && Number.isFinite(rawSw.opacity) ? { opacity: rawSw.opacity } : {}),
            ...(rawSw.visible === false ? { visible: false } : {}),
          }
        })
    : []

  const shells: ShellFeature[] = Array.isArray(rawShells)
    ? rawShells
        .filter((sh): sh is ShellFeature => !!sh
          && typeof sh.id === 'string'
          && typeof sh.sketchId === 'string'
          && typeof sh.thickness === 'number'
          && Number.isFinite(sh.thickness)
          && validSketchIds.has(sh.sketchId))
        .map((sh) => {
          const rawSh = sh as ShellFeature & { color?: unknown; opacity?: unknown }
          return {
            id: sh.id,
            sketchId: sh.sketchId,
            thickness: sh.thickness,
            ...(typeof rawSh.color === 'string' ? { color: rawSh.color } : {}),
            ...(typeof rawSh.opacity === 'number' && Number.isFinite(rawSh.opacity) ? { opacity: rawSh.opacity } : {}),
            ...(rawSh.visible === false ? { visible: false } : {}),
          }
        })
    : []

  const validPatternSources = new Set([
    ...extrudes.map((e) => e.id),
    ...revolves.map((r) => r.id),
    ...lofts.map((l) => l.id),
    ...sweeps.map((sw) => sw.id),
  ])
  const patterns: PatternFeature[] = rawPatterns
    .filter((p): p is PatternFeature => !!p
      && typeof p.id === 'string'
      && typeof p.sourceId === 'string'
      && (p.sourceKind === 'extrude' || p.sourceKind === 'revolve' || p.sourceKind === 'loft' || p.sourceKind === 'sweep')
      && typeof p.count === 'number'
      && Number.isFinite(p.count)
      && p.count >= 2
      && typeof p.angle === 'number'
      && Number.isFinite(p.angle)
      && (p.axis === 'x' || p.axis === 'y' || p.axis === 'z')
      && validPatternSources.has(p.sourceId))
    .map((p) => ({
      id: p.id,
      sourceId: p.sourceId,
      sourceKind: p.sourceKind,
      count: Math.max(2, Math.round(p.count)),
      angle: p.angle,
      axis: p.axis,
      ...(p.visible === false ? { visible: false } : {}),
    }))

  const wraps: WrapFeature[] = rawWraps
    .filter((w): w is WrapFeature => !!w
      && typeof w.id === 'string'
      && typeof w.sketchId === 'string'
      && validSketchIds.has(w.sketchId)
      && typeof w.radius === 'number' && Number.isFinite(w.radius) && w.radius > 0
      && typeof w.depth === 'number' && Number.isFinite(w.depth) && w.depth > 0
      && (w.operation === 'add' || w.operation === 'cut'))
    .map((w) => {
      const raw = w as WrapFeature
      const axis = raw.axis === 'x' || raw.axis === 'y' || raw.axis === 'z' || raw.axis === 'element' ? raw.axis : 'z'
      const origin = Array.isArray(raw.origin)
        && raw.origin.length === 3
        && raw.origin.every((n) => typeof n === 'number' && Number.isFinite(n))
        ? raw.origin as [number, number, number]
        : [0, 0, 0] as [number, number, number]
      return {
        id: raw.id,
        sketchId: raw.sketchId,
        radius: raw.radius,
        depth: raw.depth,
        operation: raw.operation,
        axis,
        origin,
        offset: typeof raw.offset === 'number' && Number.isFinite(raw.offset) ? raw.offset : 0,
        angle: typeof raw.angle === 'number' && Number.isFinite(raw.angle) ? raw.angle : 0,
        ...(axis === 'element' && typeof raw.axisElementId === 'string' ? { axisElementId: raw.axisElementId } : {}),
        ...(axis === 'element' && typeof raw.axisSketchId === 'string' ? { axisSketchId: raw.axisSketchId } : {}),
        ...(raw.visible === false ? { visible: false } : {}),
      }
    })

  const parameters: Parameter[] = Array.isArray(rawParameters)
    ? (rawParameters as unknown[]).filter((p): p is Parameter =>
        !!p && typeof p === 'object'
        && typeof (p as Parameter).id === 'string'
        && typeof (p as Parameter).name === 'string'
        && typeof (p as Parameter).value === 'number'
        && Number.isFinite((p as Parameter).value))
    : []

  const name = typeof raw.name === 'string' && raw.name.trim().length > 0
    ? raw.name.trim()
    : undefined

  return { sketches, extrudes, revolves, lofts, sweeps, shells, patterns, wraps, parameters, ...(name ? { name } : {}) }
}

export interface ModelState {
  mode: AppMode
  activePlane: SketchPlanePose | null
  hoveredPlane: PlaneId | null
  newSketchArmed: boolean
  activeTool: SketchTool | null
  constructionMode: boolean
  snapToGrid: boolean
  snapToOtherPlanes: boolean
  snapToObjects: boolean
  sketchElements: SketchElement[]
  sketchTexts: SketchTextItem[]
  activeSketchTextId: string | null
  sketchConstraints: SketchConstraint[]   // constraints for current working sketch
  sketches: Sketch[]
  extrudes: ExtrudeFeature[]
  revolves: RevolveFeature[]
  lofts: LoftFeature[]
  sweeps: SweepFeature[]
  shells: ShellFeature[]
  patterns: PatternFeature[]
  wraps: WrapFeature[]
  parameters: Parameter[]
  sketchText: string
  sketchTextHeightMm: number
  sketchTextAngleDeg: number
  sketchFontId: string
  sketchFonts: Array<{ id: string; label: string }>
  sketchPolygonSides: number
  sketchPolygonRadiusMm: number
  sketchCircleRadiusMm: number
  selectedElementId: string | null
  selectedElementId2: string | null       // second selection for angle constraint
  selectedElementIds: string[]            // full multi-select set (slot1==[0], slot2==[1])
  selectedPointRefs: PointRef[]           // selected endpoints/centers for coincidence
  isDraggingPoint: boolean
  highlightElementIds: string[]
  showSketchNavigator: boolean
  hideOtherSketches: boolean
  showSketches: boolean
  showSolids: boolean
  hoveredFeatureId: string | null
  editingSketchId: string | null
  editingExtrudeId: string | null
  previewExtrude: ExtrudeFeature | null
  previewPlane: SketchPlanePose | null
  sketchViewResetCounter: number
  // element name counters and toggle
  lineCounter: number
  rectCounter: number
  circleCounter: number
  arcCounter: number
  showElementNames: boolean
  documentName: string
  solverDebugEnabled: boolean
  solverDebugLog: SolverDebugLog | null
  canUndo: boolean
  canRedo: boolean

  setHoveredPlane: (plane: PlaneId | null) => void
  setActiveTool: (tool: SketchTool | null) => void
  setPreviewPlane: (plane: SketchPlanePose | null) => void
  setActivePlane: (plane: SketchPlanePose | null) => void
  setConstructionMode: (on: boolean) => void
  setSnapToGrid: (on: boolean) => void
  setSnapToOtherPlanes: (on: boolean) => void
  setSnapToObjects: (on: boolean) => void
  selectElement: (id: string | null) => void
  selectElement2: (id: string | null) => void
  toggleElementSelection: (id: string) => void
  selectElements: (ids: string[]) => void
  selectPoint: (ref: PointRef) => void
  togglePointSelection: (ref: PointRef) => void
  setIsDraggingPoint: (v: boolean) => void
  setHighlightElementIds: (ids: string[]) => void
  resetSketchView: () => void
  setShowSketchNavigator: (v: boolean) => void
  setHideOtherSketches: (v: boolean) => void
  setShowSketches: (v: boolean) => void
  setShowSolids: (v: boolean) => void
  setHoveredFeatureId: (id: string | null) => void
  setShowElementNames: (v: boolean) => void
  setDocumentName: (name: string) => void
  setSolverDebugEnabled: (v: boolean) => void
  commitSolvedSketch: (result: ConstraintSolveResult) => void
  addSketchElement: (el: SketchElement) => void
  addSketchElements: (els: SketchElement[]) => void
  placeSketchText: (item: SketchTextItem) => void
  setActiveSketchTextId: (id: string | null) => void
  setSketchText: (text: string) => void
  setSketchTextHeightMm: (heightMm: number) => void
  setSketchTextAngleDeg: (angleDeg: number) => void
  setSketchFontId: (fontId: string) => void
  addSketchFont: (font: { id: string; label: string }) => void
  setSketchPolygonSides: (sides: number) => void
  setSketchPolygonRadiusMm: (radiusMm: number) => void
  setSketchCircleRadiusMm: (radiusMm: number) => void
  updateSketchElement: (id: string, updates: Partial<SketchElement>) => void
  replaceSketchElements: (elements: SketchElement[]) => void
  deleteSketchElement: (id: string) => void
  cutSketchElement: (id: string, replacements: SketchElement[]) => void
  addSketchConstraint: (c: SketchConstraint) => void
  addSketchConstraintsBatch: (constraints: SketchConstraint[], apply?: boolean) => void
  applyConstraints: (fixedPoints?: Set<string>) => void
  deleteSketchConstraint: (id: string) => void
  addExtrude: (sketchId: string, depth: number, operation?: 'add' | 'cut', direction?: [number, number, number], symmetric?: boolean, id?: string) => string
  updateExtrude: (id: string, depth: number, operation: 'add' | 'cut', direction?: [number, number, number], symmetric?: boolean) => void
  deleteExtrude: (id: string) => void
  setSketchAppearance: (id: string, color: string, opacity: number) => void
  setSketchName: (id: string, name: string) => void
  setSketchVisible: (id: string, visible: boolean) => void
  setExtrudeAppearance: (id: string, color: string, opacity: number) => void
  setExtrudeVisible: (id: string, visible: boolean) => void
  setEditingExtrudeId: (id: string | null) => void
  setPreviewExtrude: (preview: ExtrudeFeature | null) => void
  addRevolve: (sketchId: string, axisType: RevolveAxis, angle: number, axisElementId?: string, id?: string, operation?: 'add' | 'cut') => string
  updateRevolve: (id: string, axisType: RevolveAxis, angle: number, axisElementId?: string, operation?: 'add' | 'cut') => void
  deleteRevolve: (id: string) => void
  setRevolveAppearance: (id: string, color: string, opacity: number) => void
  setRevolveVisible: (id: string, visible: boolean) => void
  addLoft: (sketchId1: string, sketchId2: string, operation?: 'add' | 'cut', id?: string) => string
  deleteLoft: (id: string) => void
  setLoftVisible: (id: string, visible: boolean) => void
  addSweep: (profileSketchId: string, pathSketchId: string, operation?: 'add' | 'cut', id?: string) => string
  deleteSweep: (id: string) => void
  setSweepVisible: (id: string, visible: boolean) => void
  addShell: (sketchId: string, thickness: number, id?: string) => string
  deleteShell: (id: string) => void
  setShellVisible: (id: string, visible: boolean) => void
  addPattern: (sourceId: string, sourceKind: PatternSourceKind, count: number, angle?: number, axis?: PatternAxis, id?: string) => string
  deletePattern: (id: string) => void
  setPatternVisible: (id: string, visible: boolean) => void
  addWrap: (sketchId: string, radius: number, depth: number, operation?: 'add' | 'cut', placement?: WrapPlacement, id?: string) => string
  updateWrap: (id: string, radius: number, depth: number, operation: 'add' | 'cut', placement?: WrapPlacement) => void
  deleteWrap: (id: string) => void
  setWrapVisible: (id: string, visible: boolean) => void
  addParameter: (name: string, value: number, id?: string) => string
  updateParameter: (id: string, name: string, value: number) => void
  deleteParameter: (id: string) => void
  armNewSketch: () => void
  cancelNewSketch: () => void
  startNewSketch: (plane: PlaneId | SketchPlanePose, offset?: number) => void
  editSketch: (sketchId: string) => void
  exitSketch: () => string | null
  loadModel: (data: unknown, fallbackName?: string) => boolean
  undo: () => void
  redo: () => void
}

export const useModelStore = create<ModelState>((set, get) => ({
  mode: 'view',
  activePlane: null,
  hoveredPlane: null,
  newSketchArmed: false,
  activeTool: 'select',
  constructionMode: false,
  snapToGrid: false,
  snapToOtherPlanes: false,
  snapToObjects: true,
  sketchElements: [],
  sketchTexts: [],
  activeSketchTextId: null,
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
  sketchText: 'Merry',
  sketchTextHeightMm: 8,
  sketchTextAngleDeg: 0,
  sketchFontId: 'liberation-sans',
  sketchFonts: [
    { id: 'liberation-sans', label: 'Liberation Sans' },
    { id: 'liberation-serif', label: 'Liberation Serif' },
    { id: 'liberation-mono', label: 'Liberation Mono' },
  ],
  sketchPolygonSides: 12,
  sketchPolygonRadiusMm: 0,
  sketchCircleRadiusMm: 0,
  selectedElementId: null,
  selectedElementId2: null,
  selectedElementIds: [],
  selectedPointRefs: [],
  isDraggingPoint: false,
  highlightElementIds: [],
  showSketchNavigator: false,
  hideOtherSketches: true,
  showSketches: true,
  showSolids: true,
  hoveredFeatureId: null,
  editingSketchId: null,
  editingExtrudeId: null,
  previewExtrude: null,
  previewPlane: null,
  sketchViewResetCounter: 0,
  lineCounter: 0,
  rectCounter: 0,
  circleCounter: 0,
  arcCounter: 0,
  showElementNames: false,
  documentName: 'Untitled',
  solverDebugEnabled: false,
  solverDebugLog: null,
  canUndo: false,
  canRedo: false,

  setHoveredPlane: (hoveredPlane) => set({ hoveredPlane }),
  setActiveTool: (activeTool) => set({ activeTool, selectedElementId: null, selectedElementId2: null, selectedElementIds: [], selectedPointRefs: [], activeSketchTextId: null }),
  setConstructionMode: (constructionMode) => set({ constructionMode }),
  setSnapToGrid: (snapToGrid) => set({ snapToGrid }),
  setSnapToOtherPlanes: (snapToOtherPlanes) => set({ snapToOtherPlanes }),
  setSnapToObjects: (snapToObjects) => set({ snapToObjects }),
  selectElement: (id) => set((s) => {
    if (!id) {
      return { selectedElementId: null, selectedElementId2: null, selectedElementIds: [], selectedPointRefs: [], highlightElementIds: [], activeSketchTextId: null }
    }
    const el = s.sketchElements.find((item) => item.id === id)
    const textId = el?.type === 'line' ? el.textId : undefined
    if (textId) {
      const ids = textLineIds(s.sketchElements, textId)
      const text = s.sketchTexts.find((item) => item.id === textId)
      return {
        selectedElementId: ids[0] ?? id,
        selectedElementId2: null,
        selectedElementIds: ids,
        selectedPointRefs: [],
        highlightElementIds: [],
        activeSketchTextId: textId,
        ...(text ? {
          sketchText: text.text,
          sketchTextHeightMm: text.height * SCENE_TO_MM,
          sketchTextAngleDeg: text.angleDeg,
          sketchFontId: text.fontId,
        } : {}),
      }
    }
    return { selectedElementId: id, selectedElementId2: null, selectedElementIds: [id], selectedPointRefs: [], highlightElementIds: [], activeSketchTextId: null }
  }),
  selectElement2: (id) => set((s) => ({
    selectedElementId2: id,
    selectedElementIds: id
      ? s.selectedElementIds.includes(id) ? s.selectedElementIds : [...s.selectedElementIds.slice(0, 1), id]
      : s.selectedElementIds.slice(0, 1),
  })),
  toggleElementSelection: (id) => set((s) => {
    const already = s.selectedElementIds.includes(id)
    const next = already ? s.selectedElementIds.filter((x) => x !== id) : [...s.selectedElementIds, id]
    return {
      selectedElementIds: next,
      selectedElementId:  next[0] ?? null,
      selectedElementId2: next[1] ?? null,
      selectedPointRefs: already
        ? s.selectedPointRefs.filter((p) => p.elementId !== id)
        : s.selectedPointRefs,
    }
  }),
  selectElements: (ids) => set({
    selectedElementIds: ids,
    selectedElementId:  ids[0] ?? null,
    selectedElementId2: ids[1] ?? null,
    selectedPointRefs: [],
    highlightElementIds: [],
  }),
  selectPoint: (ref) => set({
    selectedPointRefs: [ref],
    selectedElementIds: [],
    selectedElementId: null,
    selectedElementId2: null,
    highlightElementIds: [],
  }),
  togglePointSelection: (ref) => set((s) => {
    const exists = s.selectedPointRefs.some((p) => p.elementId === ref.elementId && p.which === ref.which)
    let points = exists
      ? s.selectedPointRefs.filter((p) => !(p.elementId === ref.elementId && p.which === ref.which))
      : [...s.selectedPointRefs, ref]
    if (points.length > 2) points = points.slice(-2)
    const pointElementIds = new Set(points.map((p) => p.elementId))
    const ids = s.selectedElementIds.filter((id) => !pointElementIds.has(id))
    return {
      selectedPointRefs: points,
      selectedElementIds: ids,
      selectedElementId: ids[0] ?? null,
      selectedElementId2: ids[1] ?? null,
    }
  }),
  setIsDraggingPoint: (isDraggingPoint) => set({ isDraggingPoint }),
  setHighlightElementIds: (highlightElementIds) => set({ highlightElementIds }),
  addSketchConstraintsBatch: (constraints, apply = true) => set((s) => {
    // Filter out constraints that are equivalent to existing ones
    const newConstraints = constraints.filter((c) => {
      return !s.sketchConstraints.some((existing) => constraintsEquivalent(existing, c))
    })

    const sketchConstraints = [...s.sketchConstraints, ...newConstraints]
    if (!apply) return { sketchConstraints }
    const result = solveConstraintsDetailed(s.sketchElements, sketchConstraints, new Set())
    return {
      sketchConstraints,
      sketchElements: result.elements,
      ...(s.solverDebugEnabled ? { solverDebugLog: result.debug } : {}),
    }
  }),
  applyConstraints: (fixedPoints) => set((s) => {
    const result = solveConstraintsDetailed(s.sketchElements, s.sketchConstraints, fixedPoints ?? new Set())
    return {
      sketchElements: result.elements,
      ...(s.solverDebugEnabled ? { solverDebugLog: result.debug } : {}),
    }
  }),
  resetSketchView: () => set((s) => ({ sketchViewResetCounter: s.sketchViewResetCounter + 1 })),
  setShowSketchNavigator: (showSketchNavigator) => set({ showSketchNavigator }),
  setHideOtherSketches: (hideOtherSketches) => set({ hideOtherSketches }),
  setShowSketches: (showSketches) => set({ showSketches }),
  setShowSolids: (showSolids) => set({ showSolids }),
  setHoveredFeatureId: (hoveredFeatureId) => set({ hoveredFeatureId }),
  setShowElementNames: (showElementNames) => set({ showElementNames }),
  setDocumentName: (documentName) => set({ documentName }),
  setSolverDebugEnabled: (solverDebugEnabled) => {
    set({ solverDebugEnabled })
    if (solverDebugEnabled) get().applyConstraints()
  },
  commitSolvedSketch: (result) => set((s) => ({
    sketchElements: result.elements,
    ...(s.solverDebugEnabled ? { solverDebugLog: result.debug } : {}),
  })),

  addSketchElement: (el) => set((s) => {
    // assign a friendly name if not present
    let name = el.name
    if (!name) {
      if (el.type === 'line') { name = `Line${s.lineCounter + 1}` }
      else if (el.type === 'rect') { name = `Rect${s.rectCounter + 1}` }
      else if (el.type === 'circle') { name = `Circle${s.circleCounter + 1}` }
      else if (el.type === 'arc') { name = `Arc${s.arcCounter + 1}` }
    }
    const nextEl = { ...el, ...(name ? { name } : {}) }
    return {
      sketchElements: [...s.sketchElements, nextEl],
      lineCounter: el.type === 'line' ? s.lineCounter + 1 : s.lineCounter,
      rectCounter: el.type === 'rect' ? s.rectCounter + 1 : s.rectCounter,
      circleCounter: el.type === 'circle' ? s.circleCounter + 1 : s.circleCounter,
      arcCounter: el.type === 'arc' ? s.arcCounter + 1 : s.arcCounter,
    }
  }),

  addSketchElements: (els) => set((s) => {
    let lineCounter = s.lineCounter
    let rectCounter = s.rectCounter
    let circleCounter = s.circleCounter
    let arcCounter = s.arcCounter
    const named = els.map((el) => {
      let name = el.name
      if (!name) {
        if (el.type === 'line') { lineCounter += 1; name = `Line${lineCounter}` }
        else if (el.type === 'rect') { rectCounter += 1; name = `Rect${rectCounter}` }
        else if (el.type === 'circle') { circleCounter += 1; name = `Circle${circleCounter}` }
        else if (el.type === 'arc') { arcCounter += 1; name = `Arc${arcCounter}` }
      }
      return { ...el, ...(name ? { name } : {}) }
    })
    return {
      sketchElements: [...s.sketchElements, ...named],
      lineCounter, rectCounter, circleCounter, arcCounter,
    }
  }),

  placeSketchText: (item) => set((s) => {
    const named = namedTextLines(sketchTextLines(item), s.lineCounter)
    const ids = named.lines.map((line) => line.id)
    return {
      sketchTexts: [...s.sketchTexts.filter((text) => text.id !== item.id), item],
      sketchElements: [...s.sketchElements.filter((el) => !(el.type === 'line' && el.textId === item.id)), ...named.lines],
      lineCounter: named.lineCounter,
      activeSketchTextId: item.id,
      selectedElementId: ids[0] ?? null,
      selectedElementId2: null,
      selectedElementIds: ids,
      selectedPointRefs: [],
    }
  }),
  setActiveSketchTextId: (activeSketchTextId) => set({ activeSketchTextId }),
  setSketchText: (sketchText) => set((s) => {
    if (!s.activeSketchTextId) return { sketchText }
    const current = s.sketchTexts.find((item) => item.id === s.activeSketchTextId)
    if (!current) return { sketchText, activeSketchTextId: null }
    const item = { ...current, text: sketchText }
    const next = replaceTextOutlines(s.sketchElements, item, s.lineCounter)
    const ids = textLineIds(next.elements, item.id)
    return {
      sketchText,
      sketchTexts: s.sketchTexts.map((text) => text.id === item.id ? item : text),
      sketchElements: next.elements,
      lineCounter: next.lineCounter,
      selectedElementId: ids[0] ?? null,
      selectedElementIds: ids,
    }
  }),
  setSketchTextHeightMm: (sketchTextHeightMm) => set((s) => {
    if (!s.activeSketchTextId) return { sketchTextHeightMm }
    const current = s.sketchTexts.find((item) => item.id === s.activeSketchTextId)
    if (!current) return { sketchTextHeightMm, activeSketchTextId: null }
    const item = { ...current, height: Math.max(sketchTextHeightMm, 0.5) / SCENE_TO_MM }
    const next = replaceTextOutlines(s.sketchElements, item, s.lineCounter)
    const ids = textLineIds(next.elements, item.id)
    return {
      sketchTextHeightMm,
      sketchTexts: s.sketchTexts.map((text) => text.id === item.id ? item : text),
      sketchElements: next.elements,
      lineCounter: next.lineCounter,
      selectedElementId: ids[0] ?? null,
      selectedElementIds: ids,
    }
  }),
  setSketchTextAngleDeg: (sketchTextAngleDeg) => set((s) => {
    if (!s.activeSketchTextId) return { sketchTextAngleDeg }
    const current = s.sketchTexts.find((item) => item.id === s.activeSketchTextId)
    if (!current) return { sketchTextAngleDeg, activeSketchTextId: null }
    const item = { ...current, angleDeg: sketchTextAngleDeg }
    const next = replaceTextOutlines(s.sketchElements, item, s.lineCounter)
    const ids = textLineIds(next.elements, item.id)
    return {
      sketchTextAngleDeg,
      sketchTexts: s.sketchTexts.map((text) => text.id === item.id ? item : text),
      sketchElements: next.elements,
      lineCounter: next.lineCounter,
      selectedElementId: ids[0] ?? null,
      selectedElementIds: ids,
    }
  }),
  setSketchFontId: (sketchFontId) => set((s) => {
    if (!s.activeSketchTextId) return { sketchFontId }
    const current = s.sketchTexts.find((item) => item.id === s.activeSketchTextId)
    if (!current) return { sketchFontId, activeSketchTextId: null }
    const item = { ...current, fontId: sketchFontId }
    const next = replaceTextOutlines(s.sketchElements, item, s.lineCounter)
    const ids = textLineIds(next.elements, item.id)
    return {
      sketchFontId,
      sketchTexts: s.sketchTexts.map((text) => text.id === item.id ? item : text),
      sketchElements: next.elements,
      lineCounter: next.lineCounter,
      selectedElementId: ids[0] ?? null,
      selectedElementIds: ids,
    }
  }),
  addSketchFont: (font) => set((s) => {
    const sketchFonts = s.sketchFonts.some((item) => item.id === font.id) ? s.sketchFonts : [...s.sketchFonts, font]
    if (!s.activeSketchTextId) return { sketchFonts, sketchFontId: font.id }
    const current = s.sketchTexts.find((item) => item.id === s.activeSketchTextId)
    if (!current) return { sketchFonts, sketchFontId: font.id, activeSketchTextId: null }
    const item = { ...current, fontId: font.id }
    const next = replaceTextOutlines(s.sketchElements, item, s.lineCounter)
    const ids = textLineIds(next.elements, item.id)
    return {
      sketchFonts,
      sketchFontId: font.id,
      sketchTexts: s.sketchTexts.map((text) => text.id === item.id ? item : text),
      sketchElements: next.elements,
      lineCounter: next.lineCounter,
      selectedElementId: ids[0] ?? null,
      selectedElementIds: ids,
    }
  }),
  setSketchPolygonSides: (sides) => set({ sketchPolygonSides: Math.max(3, Math.min(64, Math.round(sides) || 12)) }),
  setSketchPolygonRadiusMm: (radiusMm) => set({ sketchPolygonRadiusMm: Math.max(0, radiusMm) }),
  setSketchCircleRadiusMm: (radiusMm) => set({ sketchCircleRadiusMm: Math.max(0, radiusMm) }),

  updateSketchElement: (id, updates) =>
    set((s) => ({
      sketchElements: s.sketchElements.map((el) => el.id === id ? { ...el, ...updates } as SketchElement : el),
    })),

  replaceSketchElements: (elements) => set({ sketchElements: elements }),

  // Only touches the live `sketchElements` scratch state (like addSketchElement/
  // updateSketchElement/cutSketchElement) â€” `sketches[]` is just a snapshot,
  // synced from `sketchElements` on exitSketch. Mutating `sketches[]` here too
  // (as this used to) would race with that snapshot: if this was the sketch's
  // last element, the sketch got dropped from `sketches[]` immediately, even
  // mid-edit â€” so exitSketch's lookup by id later found nothing to update and
  // silently discarded the sketch, along with anything drawn afterward.
  deleteSketchElement: (id) =>
    set((s) => {
      const target = s.sketchElements.find((el) => el.id === id)
      const textId = target?.type === 'line' ? target.textId : undefined
      const removedIds = new Set(textId ? textLineIds(s.sketchElements, textId) : [id])
      return {
        selectedElementId: null,
        selectedElementId2: null,
        selectedElementIds: [],
        selectedPointRefs: [],
        activeSketchTextId: textId && s.activeSketchTextId === textId ? null : s.activeSketchTextId,
        sketchTexts: textId ? s.sketchTexts.filter((item) => item.id !== textId) : s.sketchTexts,
        sketchElements: s.sketchElements.filter((el) => !removedIds.has(el.id)),
        sketchConstraints: s.sketchConstraints.filter((constraint) => !constraintElementIds(constraint).some((cid) => removedIds.has(cid))),
      }
    }),

  cutSketchElement: (id, replacements) =>
    set((s) => {
      const original = s.sketchElements.find((el) => el.id === id)
      const textId = original?.type === 'line' ? original.textId : undefined
      const dissolved = textId ? dissolveTextIds(s.sketchElements, new Set([textId])) : s.sketchElements
      return {
        sketchTexts: textId ? s.sketchTexts.filter((item) => item.id !== textId) : s.sketchTexts,
        activeSketchTextId: textId && s.activeSketchTextId === textId ? null : s.activeSketchTextId,
        sketchElements: [...dissolved.filter((el) => el.id !== id), ...replacements],
        // Re-point constraints at whichever replacement piece preserves the
        // same point (e.g. a circle's center survives unchanged on every kept
        // arc) instead of just dropping them â€” see remapConstraintsAfterRemoval.
        sketchConstraints: original
          ? remapConstraintsAfterRemoval(s.sketchConstraints, id, original, replacements)
          : s.sketchConstraints.filter((constraint) => !constraintElementIds(constraint).includes(id)),
      }
    }),

  addSketchConstraint: (c) => set((s) => {
    const exists = s.sketchConstraints.some((existing) => constraintsEquivalent(existing, c))
    if (exists) return s
    return { sketchConstraints: [...s.sketchConstraints, c] }
  }),

  deleteSketchConstraint: (id) =>
    set((s) => ({ sketchConstraints: s.sketchConstraints.filter((c) => c.id !== id) })),

  addExtrude: (sketchId, depth, operation = 'add', direction, symmetric, id = crypto.randomUUID()) => {
    set((s) => ({
      extrudes: [...s.extrudes, { id, sketchId, operation, depth, ...(direction ? { direction } : {}), ...(symmetric ? { symmetric } : {}) }],
    }))
    return id
  },

  updateExtrude: (id, depth, operation, direction, symmetric) =>
    set((s) => ({
      extrudes: s.extrudes.map((e) =>
        e.id === id
          ? { ...e, operation, depth, ...(direction ? { direction } : { direction: undefined }), ...(symmetric ? { symmetric: true } : { symmetric: undefined }) }
          : e
      ),
    })),

  deleteExtrude: (id) =>
    set((s) => ({
      extrudes: s.extrudes.filter((e) => e.id !== id),
      patterns: s.patterns.filter((p) => p.sourceId !== id),
      editingExtrudeId: s.editingExtrudeId === id ? null : s.editingExtrudeId,
      previewExtrude: s.previewExtrude?.id === id ? null : s.previewExtrude,
    })),

  setSketchAppearance: (id, color, opacity) =>
    set((s) => ({ sketches: s.sketches.map((sk) => sk.id === id ? { ...sk, color, opacity } : sk) })),

  setSketchName: (id, name) =>
    set((s) => ({ sketches: s.sketches.map((sk) => sk.id === id ? { ...sk, name } : sk) })),

  setSketchVisible: (id, visible) =>
    set((s) => ({ sketches: s.sketches.map((sk) => sk.id === id ? { ...sk, visible } : sk) })),

  setExtrudeAppearance: (id, color, opacity) =>
    set((s) => ({ extrudes: s.extrudes.map((e) => e.id === id ? { ...e, color, opacity } : e) })),

  setExtrudeVisible: (id, visible) =>
    set((s) => ({ extrudes: s.extrudes.map((e) => e.id === id ? { ...e, visible } : e) })),

  setEditingExtrudeId: (editingExtrudeId) => set({ editingExtrudeId }),

  setPreviewExtrude: (previewExtrude) => set({ previewExtrude }),
  setPreviewPlane: (previewPlane) => set({ previewPlane }),
  setActivePlane: (plane) => set({ activePlane: plane }),

  addRevolve: (sketchId, axisType, angle, axisElementId, id = crypto.randomUUID(), operation = 'add') => {
    set((s) => ({
      revolves: [...s.revolves, {
        id, sketchId, axisType, angle,
        ...(operation === 'cut' ? { operation: 'cut' as const } : {}),
        ...(axisType === 'element' && axisElementId ? { axisElementId } : {}),
      }],
    }))
    return id
  },

  updateRevolve: (id, axisType, angle, axisElementId, operation) =>
    set((s) => ({
      revolves: s.revolves.map((r) =>
        r.id === id
          ? {
              ...r,
              axisType,
              angle,
              ...(operation === 'cut' ? { operation: 'cut' as const } : { operation: undefined }),
              ...(axisType === 'element' && axisElementId ? { axisElementId } : { axisElementId: undefined }),
            }
          : r
      ),
    })),

  deleteRevolve: (id) =>
    set((s) => ({
      revolves: s.revolves.filter((r) => r.id !== id),
      patterns: s.patterns.filter((p) => p.sourceId !== id),
    })),

  setRevolveAppearance: (id, color, opacity) =>
    set((s) => ({ revolves: s.revolves.map((r) => r.id === id ? { ...r, color, opacity } : r) })),

  setRevolveVisible: (id, visible) =>
    set((s) => ({ revolves: s.revolves.map((r) => r.id === id ? { ...r, visible } : r) })),

  addLoft: (sketchId1, sketchId2, operation = 'add', id = crypto.randomUUID()) => {
    set((s) => ({
      lofts: [...s.lofts, { id, sketchId1, sketchId2, operation }],
    }))
    return id
  },

  deleteLoft: (id) =>
    set((s) => ({
      lofts: s.lofts.filter((l) => l.id !== id),
      patterns: s.patterns.filter((p) => p.sourceId !== id),
    })),

  setLoftVisible: (id, visible) =>
    set((s) => ({ lofts: s.lofts.map((l) => l.id === id ? { ...l, visible } : l) })),

  addSweep: (profileSketchId, pathSketchId, operation = 'add', id = crypto.randomUUID()) => {
    set((s) => ({
      sweeps: [...s.sweeps, { id, profileSketchId, pathSketchId, operation }],
    }))
    return id
  },

  deleteSweep: (id) =>
    set((s) => ({
      sweeps: s.sweeps.filter((sw) => sw.id !== id),
      patterns: s.patterns.filter((p) => p.sourceId !== id),
    })),

  setSweepVisible: (id, visible) =>
    set((s) => ({ sweeps: s.sweeps.map((sw) => sw.id === id ? { ...sw, visible } : sw) })),

  addShell: (sketchId, thickness, id = crypto.randomUUID()) => {
    set((s) => ({
      shells: [...s.shells, { id, sketchId, thickness }],
    }))
    return id
  },

  deleteShell: (id) =>
    set((s) => ({ shells: s.shells.filter((sh) => sh.id !== id) })),

  setShellVisible: (id, visible) =>
    set((s) => ({ shells: s.shells.map((sh) => sh.id === id ? { ...sh, visible } : sh) })),

  addPattern: (sourceId, sourceKind, count, angle = 360, axis = 'z', id = crypto.randomUUID()) => {
    set((s) => ({
      patterns: [...s.patterns, {
        id, sourceId, sourceKind,
        count: Math.max(2, Math.round(count)),
        angle,
        axis,
      }],
    }))
    return id
  },

  deletePattern: (id) =>
    set((s) => ({ patterns: s.patterns.filter((p) => p.id !== id) })),

  setPatternVisible: (id, visible) =>
    set((s) => ({ patterns: s.patterns.map((p) => p.id === id ? { ...p, visible } : p) })),

  addWrap: (sketchId, radius, depth, operation = 'cut', placement = {}, id = crypto.randomUUID()) => {
    const axis = placement.axis ?? 'z'
    set((s) => ({
      wraps: [...s.wraps, {
        id,
        sketchId,
        radius,
        depth,
        operation,
        axis,
        origin: placement.origin ?? [0, 0, 0],
        offset: placement.offset ?? 0,
        angle: placement.angle ?? 0,
        ...(axis === 'element' && placement.axisElementId ? { axisElementId: placement.axisElementId } : {}),
        ...(axis === 'element' && placement.axisSketchId ? { axisSketchId: placement.axisSketchId } : {}),
      }],
    }))
    return id
  },

  updateWrap: (id, radius, depth, operation, placement = {}) =>
    set((s) => ({
      wraps: s.wraps.map((w) => {
        if (w.id !== id) return w
        const axis = placement.axis ?? w.axis ?? 'z'
        const next: WrapFeature = {
          ...w,
          radius,
          depth,
          operation,
          axis,
          origin: placement.origin ?? w.origin ?? [0, 0, 0],
          offset: placement.offset ?? w.offset ?? 0,
          angle: placement.angle ?? w.angle ?? 0,
        }
        if (axis === 'element') {
          const axisElementId = placement.axisElementId ?? w.axisElementId
          const axisSketchId = placement.axisSketchId ?? w.axisSketchId
          if (axisElementId) next.axisElementId = axisElementId
          else delete next.axisElementId
          if (axisSketchId) next.axisSketchId = axisSketchId
          else delete next.axisSketchId
        } else {
          delete next.axisElementId
          delete next.axisSketchId
        }
        return next
      }),
    })),

  deleteWrap: (id) =>
    set((s) => ({ wraps: s.wraps.filter((w) => w.id !== id) })),

  setWrapVisible: (id, visible) =>
    set((s) => ({ wraps: s.wraps.map((w) => w.id === id ? { ...w, visible } : w) })),

  addParameter: (name, value, id = crypto.randomUUID()) => {
    set((s) => ({ parameters: [...s.parameters, { id, name, value }] }))
    return id
  },

  updateParameter: (id, name, value) =>
    set((s) => {
      const parameters = s.parameters.map((p) => p.id === id ? { ...p, name, value } : p)
      const sketchElements = reapplyParametricConstraints(s.sketchElements, s.sketchConstraints, parameters)
      const sketches = s.sketches.map((sk) => ({
        ...sk,
        elements: reapplyParametricConstraints(sk.elements, sk.constraints ?? [], parameters),
      }))
      return { parameters, sketchElements, sketches }
    }),

  deleteParameter: (id) =>
    set((s) => ({ parameters: s.parameters.filter((p) => p.id !== id) })),

  armNewSketch: () =>
    set((s) => (s.mode === 'view' ? { newSketchArmed: true } : s)),

  cancelNewSketch: () => set({ newSketchArmed: false, previewPlane: null }),

  startNewSketch: (plane, offset = 0) => {
    const pose = typeof plane === 'string' ? presetPlanePose(plane, offset) : plane
    set({
      mode: 'sketch',
      activePlane: pose,
      previewPlane: null,
      newSketchArmed: false,
      activeTool: 'select',
      sketchTextAngleDeg: defaultSketchTextAngleDeg(pose),
      constructionMode: false,
      sketchElements: [],
      sketchTexts: [],
      activeSketchTextId: null,
      sketchConstraints: [],
      selectedElementId: null,
      selectedElementId2: null,
      selectedElementIds: [],
      selectedPointRefs: [],
      highlightElementIds: [],
      editingSketchId: null,
    })
  },

  editSketch: (sketchId) =>
    set((s) => {
      const target = s.sketches.find((sk) => sk.id === sketchId)
      if (!target) return s
      return {
        mode: 'sketch',
        activePlane: target.plane,
        newSketchArmed: false,
        activeTool: 'select',
        constructionMode: false,
        sketchTextAngleDeg: defaultSketchTextAngleDeg(target.plane),
        sketchElements: target.elements,
        sketchTexts: target.texts ?? [],
        activeSketchTextId: null,
        sketchConstraints: target.constraints ?? [],
        selectedElementId: null,
        selectedElementId2: null,
        selectedElementIds: [],
        selectedPointRefs: [],
        highlightElementIds: [],
        editingSketchId: target.id,
      }
    }),

  exitSketch: () => {
    let newSketchId: string | null = null
    set((s) => {
      let sketches = s.sketches
      let droppedSketchId: string | null = null
      if (s.activePlane && s.sketchElements.length > 0) {
        const constraints = s.sketchConstraints.length > 0 ? s.sketchConstraints : undefined
        const texts = s.sketchTexts.length > 0 ? s.sketchTexts : undefined
        if (s.editingSketchId) {
          newSketchId = s.editingSketchId
          sketches = sketches.map((sk) =>
            sk.id === s.editingSketchId
              ? { ...sk, plane: s.activePlane!, elements: s.sketchElements, ...(texts ? { texts } : { texts: undefined }), ...(constraints ? { constraints } : { constraints: undefined }) }
              : sk,
          )
        } else {
          newSketchId = crypto.randomUUID()
          sketches = [...sketches, { id: newSketchId, plane: s.activePlane, elements: s.sketchElements, ...(texts ? { texts } : {}), ...(constraints ? { constraints } : {}) }]
        }
      } else if (s.editingSketchId) {
        sketches = sketches.filter((sk) => sk.id !== s.editingSketchId)
        droppedSketchId = s.editingSketchId
      }

      // If the sketch itself just disappeared (emptied out above), drop any
      // feature that referenced it too â€” otherwise it lingers forever as a
      // dead entry silently skipped by solidModel.ts (and still exported).
      const extrudes = droppedSketchId ? s.extrudes.filter((e) => e.sketchId !== droppedSketchId) : s.extrudes
      const revolves = droppedSketchId ? s.revolves.filter((r) => r.sketchId !== droppedSketchId) : s.revolves
      const lofts = droppedSketchId ? s.lofts.filter((l) => l.sketchId1 !== droppedSketchId && l.sketchId2 !== droppedSketchId) : s.lofts
      const sweeps = droppedSketchId ? s.sweeps.filter((sw) => sw.profileSketchId !== droppedSketchId && sw.pathSketchId !== droppedSketchId) : s.sweeps
      const shells = droppedSketchId ? s.shells.filter((sh) => sh.sketchId !== droppedSketchId) : s.shells
      const wraps = droppedSketchId ? s.wraps.filter((w) => w.sketchId !== droppedSketchId) : s.wraps
      const remainingFeatureIds = new Set([
        ...extrudes.map((e) => e.id),
        ...revolves.map((r) => r.id),
        ...lofts.map((l) => l.id),
        ...sweeps.map((sw) => sw.id),
      ])
      const patterns = s.patterns.filter((p) => remainingFeatureIds.has(p.sourceId))

      return {
        mode: 'view',
        activePlane: null,
        newSketchArmed: false,
        activeTool: 'select',
        constructionMode: false,
        sketchElements: [],
        sketchTexts: [],
        activeSketchTextId: null,
        sketchConstraints: [],
        selectedElementId: null,
        selectedElementId2: null,
        selectedElementIds: [],
        selectedPointRefs: [],
        highlightElementIds: [],
        editingSketchId: null,
        sketches,
        extrudes,
        revolves,
        lofts,
        sweeps,
        shells,
        patterns,
        wraps,
      }
    })
    return newSketchId
  },

  loadModel: (data, fallbackName) => {
    const parsed = sanitizeModelData(data)
    if (!parsed) return false
    const documentName =
      (parsed.name && parsed.name.trim()) ||
      (fallbackName && fallbackName.trim()) ||
      'Untitled'
    // estimate counters from loaded element names to avoid duplicates
    let lineCounter = 0, rectCounter = 0, circleCounter = 0, arcCounter = 0
    for (const sk of parsed.sketches) {
      for (const el of sk.elements) {
        const name = el.name
        if (!name) continue
        const mLine = name.match(/^Line(\d+)$/i)
        if (mLine) lineCounter = Math.max(lineCounter, parseInt(mLine[1], 10))
        const mRect = name.match(/^Rect(\d+)$/i)
        if (mRect) rectCounter = Math.max(rectCounter, parseInt(mRect[1], 10))
        const mCircle = name.match(/^Circle(\d+)$/i)
        if (mCircle) circleCounter = Math.max(circleCounter, parseInt(mCircle[1], 10))
        const mArc = name.match(/^Arc(\d+)$/i)
        if (mArc) arcCounter = Math.max(arcCounter, parseInt(mArc[1], 10))
      }
    }
    // Apply solver to loaded sketches so element coordinates reflect constraints
    const solvedSketches = parsed.sketches.map((sk) => {
      if (sk.constraints && sk.constraints.length > 0) {
        try {
          const solved = solveConstraints(sk.elements, sk.constraints, new Set())
          return { ...sk, elements: solved }
        } catch (err) {
          console.warn('loadModel: failed to solve constraints for sketch', sk.id, err)
          return sk
        }
      }
      return sk
    })

    set({
      mode: 'view',
      activePlane: null,
      hoveredPlane: null,
      hoveredFeatureId: null,
      newSketchArmed: false,
      activeTool: 'select',
      constructionMode: false,
      sketchElements: [],
      sketchTexts: [],
      activeSketchTextId: null,
      sketchConstraints: [],
      selectedElementId: null,
      selectedElementId2: null,
      editingSketchId: null,
      sketches: solvedSketches,
      extrudes: parsed.extrudes,
      revolves: parsed.revolves,
      lofts: parsed.lofts,
      sweeps: parsed.sweeps,
      shells: parsed.shells,
      patterns: parsed.patterns,
      wraps: parsed.wraps,
      parameters: parsed.parameters,
      documentName,
      lineCounter,
      rectCounter,
      circleCounter,
      arcCounter,
    })
    clearHistory()
    set({ canUndo: false, canRedo: false })
    return true
  },

  undo: () => undoHistory(get, set),
  redo: () => redoHistory(get, set),
}))

useModelStore.subscribe((state, prev) => {
  recordHistoryChange(state, prev)
  const flags = historyFlags()
  if (state.canUndo !== flags.canUndo || state.canRedo !== flags.canRedo) {
    useModelStore.setState(flags)
  }
})
