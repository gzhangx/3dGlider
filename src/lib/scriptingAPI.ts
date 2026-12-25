/**
 * Scripting API for 3D Glider
 * Allows users to write JavaScript to programmatically build models.
 * 
 * Example:
 * ```
 * await api.startSketch('XY');
 * await api.addCircle(0, 0, 1);
 * await api.addLine(0, 0, 1, 1);
 * await api.exitSketch();
 * await api.addExtrude('last', 5);
 * ```
 */

import { type SketchPlanePose, type Sketch, type Parameter } from '../store/modelStore'
import { cylinderFacePose, planeIdFromPose } from './planePose'
import { initSketchFonts, setActiveSketchFont } from './sketchFont'
import { regularPolygonLines } from './polygonSketch'
import type { ModelState } from '../store/modelStore'
import { emptyModelDocument, sanitizeDownloadFilename, serializeModel, summarizeModel, type ModelDocument } from './modelDocument'
import { getAgentError, setAgentError } from './agentStatus'
import { initManifold } from './manifoldBoolean'
import { encodeSTL } from './exportSTL'
import { encodeSTEP } from './exportSTEP'

export interface ScriptingContext {
  lastSketchId: string | null
  sketches: Map<string, string>  // name -> id mapping
  parameters: Map<string, string>  // name -> id mapping
}

type LiveModelStore = {
  getState: () => ModelState
}

export function createScriptingAPI(store: LiveModelStore) {
  const context: ScriptingContext = {
    lastSketchId: null,
    sketches: new Map(),
    parameters: new Map(),
  }

  function rememberLoadedNames() {
    context.sketches.clear()
    context.parameters.clear()
    const state = store.getState()
    for (const sketch of state.sketches) {
      if (sketch.name) context.sketches.set(sketch.name, sketch.id)
    }
    for (const parameter of state.parameters) {
      context.parameters.set(parameter.name, parameter.id)
    }
    context.lastSketchId = state.sketches[state.sketches.length - 1]?.id ?? null
  }

  function resolveSketchId(sketchIdOrName: string): string {
    if (sketchIdOrName === 'last') {
      if (context.lastSketchId) return context.lastSketchId
      const sketches = store.getState().sketches
      const last = sketches[sketches.length - 1]
      if (!last) throw new Error('No last sketch')
      return last.id
    }
    return context.sketches.get(sketchIdOrName) || sketchIdOrName
  }

  function requireSketch(sketchIdOrName: string): Sketch {
    const sketchId = resolveSketchId(sketchIdOrName)
    const sketch = store.getState().sketches.find((item: Sketch) => item.id === sketchId)
    if (!sketch) throw new Error(`Sketch not found: ${sketchIdOrName}`)
    return sketch
  }

  /**
   * Start a new sketch on a standard plane (XY, XZ, YZ) or a custom plane pose
   */
  async function startSketch(planeOrId: 'XY' | 'XZ' | 'YZ' | SketchPlanePose, offset?: number): Promise<void> {
    store.getState().startNewSketch(planeOrId, offset)
  }

  /** Start a sketch on a vertical face. Angle 0 faces +X; sketch Y follows world Z. */
  async function startFaceSketch(angleDeg: number, radius: number): Promise<void> {
    store.getState().startNewSketch(cylinderFacePose((angleDeg * Math.PI) / 180, radius))
  }

  /**
   * Exit the current sketch (saves it to the model)
   */
  async function exitSketch(): Promise<string | null> {
    const sketchId = store.getState().exitSketch()
    if (sketchId) {
      context.lastSketchId = sketchId
    }
    return sketchId
  }

  /**
   * Edit an existing sketch by ID or name
   */
  async function editSketch(sketchIdOrName: string): Promise<void> {
    const sketch = requireSketch(sketchIdOrName)
    store.getState().editSketch(sketch.id)
    context.lastSketchId = sketch.id
  }

  /**
   * Add a line from (x1, y1) to (x2, y2) in sketch coordinates
   */
  async function addLine(x1: number, y1: number, x2: number, y2: number, construction?: boolean): Promise<string> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const id = crypto.randomUUID()
    state.addSketchElement({
      type: 'line',
      id,
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      ...(construction ? { construction: true } : {}),
    })
    return id
  }

  /**
   * Add a rectangle with corners at (x1, y1) and (x2, y2)
   */
  async function addRect(x1: number, y1: number, x2: number, y2: number, construction?: boolean): Promise<string> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const id = crypto.randomUUID()
    state.addSketchElement({
      type: 'rect',
      id,
      start: { x: x1, y: y1 },
      end: { x: x2, y: y2 },
      ...(construction ? { construction: true } : {}),
    })
    return id
  }

  /**
   * Add an arc. Angles are in degrees, counterclockwise from +X.
   */
  async function addArc(cx: number, cy: number, radius: number, startDeg: number, endDeg: number, construction?: boolean): Promise<string> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const id = crypto.randomUUID()
    state.addSketchElement({
      type: 'arc',
      id,
      center: { x: cx, y: cy },
      radius,
      startAngle: (startDeg * Math.PI) / 180,
      endAngle: (endDeg * Math.PI) / 180,
      ...(construction ? { construction: true } : {}),
    })
    return id
  }

  /**
   * Add text outlines as closed line loops. Height is in scene units.
   */
  async function addText(text: string, x: number, y: number, height: number, angleDeg = 0, fontId?: string): Promise<string[]> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    await initSketchFonts()
    const selected = fontId ?? state.sketchFontId
    setActiveSketchFont(selected)
    const id = crypto.randomUUID()
    state.placeSketchText({
      id,
      text,
      origin: { x, y },
      height,
      angleDeg,
      fontId: selected,
      tracking: 0.12,
    })
    return store.getState().sketchElements
      .filter((el) => el.type === 'line' && el.textId === id)
      .map((el) => el.id)
  }

  /**
   * Add a regular polygon. Radius is the vertex radius, in scene units.
   */
  async function addPolygon(cx: number, cy: number, radius: number, sides = 12, rotationDeg = 15): Promise<string[]> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const lines = regularPolygonLines({ x: cx, y: cy }, radius, sides, (rotationDeg * Math.PI) / 180)
    state.addSketchElements(lines)
    return lines.map((line) => line.id)
  }

  /**
   * Add a circle at (x, y) with given radius
   */
  async function addCircle(x: number, y: number, radius: number, construction?: boolean): Promise<string> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const id = crypto.randomUUID()
    state.addSketchElement({
      type: 'circle',
      id,
      center: { x, y },
      radius,
      ...(construction ? { construction: true } : {}),
    })
    return id
  }

  /**
   * Add a constraint to constrain an element or pair of elements
   * Supported constraint types:
   * - { type: 'length', elementId, value } - line length or circle radius
   * - { type: 'horizontal', elementId } - line is horizontal
   * - { type: 'vertical', elementId } - line is vertical
   * - { type: 'parallel', elementId1, elementId2 } - two lines are parallel
   * - { type: 'perpendicular', elementId1, elementId2 } - two lines are perpendicular
   * - { type: 'equal', elementId1, elementId2 } - two elements are equal in size
   * - { type: 'angle', elementId1, elementId2, value } - angle between two lines in degrees
   */
  async function addConstraint(constraint: {
    type: 'length' | 'horizontal' | 'vertical' | 'parallel' | 'perpendicular' | 'equal' | 'angle'
    elementId?: string
    elementId1?: string
    elementId2?: string
    value?: number
    paramRef?: string
  }): Promise<string> {
    const state = store.getState()
    if (!state.activePlane) throw new Error('No active sketch')
    const id = crypto.randomUUID()

    if (constraint.type === 'length') {
      if (!constraint.elementId || constraint.value === undefined) throw new Error('length constraint requires elementId and value')
      state.addSketchConstraint({
        id,
        type: 'length',
        elementId: constraint.elementId,
        value: constraint.value,
        ...(constraint.paramRef ? { paramRef: constraint.paramRef } : {}),
      })
    } else if (constraint.type === 'horizontal') {
      if (!constraint.elementId) throw new Error('horizontal constraint requires elementId')
      state.addSketchConstraint({
        id,
        type: 'horizontal',
        elementId: constraint.elementId,
      })
    } else if (constraint.type === 'vertical') {
      if (!constraint.elementId) throw new Error('vertical constraint requires elementId')
      state.addSketchConstraint({
        id,
        type: 'vertical',
        elementId: constraint.elementId,
      })
    } else if (constraint.type === 'parallel') {
      if (!constraint.elementId1 || !constraint.elementId2) throw new Error('parallel constraint requires elementId1 and elementId2')
      state.addSketchConstraint({
        id,
        type: 'parallel',
        elementId1: constraint.elementId1,
        elementId2: constraint.elementId2,
      })
    } else if (constraint.type === 'perpendicular') {
      if (!constraint.elementId1 || !constraint.elementId2) throw new Error('perpendicular constraint requires elementId1 and elementId2')
      state.addSketchConstraint({
        id,
        type: 'perpendicular',
        elementId1: constraint.elementId1,
        elementId2: constraint.elementId2,
      })
    } else if (constraint.type === 'equal') {
      if (!constraint.elementId1 || !constraint.elementId2) throw new Error('equal constraint requires elementId1 and elementId2')
      state.addSketchConstraint({
        id,
        type: 'equal',
        elementId1: constraint.elementId1,
        elementId2: constraint.elementId2,
      })
    } else if (constraint.type === 'angle') {
      if (!constraint.elementId1 || !constraint.elementId2 || constraint.value === undefined) {
        throw new Error('angle constraint requires elementId1, elementId2, and value')
      }
      state.addSketchConstraint({
        id,
        type: 'angle',
        elementId1: constraint.elementId1,
        elementId2: constraint.elementId2,
        value: constraint.value,
        ...(constraint.paramRef ? { paramRef: constraint.paramRef } : {}),
      })
    }

    return id
  }

  /**
   * Add a named parameter to the model
   */
  async function addParameter(name: string, value: number): Promise<string> {
    const id = store.getState().addParameter(name, value)
    context.parameters.set(name, id)
    return id
  }

  /**
   * Update an existing parameter
   */
  async function updateParameter(nameOrId: string, newValue?: number, newName?: string): Promise<void> {
    const state = store.getState()
    const paramId = context.parameters.get(nameOrId) || nameOrId
    const param = state.parameters.find((p: Parameter) => p.id === paramId)
    if (!param) throw new Error(`Parameter not found: ${nameOrId}`)
    state.updateParameter(paramId, newName ?? param.name, newValue ?? param.value)
  }

  /**
   * Add an extrusion to the last sketch (or specified sketch)
   */
  // `depth` is required and has no default, so a default on the parameter
  // before it can never actually apply — callers must always pass
  // sketchIdOrName explicitly (as every documented example already does).
  async function addExtrude(
    sketchIdOrName: string,
    depth: number,
    operation: 'add' | 'cut' = 'add',
    direction?: [number, number, number],
    symmetric?: boolean
  ): Promise<string> {
    const sketch = requireSketch(sketchIdOrName)
    return store.getState().addExtrude(sketch.id, depth, operation, direction, symmetric)
  }

  /**
   * Add a revolve (revolution) to the last sketch (or specified sketch)
   */
  async function addRevolve(
    sketchIdOrName: string = 'last',
    axisType: 'x' | 'y' | 'z' | 'element' = 'z',
    angle: number = 360,
    axisElementId?: string,
    operation: 'add' | 'cut' = 'add',
  ): Promise<string> {
    const sketch = requireSketch(sketchIdOrName)
    return store.getState().addRevolve(sketch.id, axisType, angle, axisElementId, undefined, operation)
  }

  /**
   * Repeat a feature around an axis. Count includes the original instance.
   */
  /**
   * Wrap a sketch onto a cylinder. Radius, depth, origin, and offset are scene units.
   * Sketch X is arc length, sketch Y is height along the axis.
   * Axis defaults to Z, origin to [0,0,0], offset and angle to 0.
   */
  async function addWrap(
    sketchIdOrName: string = 'last',
    radius: number,
    depth: number,
    operation: 'add' | 'cut' = 'cut',
    placement: {
      axis?: 'x' | 'y' | 'z' | 'element'
      axisSketchId?: string
      axisElementId?: string
      origin?: [number, number, number]
      offset?: number
      angle?: number
    } = {},
  ): Promise<string> {
    const sketch = requireSketch(sketchIdOrName)
    return store.getState().addWrap(sketch.id, radius, depth, operation, placement)
  }

  async function addCircularPattern(
    sourceId: string,
    count: number,
    angle = 360,
    axis: 'x' | 'y' | 'z' = 'z',
    sourceKind: 'extrude' | 'revolve' | 'loft' | 'sweep' = 'extrude',
  ): Promise<string> {
    return store.getState().addPattern(sourceId, sourceKind, count, angle, axis)
  }

  /**
   * Add a loft between two sketches
   */
  async function addLoft(
    sketch1IdOrName: string,
    sketch2IdOrName: string,
    operation: 'add' | 'cut' = 'add'
  ): Promise<string> {
    const sketch1 = requireSketch(sketch1IdOrName)
    const sketch2 = requireSketch(sketch2IdOrName)
    return store.getState().addLoft(sketch1.id, sketch2.id, operation)
  }

  /**
   * Add a sweep
   */
  async function addSweep(
    profileSketchIdOrName: string,
    pathSketchIdOrName: string,
    operation: 'add' | 'cut' = 'add'
  ): Promise<string> {
    const profileSketch = requireSketch(profileSketchIdOrName)
    const pathSketch = requireSketch(pathSketchIdOrName)
    return store.getState().addSweep(profileSketch.id, pathSketch.id, operation)
  }

  /**
   * Get current sketches (read-only)
   */
  function getSketches() {
    return store.getState().sketches
  }

  /**
   * Get current parameters (read-only)
   */
  function getParameters() {
    return store.getState().parameters
  }

  /**
   * Get current extrudes (read-only)
   */
  function getExtrudes() {
    return store.getState().extrudes
  }

  /**
   * Set sketch appearance (color and opacity)
   */
  async function setSketchColor(sketchIdOrName: string, color: string, opacity?: number): Promise<void> {
    const sketch = requireSketch(sketchIdOrName)
    store.getState().setSketchAppearance(sketch.id, color, opacity ?? 1)
  }

  /**
   * Set sketch name
   */
  async function setSketchName(sketchIdOrName: string, name: string): Promise<void> {
    const sketch = requireSketch(sketchIdOrName)
    store.getState().setSketchName(sketch.id, name)
    context.sketches.set(name, sketch.id)
  }

  async function addShell(sketchIdOrName: string = 'last', thickness: number): Promise<string> {
    if (!(thickness > 0)) throw new Error('Shell thickness must be greater than 0')
    const sketch = requireSketch(sketchIdOrName)
    return store.getState().addShell(sketch.id, thickness)
  }

  function getModel(): ModelDocument {
    return serializeModel(store.getState())
  }

  function getSummary(): string {
    return summarizeModel(getModel())
  }

  function getState() {
    const state = store.getState()
    const model = serializeModel(state)
    return {
      mode: state.mode,
      documentName: state.documentName,
      activePlane: state.activePlane ? planeIdFromPose(state.activePlane) : null,
      editingSketchId: state.editingSketchId,
      selectedElementId: state.selectedElementId,
      canUndo: state.canUndo,
      canRedo: state.canRedo,
      lastError: getAgentError(),
      summary: summarizeModel(model),
      sketches: model.sketches.map((sketch, index) => ({
        id: sketch.id,
        name: sketch.name?.trim() || `Sketch ${index + 1}`,
        plane: planeIdFromPose(sketch.plane),
        elementCount: sketch.elements.length,
        visible: sketch.visible !== false,
      })),
      extrudes: model.extrudes,
      revolves: model.revolves,
      lofts: model.lofts,
      sweeps: model.sweeps,
      shells: model.shells,
      wraps: model.wraps,
      patterns: model.patterns,
      parameters: model.parameters,
    }
  }

  async function loadModel(data: unknown, fallbackName?: string): Promise<ModelDocument> {
    const parsed = typeof data === 'string' ? JSON.parse(data) as unknown : data
    const ok = store.getState().loadModel(parsed, fallbackName)
    if (!ok) throw new Error('Invalid model JSON format.')
    rememberLoadedNames()
    return getModel()
  }

  async function newDocument(): Promise<ModelDocument> {
    return loadModel(emptyModelDocument())
  }

  function undo(): void {
    store.getState().undo()
  }

  function redo(): void {
    store.getState().redo()
  }

  function downloadBlob(blob: Blob, filename: string) {
    if (typeof document === 'undefined') return
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(url)
  }

  async function exportSTL(options: { download?: boolean; filename?: string } = {}) {
    await initManifold()
    const state = store.getState()
    const bytes = encodeSTL({
      extrudes: state.extrudes,
      revolves: state.revolves,
      lofts: state.lofts,
      sweeps: state.sweeps,
      shells: state.shells,
      sketches: state.sketches,
      patterns: state.patterns,
      wraps: state.wraps,
    })
    if (!bytes) throw new Error('No solids to export')
    const filename = options.filename ?? `${sanitizeDownloadFilename(state.documentName)}.stl`
    if (options.download !== false) {
      downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/octet-stream' }), filename)
    }
    return { filename, mimeType: 'model/stl', byteLength: bytes.byteLength, bytes }
  }

  async function exportSTEP(options: { download?: boolean; filename?: string } = {}) {
    const state = store.getState()
    const text = await encodeSTEP(
      state.extrudes, state.revolves, state.lofts, state.sweeps, state.shells,
      state.sketches, state.patterns, state.wraps,
    )
    if (!text) throw new Error('No solids to export')
    const filename = options.filename ?? `${sanitizeDownloadFilename(state.documentName)}.step`
    if (options.download !== false) {
      downloadBlob(new Blob([text], { type: 'application/step' }), filename)
    }
    return { filename, mimeType: 'application/step', byteLength: text.length, text }
  }

  const api = {
    startSketch,
    startFaceSketch,
    exitSketch,
    editSketch,
    addLine,
    addRect,
    addCircle,
    addArc,
    addText,
    addPolygon,
    addWrap,
    addCircularPattern,
    addConstraint,
    addParameter,
    updateParameter,
    addExtrude,
    addRevolve,
    addLoft,
    addSweep,
    addShell,
    getSketches,
    getParameters,
    getExtrudes,
    getModel,
    getSummary,
    getState,
    loadModel,
    newDocument,
    undo,
    redo,
    exportSTL,
    exportSTEP,
    setSketchColor,
    setSketchName,
    context,
  }

  return wrapApiErrors(api)
}

const READ_ONLY_API_METHODS = new Set([
  'getSketches',
  'getParameters',
  'getExtrudes',
  'getModel',
  'getSummary',
  'getState',
])

function wrapApiErrors<T extends Record<string, unknown>>(api: T): T {
  const wrapped = { ...api }
  for (const key of Object.keys(api) as Array<keyof T>) {
    const value = api[key]
    if (typeof value !== 'function') continue
    const clearsError = !READ_ONLY_API_METHODS.has(String(key))
    wrapped[key] = ((...args: unknown[]) => {
      try {
        const result = (value as (...fnArgs: unknown[]) => unknown)(...args)
        if (result && typeof result === 'object' && 'then' in result && typeof (result as Promise<unknown>).then === 'function') {
          return (result as Promise<unknown>).then(
            (resolved) => {
              if (clearsError) setAgentError(null)
              return resolved
            },
            (err: unknown) => {
              setAgentError(err instanceof Error ? err.message : String(err))
              throw err
            },
          )
        }
        if (clearsError) setAgentError(null)
        return result
      } catch (err) {
        setAgentError(err instanceof Error ? err.message : String(err))
        throw err
      }
    }) as T[keyof T]
  }
  return wrapped
}

export type ScriptingAPI = ReturnType<typeof createScriptingAPI>
