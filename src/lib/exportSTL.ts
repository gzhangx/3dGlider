import { Group, Mesh } from 'three'
import { STLExporter } from 'three/examples/jsm/exporters/STLExporter.js'
import {
  ExtrudeFeature, LoftFeature, PatternFeature, RevolveFeature, ShellFeature, Sketch, SweepFeature, WrapFeature,
} from '../store/modelStore'
import { buildModelSolidMeshes, disposeSolidMeshes } from './solidModel'
import { initManifold } from './manifoldBoolean'
import { SCENE_TO_MM } from './units'

export interface ExportModelInput {
  extrudes: ExtrudeFeature[]
  revolves: RevolveFeature[]
  lofts: LoftFeature[]
  sweeps: SweepFeature[]
  shells: ShellFeature[]
  sketches: Sketch[]
  patterns?: PatternFeature[]
  wraps?: WrapFeature[]
}

function stlPayload(binary: unknown): Uint8Array {
  if (binary instanceof DataView) {
    const payload = new Uint8Array(binary.byteLength)
    payload.set(new Uint8Array(binary.buffer, binary.byteOffset, binary.byteLength))
    return payload
  }
  if (binary instanceof ArrayBuffer) return new Uint8Array(binary)
  if (ArrayBuffer.isView(binary)) {
    const view = binary as ArrayBufferView
    const payload = new Uint8Array(view.byteLength)
    payload.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
    return payload
  }
  return new TextEncoder().encode(String(binary))
}

/** Binary STL in millimetres, ready for PrusaSlicer. */
export function encodeSTL(input: ExportModelInput): Uint8Array | null {
  const { extrudes, revolves, lofts, sweeps, shells, sketches, patterns = [], wraps = [] } = input
  if (extrudes.length === 0 && revolves.length === 0 && lofts.length === 0 && sweeps.length === 0 && wraps.length === 0) return null

  const group = new Group()
  const solids = buildModelSolidMeshes(extrudes, shells, sketches, revolves, lofts, sweeps, patterns, wraps)
  for (const solid of solids) {
    group.add(new Mesh(solid.geometry))
  }

  // Scale scene units → mm so slicers import at the correct size.
  group.scale.set(SCENE_TO_MM, SCENE_TO_MM, SCENE_TO_MM)
  group.updateMatrixWorld(true)

  const exporter = new STLExporter()
  const payload = stlPayload(exporter.parse(group, { binary: true }))
  disposeSolidMeshes(solids)
  return payload
}

export async function exportSTL(
  extrudes: ExtrudeFeature[],
  revolves: RevolveFeature[],
  lofts: LoftFeature[],
  sweeps: SweepFeature[],
  shells: ShellFeature[],
  sketches: Sketch[],
  patterns: PatternFeature[] = [],
  filename = '3dglider_model.stl',
  wraps: WrapFeature[] = [],
) {
  await initManifold()
  const payload = encodeSTL({ extrudes, revolves, lofts, sweeps, shells, sketches, patterns, wraps })
  if (!payload) return

  const blob = new Blob([payload.buffer as ArrayBuffer], { type: 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  URL.revokeObjectURL(url)
}
