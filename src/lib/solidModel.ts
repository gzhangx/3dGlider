import { Mesh, BufferGeometry, ExtrudeGeometry, Matrix4, Euler, Vector3, Quaternion, Shape } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { CSG } from 'three-csg-ts'
import {
  ExtrudeFeature, LoftFeature, PatternFeature, RevolveFeature, ShellFeature, Sketch, SketchElement, SweepFeature, WrapFeature,
} from '../store/modelStore'
import { sketchElementsToShape } from './sketchToShape'
import { planeOriginFromPose } from './planePose'
import { buildRevolveGeometry } from './revolveModel'
import { buildLoftGeometry } from './loftModel'
import { buildSweepGeometry } from './sweepModel'
import { buildWrapGeometry } from './wrapModel'

function planeOffsetPosition(rotation: [number, number, number], offset: number): [number, number, number] {
  const n = planeOriginFromPose({ rotation, offset })
  return [n.x, n.y, n.z]
}

function bakeGeometry(geometry: BufferGeometry, matrix: Matrix4): BufferGeometry {
  const g = geometry.clone()
  g.applyMatrix4(matrix)
  return g
}

interface FeatureGeometryOptions {
  profileInset?: number
  axialShift?: number
}

function profileBounds(shapes: Shape[]) {
  const points = shapes.flatMap((shape) => shape.extractPoints(12).shape)
  if (points.length === 0) return null
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { minX, minY, maxX, maxY }
}

/** ExtrudeGeometry samples ellipse curves at `curveSegments * 2`. */
function profileCurveSegments(elements: SketchElement[]): number {
  let maxRadius = 0
  for (const el of elements) {
    if ((el.type === 'circle' || el.type === 'arc') && el.radius > maxRadius) maxRadius = el.radius
  }
  if (maxRadius <= 0) return 12
  // About 0.4 mm chords, capped so a circle that fills the view stays smooth
  // without making boolean meshes huge.
  const chord = 0.04
  const segments = Math.min(1024, Math.max(64, Math.ceil((2 * Math.PI * maxRadius) / chord)))
  return Math.max(12, Math.ceil(segments / 2))
}

function featureGeometry(ext: ExtrudeFeature, sketch: Sketch, options: FeatureGeometryOptions = {}): BufferGeometry | null {
  const shapes = sketchElementsToShape(sketch.elements)
  if (shapes.length === 0) return null

  const depth = Math.abs(ext.depth)
  const geo = new ExtrudeGeometry(shapes, {
    depth,
    bevelEnabled: false,
    curveSegments: profileCurveSegments(sketch.elements),
  })
  if (options.profileInset) {
    const bounds = profileBounds(shapes)
    if (!bounds) { geo.dispose(); return null }
    const width = bounds.maxX - bounds.minX
    const height = bounds.maxY - bounds.minY
    if (width <= options.profileInset * 2 || height <= options.profileInset * 2) {
      geo.dispose()
      return null
    }
    const cx = (bounds.minX + bounds.maxX) / 2
    const cy = (bounds.minY + bounds.maxY) / 2
    geo.translate(-cx, -cy, 0)
    geo.scale((width - options.profileInset * 2) / width, (height - options.profileInset * 2) / height, 1)
    geo.translate(cx, cy, 0)
  }
  if (ext.symmetric) {
    // Center geometry on the sketch plane: shift back by half depth.
    geo.translate(0, 0, -depth / 2)
  } else if (ext.depth < 0) {
    // ExtrudeGeometry grows along local +Z. Shift negative features back so the
    // sketch plane remains the reference face and the solid extends the other way.
    geo.translate(0, 0, -depth)
  }
  if (options.axialShift) geo.translate(0, 0, options.axialShift)
  const [rx, ry, rz] = sketch.plane.rotation
  const [px, py, pz] = planeOffsetPosition(sketch.plane.rotation, sketch.plane.offset)
  const m = new Matrix4()
  m.makeRotationFromEuler(new Euler(rx, ry, rz, 'XYZ'))
  m.setPosition(px, py, pz)
  const baked = bakeGeometry(geo, m)
  geo.dispose()

  // Redirect extrusion: rotate solid around the plane's world-space origin so the
  // extrusion axis points along `direction` instead of the plane normal.
  if (ext.direction) {
    const dir = new Vector3(...ext.direction)
    if (dir.length() > 1e-6) {
      dir.normalize()
      const planeNormal = new Vector3(0, 0, 1).applyEuler(new Euler(rx, ry, rz, 'XYZ')).normalize()
      const alignment = planeNormal.dot(dir)
      if (alignment < -1 + 1e-6 && !ext.symmetric) {
        // Opposite the plane normal: keep the axis, but grow the other way.
        baked.translate(-planeNormal.x * depth, -planeNormal.y * depth, -planeNormal.z * depth)
      } else if (1 - Math.abs(alignment) > 1e-6) {
        const q = new Quaternion().setFromUnitVectors(planeNormal, dir)
        const rotM = new Matrix4().makeRotationFromQuaternion(q)
        const toOrigin = new Matrix4().makeTranslation(-px, -py, -pz)
        const fromOrigin = new Matrix4().makeTranslation(px, py, pz)
        baked.applyMatrix4(fromOrigin.multiply(rotM).multiply(toOrigin))
      }
    }
  }

  baked.computeVertexNormals()
  baked.computeBoundingBox()
  baked.computeBoundingSphere()
  return baked
}

function finishMesh(mesh: Mesh) {
  mesh.geometry.computeVertexNormals()
  mesh.geometry.computeBoundingBox()
  mesh.geometry.computeBoundingSphere()
  return mesh
}

function unionSolid(solids: Mesh[], tool: Mesh): Mesh[] {
  if (solids.length === 0) {
    solids.push(tool)
    return solids
  }
  try {
    const next = finishMesh(CSG.union(solids[0], tool))
    next.userData = solids[0].userData
    solids[0].geometry.dispose()
    tool.geometry.dispose()
    solids[0] = next
    for (let i = 1; i < solids.length; i++) {
      const merged = finishMesh(CSG.union(solids[0], solids[i]))
      merged.userData = solids[0].userData
      solids[0].geometry.dispose()
      solids[i].geometry.dispose()
      solids[0] = merged
    }
    return [solids[0]]
  } catch (err) {
    console.warn('CSG union failed; keeping separate solid', err)
    solids.push(tool)
    return solids
  }
}

function subtractSolid(solids: Mesh[], tool: Mesh): Mesh[] {
  if (solids.length === 0) {
    tool.geometry.dispose()
    return solids
  }
  for (let i = 0; i < solids.length; i++) {
    try {
      const next = finishMesh(CSG.subtract(solids[i], tool))
      next.userData = solids[i].userData
      solids[i].geometry.dispose()
      solids[i] = next
    } catch (err) {
      console.warn('CSG subtract failed', err)
    }
  }
  tool.geometry.dispose()
  return solids
}

function rotatedGeometry(geometry: BufferGeometry, axis: 'x' | 'y' | 'z', angleRad: number): BufferGeometry {
  const cloned = geometry.clone()
  const m = new Matrix4()
  if (axis === 'x') m.makeRotationX(angleRad)
  else if (axis === 'y') m.makeRotationY(angleRad)
  else m.makeRotationZ(angleRad)
  cloned.applyMatrix4(m)
  cloned.computeVertexNormals()
  cloned.computeBoundingBox()
  cloned.computeBoundingSphere()
  return cloned
}

const CUT_OVERCUT = 0.04

function cutOvercut(depth: number): number {
  // Keep the Boolean nudge smaller than shallow engraving cuts so a 0.8 mm
  // letter pocket does not punch through a thin ornament wall.
  return Math.min(CUT_OVERCUT, Math.max(0.004, Math.abs(depth) * 0.1))
}

function extrusionAxis(ext: ExtrudeFeature, sketch: Sketch): Vector3 {
  if (ext.direction) {
    const dir = new Vector3(...ext.direction)
    if (dir.length() > 1e-6) return dir.normalize()
  }
  const [rx, ry, rz] = sketch.plane.rotation
  const normal = new Vector3(0, 0, 1).applyEuler(new Euler(rx, ry, rz, 'XYZ')).normalize()
  return ext.depth < 0 ? normal.multiplyScalar(-1) : normal
}

function cutExtrudeGeometry(ext: ExtrudeFeature, sketch: Sketch): BufferGeometry | null {
  const sign = ext.depth < 0 ? -1 : 1
  const overcut = cutOvercut(ext.depth)
  const grown: ExtrudeFeature = { ...ext, depth: ext.depth + sign * overcut * 2 }
  const geo = featureGeometry(grown, sketch)
  if (!geo) return null
  const axis = extrusionAxis(ext, sketch)
  geo.translate(-axis.x * overcut, -axis.y * overcut, -axis.z * overcut)
  geo.computeBoundingBox()
  geo.computeBoundingSphere()
  return geo
}

function cleanGeometry(geometry: BufferGeometry): BufferGeometry {
  const merged = mergeVertices(geometry, 1e-4)
  merged.computeVertexNormals()
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}

export interface PrintableModelInput {
  sketches: Sketch[]
  extrudes: ExtrudeFeature[]
  revolves?: RevolveFeature[]
  lofts?: LoftFeature[]
  sweeps?: SweepFeature[]
  shells?: ShellFeature[]
  patterns?: PatternFeature[]
  wraps?: WrapFeature[]
}

function sourceGeometry(
  pattern: PatternFeature,
  input: PrintableModelInput,
): { geometry: BufferGeometry; operation: 'add' | 'cut' } | null {
  const { sketches } = input
  if (pattern.sourceKind === 'extrude') {
    const ext = input.extrudes.find((e) => e.id === pattern.sourceId)
    const sketch = ext ? sketches.find((s) => s.id === ext.sketchId) : undefined
    if (!ext || !sketch) return null
    const geometry = ext.operation === 'cut' ? cutExtrudeGeometry(ext, sketch) : featureGeometry(ext, sketch)
    return geometry ? { geometry, operation: ext.operation } : null
  }
  if (pattern.sourceKind === 'revolve') {
    const rev = (input.revolves ?? []).find((r) => r.id === pattern.sourceId)
    if (!rev) return null
    const geometry = buildRevolveGeometry(rev, sketches)
    return geometry ? { geometry, operation: rev.operation === 'cut' ? 'cut' : 'add' } : null
  }
  if (pattern.sourceKind === 'loft') {
    const loft = (input.lofts ?? []).find((l) => l.id === pattern.sourceId)
    if (!loft) return null
    const geometry = buildLoftGeometry(loft, sketches)
    return geometry ? { geometry, operation: loft.operation } : null
  }
  const sweep = (input.sweeps ?? []).find((s) => s.id === pattern.sourceId)
  if (!sweep) return null
  const geometry = buildSweepGeometry(sweep, sketches)
  return geometry ? { geometry, operation: sweep.operation } : null
}

/**
 * Build final solid meshes by applying features in order:
 * - add: union into the printable body
 * - cut: subtract volume from current solids (pocket behavior)
 */
export function buildSolidMeshes(extrudes: ExtrudeFeature[], sketches: Sketch[]): Mesh[] {
  return buildPrintableMeshes({ sketches, extrudes })
}

export function buildPrintableMeshes(input: PrintableModelInput): Mesh[] {
  const sketches = input.sketches
  let solids: Mesh[] = []

  const applyFeature = (geometry: BufferGeometry | null, operation: 'add' | 'cut', featureId: string) => {
    if (!geometry) return
    const mesh = new Mesh(geometry)
    mesh.userData.featureId = featureId
    if (operation === 'cut') solids = subtractSolid(solids, mesh)
    else solids = unionSolid(solids, mesh)
  }

  for (const ext of input.extrudes) {
    const sketch = sketches.find((s) => s.id === ext.sketchId)
    if (!sketch) continue
    const geometry = ext.operation === 'cut' ? cutExtrudeGeometry(ext, sketch) : featureGeometry(ext, sketch)
    applyFeature(geometry, ext.operation, ext.id)
  }

  for (const rev of input.revolves ?? []) {
    applyFeature(buildRevolveGeometry(rev, sketches), rev.operation === 'cut' ? 'cut' : 'add', rev.id)
  }
  for (const loft of input.lofts ?? []) {
    applyFeature(buildLoftGeometry(loft, sketches), loft.operation, loft.id)
  }
  for (const sweep of input.sweeps ?? []) {
    applyFeature(buildSweepGeometry(sweep, sketches), sweep.operation, sweep.id)
  }

  for (const wrap of input.wraps ?? []) {
    applyFeature(buildWrapGeometry(wrap, sketches), wrap.operation, wrap.id)
  }

  for (const pattern of input.patterns ?? []) {
    const source = sourceGeometry(pattern, input)
    if (!source) continue
    const count = Math.max(2, Math.round(pattern.count))
    const step = ((pattern.angle || 360) / count) * Math.PI / 180
    for (let i = 1; i < count; i++) {
      applyFeature(rotatedGeometry(source.geometry, pattern.axis, step * i), source.operation, `${pattern.id}:${i}`)
    }
    source.geometry.dispose()
  }

  for (const solid of solids) {
    const cleaned = cleanGeometry(solid.geometry)
    if (cleaned !== solid.geometry) {
      solid.geometry.dispose()
      solid.geometry = cleaned
    }
  }

  return solids
}

/** Apply shell cuts after the ordered extrusion/boolean feature history. */
export function applyShellFeatures(
  solids: Mesh[],
  shells: ShellFeature[],
  extrudes: ExtrudeFeature[],
  sketches: Sketch[],
): Mesh[] {
  for (const shell of shells) {
    const source = [...extrudes].reverse().find((ext) => ext.sketchId === shell.sketchId && ext.operation === 'add')
    const sketch = sketches.find((item) => item.id === shell.sketchId)
    if (!source || !sketch || shell.thickness <= 0 || shell.thickness >= Math.abs(source.depth)) continue

    const directionSign = source.symmetric || source.depth > 0 ? 1 : -1
    const innerGeometry = featureGeometry(source, sketch, {
      profileInset: shell.thickness,
      axialShift: directionSign * shell.thickness,
    })
    if (!innerGeometry) continue
    const tool = new Mesh(innerGeometry)

    for (let i = 0; i < solids.length; i++) {
      const next = CSG.subtract(solids[i], tool)
      next.geometry.computeVertexNormals()
      next.geometry.computeBoundingBox()
      next.geometry.computeBoundingSphere()
      next.userData = solids[i].userData
      solids[i].geometry.dispose()
      solids[i] = next
    }
    innerGeometry.dispose()
  }
  return solids
}

export function buildModelSolidMeshes(
  extrudes: ExtrudeFeature[],
  shells: ShellFeature[],
  sketches: Sketch[],
  revolves: RevolveFeature[] = [],
  lofts: LoftFeature[] = [],
  sweeps: SweepFeature[] = [],
  patterns: PatternFeature[] = [],
  wraps: WrapFeature[] = [],
): Mesh[] {
  return applyShellFeatures(
    buildPrintableMeshes({ sketches, extrudes, revolves, lofts, sweeps, patterns, wraps }),
    shells,
    extrudes,
    sketches,
  )
}

export function buildPreviewGeometry(extrude: ExtrudeFeature, sketches: Sketch[]): BufferGeometry | null {
  const sketch = sketches.find((s) => s.id === extrude.sketchId)
  if (!sketch) return null
  return featureGeometry(extrude, sketch)
}

export function buildCutGeometries(extrudes: ExtrudeFeature[], sketches: Sketch[]): BufferGeometry[] {
  return extrudes
    .filter((e) => e.operation === 'cut')
    .flatMap((e) => {
      const sketch = sketches.find((s) => s.id === e.sketchId)
      if (!sketch) return []
      const geo = featureGeometry(e, sketch)
      if (!geo) return []
      // Skipped cut extrudes (missing/empty sketch) shift array indices —
      // tag with the originating feature id so callers don't have to zip by index.
      geo.userData.featureId = e.id
      return [geo]
    })
}

export function disposeSolidMeshes(meshes: Mesh[]) {
  for (const mesh of meshes) {
    mesh.geometry.dispose()
  }
}
