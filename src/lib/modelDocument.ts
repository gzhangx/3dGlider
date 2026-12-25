import type {
  ExtrudeFeature,
  LoftFeature,
  ModelState,
  Parameter,
  PatternFeature,
  RevolveFeature,
  ShellFeature,
  Sketch,
  SweepFeature,
  WrapFeature,
} from '../store/modelStore'
import { planeIdFromPose } from './planePose'
import { SCENE_TO_MM } from './units'

export interface ModelDocument {
  version: 1
  name: string
  sketches: Sketch[]
  extrudes: ExtrudeFeature[]
  revolves: RevolveFeature[]
  lofts: LoftFeature[]
  sweeps: SweepFeature[]
  shells: ShellFeature[]
  patterns: PatternFeature[]
  wraps: WrapFeature[]
  parameters: Parameter[]
}

export function emptyModelDocument(name = 'Untitled'): ModelDocument {
  return {
    version: 1,
    name,
    sketches: [],
    extrudes: [],
    revolves: [],
    lofts: [],
    sweeps: [],
    shells: [],
    patterns: [],
    wraps: [],
    parameters: [],
  }
}

export function serializeModel(state: Pick<
  ModelState,
  | 'mode'
  | 'activePlane'
  | 'sketches'
  | 'extrudes'
  | 'revolves'
  | 'lofts'
  | 'sweeps'
  | 'shells'
  | 'patterns'
  | 'wraps'
  | 'parameters'
  | 'sketchElements'
  | 'sketchTexts'
  | 'sketchConstraints'
  | 'editingSketchId'
  | 'documentName'
>): ModelDocument {
  const exportSketches = [...state.sketches]
  if (state.mode === 'sketch' && state.activePlane && state.sketchElements.length > 0) {
    const id = state.editingSketchId ?? 'active-sketch'
    const constraints = state.sketchConstraints.length > 0 ? state.sketchConstraints : undefined
    const existing = state.editingSketchId
      ? exportSketches.find((sketch) => sketch.id === state.editingSketchId)
      : undefined
    const current: Sketch = {
      ...(existing ?? {}),
      id,
      plane: state.activePlane,
      elements: state.sketchElements,
      ...(state.sketchTexts.length > 0 ? { texts: state.sketchTexts } : {}),
      ...(constraints ? { constraints } : {}),
    }
    if (state.editingSketchId) {
      const index = exportSketches.findIndex((sketch) => sketch.id === state.editingSketchId)
      if (index >= 0) exportSketches[index] = current
      else exportSketches.push(current)
    } else {
      exportSketches.push(current)
    }
  }

  return {
    version: 1,
    name: state.documentName,
    sketches: exportSketches,
    extrudes: state.extrudes,
    revolves: state.revolves,
    lofts: state.lofts,
    sweeps: state.sweeps,
    shells: state.shells,
    patterns: state.patterns,
    wraps: state.wraps,
    parameters: state.parameters,
  }
}

function sketchLabel(sketch: Sketch, index: number): string {
  const name = sketch.name?.trim() || `Sketch ${index + 1}`
  return `${name} (${planeIdFromPose(sketch.plane)})`
}

export function summarizeModel(model: ModelDocument): string {
  const solids =
    model.extrudes.length
    + model.revolves.length
    + model.lofts.length
    + model.sweeps.length
    + model.shells.length
    + model.wraps.length
    + model.patterns.length
  const sketchNames = model.sketches.map((sketch, index) => sketchLabel(sketch, index))
  const featureNames = [
    ...model.extrudes.map((extrude) => `${extrude.operation === 'cut' ? 'Pocket' : 'Extrude'} ${+(extrude.depth * SCENE_TO_MM).toFixed(2)} mm`),
    ...model.revolves.map((revolve) => `${revolve.operation === 'cut' ? 'Revolve cut' : 'Revolve'} ${revolve.axisType}`),
    ...model.lofts.map((loft) => `Loft ${loft.operation}`),
    ...model.sweeps.map((sweep) => `Sweep ${sweep.operation}`),
    ...model.shells.map((shell) => `Shell ${+(shell.thickness * SCENE_TO_MM).toFixed(2)} mm`),
    ...model.wraps.map((wrap) => `Wrap ${wrap.operation} r${+(wrap.radius * SCENE_TO_MM).toFixed(2)}`),
    ...model.patterns.map((pattern) => `Pattern ×${pattern.count}`),
  ]
  const sketches = sketchNames.length > 0 ? sketchNames.join(', ') : 'none'
  const features = featureNames.length > 0 ? featureNames.join(', ') : 'none'
  return `${model.name}: ${model.sketches.length} sketches, ${solids} solids. Sketches: ${sketches}. Features: ${features}.`
}

export function sanitizeDownloadFilename(name: string): string {
  const cleaned = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '').trim()
  return cleaned.length > 0 ? cleaned : 'Untitled'
}
