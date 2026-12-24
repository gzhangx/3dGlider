import { Mesh, BufferGeometry, ExtrudeGeometry, Matrix4, Euler, Vector3, Quaternion, Shape } from 'three'
import {
  extrudePolygons, geometryToManifold, manifoldToGeometry, requireManifold,
  scaleManifold, transformManifold, translateManifold, type SolidManifold,
} from './manifoldBoolean'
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

function shapeContours(shapes: Shape[], segments: number): Array<Array<[number, number]>> {
  const sample = (path: Shape) => path.getPoints(segments).map((point) => [point.x, point.y] as [number, number])
  const contours: Array<Array<[number, number]>> = []
  for (const shape of shapes) {
    contours.push(sample(shape))
    for (const hole of shape.holes) contours.push(sample(hole as Shape))
  }
  return contours
}

function featureManifold(
  ext: ExtrudeFeature,
  sketch: Sketch,
  options: FeatureGeometryOptions = {},
): SolidManifold | null {
  const shapes = sketchElementsToShape(sketch.elements)
  if (shapes.length === 0) return null

  const depth = Math.abs(ext.depth)
  let solid = extrudePolygons(shapeContours(shapes, profileCurveSegments(sketch.elements) * 2), depth)
  if (!solid) return null

  if (options.profileInset) {
    const bounds = profileBounds(shapes)
    if (!bounds) {
      solid.delete()
      return null
    }
    const width = bounds.maxX - bounds.minX
    const height = bounds.maxY - bounds.minY
    if (width <= options.profileInset * 2 || height <= options.profileInset * 2) {
      solid.delete()
      return null
    }
    const cx = (bounds.minX + bounds.maxX) / 2
    const cy = (bounds.minY + bounds.maxY) / 2
    solid = translateManifold(solid, -cx, -cy, 0)
    solid = scaleManifold(solid, (width - options.profileInset * 2) / width, (height - options.profileInset * 2) / height, 1)
    solid = translateManifold(solid, cx, cy, 0)
  }
  if (ext.symmetric) {
    solid = translateManifold(solid, 0, 0, -depth / 2)
  } else if (ext.depth < 0) {
    solid = translateManifold(solid, 0, 0, -depth)
  }
  if (options.axialShift) solid = translateManifold(solid, 0, 0, options.axialShift)

  const [rx, ry, rz] = sketch.plane.rotation
  const [px, py, pz] = planeOffsetPosition(sketch.plane.rotation, sketch.plane.offset)
  const matrix = new Matrix4()
  matrix.makeRotationFromEuler(new Euler(rx, ry, rz, 'XYZ'))
  matrix.setPosition(px, py, pz)
  solid = transformManifold(solid, matrix.elements)

  if (ext.direction) {
    const dir = new Vector3(...ext.direction)
    if (dir.length() > 1e-6) {
      dir.normalize()
      const planeNormal = new Vector3(0, 0, 1).applyEuler(new Euler(rx, ry, rz, 'XYZ')).normalize()
      const alignment = planeNormal.dot(dir)
      if (alignment < -1 + 1e-6 && !ext.symmetric) {
        solid = translateManifold(solid, -planeNormal.x * depth, -planeNormal.y * depth, -planeNormal.z * depth)
      } else if (1 - Math.abs(alignment) > 1e-6) {
        const quaternion = new Quaternion().setFromUnitVectors(planeNormal, dir)
        const rotation = new Matrix4().makeRotationFromQuaternion(quaternion)
        const toOrigin = new Matrix4().makeTranslation(-px, -py, -pz)
        const fromOrigin = new Matrix4().makeTranslation(px, py, pz)
        solid = transformManifold(solid, fromOrigin.multiply(rotation).multiply(toOrigin).elements)
      }
    }
  }
  return solid
}

function cutExtrudeManifold(ext: ExtrudeFeature, sketch: Sketch): SolidManifold | null {
  const sign = ext.depth < 0 ? -1 : 1
  const overcut = cutOvercut(ext.depth)
  const grown: ExtrudeFeature = { ...ext, depth: ext.depth + sign * overcut * 2 }
  const solid = featureManifold(grown, sketch)
  if (!solid) return null
  const axis = extrusionAxis(ext, sketch)
  return translateManifold(solid, -axis.x * overcut, -axis.y * overcut, -axis.z * overcut)
}

function geometryManifold(geometry: BufferGeometry | null): SolidManifold | null {
  if (!geometry) return null
  try {
    return geometryToManifold(geometry)
  } finally {
    geometry.dispose()
  }
}

interface BuiltSolid {
  solid: SolidManifold
  featureId: string
}

function unionSolid(solids: BuiltSolid[], tool: SolidManifold, featureId: string): BuiltSolid[] {
  if (solids.length === 0) return [{ solid: tool, featureId }]
  try {
    let next = solids[0].solid.add(tool)
    solids[0].solid.delete()
    tool.delete()
    for (let i = 1; i < solids.length; i++) {
      const merged = next.add(solids[i].solid)
      next.delete()
      solids[i].solid.delete()
      next = merged
    }
    return [{ solid: next, featureId: solids[0].featureId }]
  } catch (err) {
    console.warn('Solid union failed; keeping separate solid', err)
    solids.push({ solid: tool, featureId })
    return solids
  }
}

function subtractSolid(solids: BuiltSolid[], tool: SolidManifold): BuiltSolid[] {
  if (solids.length === 0) {
    tool.delete()
    return solids
  }
  for (let i = 0; i < solids.length; i++) {
    try {
      const next = solids[i].solid.subtract(tool)
      solids[i].solid.delete()
      solids[i] = { solid: next, featureId: solids[i].featureId }
    } catch (err) {
      console.warn('Solid subtract failed', err)
    }
  }
  tool.delete()
  return solids
}

function rotatedManifold(solid: SolidManifold, axis: 'x' | 'y' | 'z', angleRad: number): SolidManifold {
  const matrix = new Matrix4()
  if (axis === 'x') matrix.makeRotationX(angleRad)
  else if (axis === 'y') matrix.makeRotationY(angleRad)
  else matrix.makeRotationZ(angleRad)
  return solid.transform(Array.from(matrix.elements) as [number, number, number, number, number, number, number, number, number, number, number, number, number, number, number, number])
}

function solidsToMeshes(solids: BuiltSolid[]): Mesh[] {
  return solids.map(({ solid, featureId }) => {
    const mesh = new Mesh(manifoldToGeometry(solid))
    mesh.userData.featureId = featureId
    solid.delete()
    return mesh
  })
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

function sourceManifold(
  pattern: PatternFeature,
  input: PrintableModelInput,
): { solid: SolidManifold; operation: 'add' | 'cut' } | null {
  const { sketches } = input
  if (pattern.sourceKind === 'extrude') {
    const ext = input.extrudes.find((e) => e.id === pattern.sourceId)
    const sketch = ext ? sketches.find((s) => s.id === ext.sketchId) : undefined
    if (!ext || !sketch) return null
    const solid = ext.operation === 'cut' ? cutExtrudeManifold(ext, sketch) : featureManifold(ext, sketch)
    return solid ? { solid, operation: ext.operation } : null
  }
  if (pattern.sourceKind === 'revolve') {
    const rev = (input.revolves ?? []).find((r) => r.id === pattern.sourceId)
    if (!rev) return null
    const solid = geometryManifold(buildRevolveGeometry(rev, sketches))
    return solid ? { solid, operation: rev.operation === 'cut' ? 'cut' : 'add' } : null
  }
  if (pattern.sourceKind === 'loft') {
    const loft = (input.lofts ?? []).find((l) => l.id === pattern.sourceId)
    if (!loft) return null
    const solid = geometryManifold(buildLoftGeometry(loft, sketches))
    return solid ? { solid, operation: loft.operation } : null
  }
  const sweep = (input.sweeps ?? []).find((s) => s.id === pattern.sourceId)
  if (!sweep) return null
  const solid = geometryManifold(buildSweepGeometry(sweep, sketches))
  return solid ? { solid, operation: sweep.operation } : null
}

/**
 * Build final solid meshes by applying features in order:
 * - add: union into the printable body
 * - cut: subtract volume from current solids (pocket behavior)
 */
export function buildSolidMeshes(extrudes: ExtrudeFeature[], sketches: Sketch[]): Mesh[] {
  return buildPrintableMeshes({ sketches, extrudes })
}

function buildPrintableSolids(input: PrintableModelInput): BuiltSolid[] {
  requireManifold()
  const sketches = input.sketches
  let solids: BuiltSolid[] = []

  const applyFeature = (solid: SolidManifold | null, operation: 'add' | 'cut', featureId: string) => {
    if (!solid) return
    if (operation === 'cut') solids = subtractSolid(solids, solid)
    else solids = unionSolid(solids, solid, featureId)
  }

  for (const ext of input.extrudes) {
    const sketch = sketches.find((s) => s.id === ext.sketchId)
    if (!sketch) continue
    const solid = ext.operation === 'cut' ? cutExtrudeManifold(ext, sketch) : featureManifold(ext, sketch)
    applyFeature(solid, ext.operation, ext.id)
  }

  for (const rev of input.revolves ?? []) {
    applyFeature(geometryManifold(buildRevolveGeometry(rev, sketches)), rev.operation === 'cut' ? 'cut' : 'add', rev.id)
  }
  for (const loft of input.lofts ?? []) {
    applyFeature(geometryManifold(buildLoftGeometry(loft, sketches)), loft.operation, loft.id)
  }
  for (const sweep of input.sweeps ?? []) {
    applyFeature(geometryManifold(buildSweepGeometry(sweep, sketches)), sweep.operation, sweep.id)
  }

  for (const wrap of input.wraps ?? []) {
    applyFeature(geometryManifold(buildWrapGeometry(wrap, sketches)), wrap.operation, wrap.id)
  }

  for (const pattern of input.patterns ?? []) {
    const source = sourceManifold(pattern, input)
    if (!source) continue
    const count = Math.max(2, Math.round(pattern.count))
    const step = ((pattern.angle || 360) / count) * Math.PI / 180
    for (let i = 1; i < count; i++) {
      applyFeature(rotatedManifold(source.solid, pattern.axis, step * i), source.operation, `${pattern.id}:${i}`)
    }
    source.solid.delete()
  }

  return solids
}

export function buildPrintableMeshes(input: PrintableModelInput): Mesh[] {
  return solidsToMeshes(buildPrintableSolids(input))
}

function applyShellSolids(
  solids: BuiltSolid[],
  shells: ShellFeature[],
  extrudes: ExtrudeFeature[],
  sketches: Sketch[],
): BuiltSolid[] {
  for (const shell of shells) {
    const source = [...extrudes].reverse().find((ext) => ext.sketchId === shell.sketchId && ext.operation === 'add')
    const sketch = sketches.find((item) => item.id === shell.sketchId)
    if (!source || !sketch || shell.thickness <= 0 || shell.thickness >= Math.abs(source.depth)) continue

    const directionSign = source.symmetric || source.depth > 0 ? 1 : -1
    const tool = featureManifold(source, sketch, {
      profileInset: shell.thickness,
      axialShift: directionSign * shell.thickness,
    })
    if (!tool) continue
    solids = subtractSolid(solids, tool)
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
  requireManifold()
  const built = solids.map((mesh) => ({
    solid: geometryToManifold(mesh.geometry),
    featureId: String(mesh.userData.featureId ?? ''),
  }))
  for (const mesh of solids) mesh.geometry.dispose()
  return solidsToMeshes(applyShellSolids(built, shells, extrudes, sketches))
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
  return solidsToMeshes(applyShellSolids(
    buildPrintableSolids({ sketches, extrudes, revolves, lofts, sweeps, patterns, wraps }),
    shells,
    extrudes,
    sketches,
  ))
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

export interface FeatureHighlightGeometry {
  geometry: BufferGeometry
  operation: 'add' | 'cut'
}

function rotateHighlightGeometry(geometry: BufferGeometry, axis: 'x' | 'y' | 'z', angleRad: number): BufferGeometry {
  const rotated = geometry.clone()
  if (axis === 'x') rotated.rotateX(angleRad)
  else if (axis === 'y') rotated.rotateY(angleRad)
  else rotated.rotateZ(angleRad)
  return rotated
}

function patternSourceHighlight(
  pattern: PatternFeature,
  sketches: Sketch[],
  extrudes: ExtrudeFeature[],
  revolves: RevolveFeature[],
  lofts: LoftFeature[],
  sweeps: SweepFeature[],
): FeatureHighlightGeometry | null {
  if (pattern.sourceKind === 'extrude') {
    const ext = extrudes.find((e) => e.id === pattern.sourceId)
    const geometry = ext ? buildPreviewGeometry(ext, sketches) : null
    return geometry && ext ? { geometry, operation: ext.operation } : null
  }
  if (pattern.sourceKind === 'revolve') {
    const rev = revolves.find((r) => r.id === pattern.sourceId)
    const geometry = rev ? buildRevolveGeometry(rev, sketches) : null
    return geometry && rev ? { geometry, operation: rev.operation === 'cut' ? 'cut' : 'add' } : null
  }
  if (pattern.sourceKind === 'loft') {
    const loft = lofts.find((l) => l.id === pattern.sourceId)
    const geometry = loft ? buildLoftGeometry(loft, sketches) : null
    return geometry && loft ? { geometry, operation: loft.operation } : null
  }
  const sweep = sweeps.find((s) => s.id === pattern.sourceId)
  const geometry = sweep ? buildSweepGeometry(sweep, sketches) : null
  return geometry && sweep ? { geometry, operation: sweep.operation } : null
}

function shellHighlightGeometry(
  shell: ShellFeature,
  extrudes: ExtrudeFeature[],
  sketches: Sketch[],
): BufferGeometry | null {
  const source = [...extrudes].reverse().find((ext) => ext.sketchId === shell.sketchId && ext.operation === 'add')
  const sketch = sketches.find((item) => item.id === shell.sketchId)
  if (!source || !sketch || shell.thickness <= 0 || shell.thickness >= Math.abs(source.depth)) return null
  const directionSign = source.symmetric || source.depth > 0 ? 1 : -1
  return featureGeometry(source, sketch, {
    profileInset: shell.thickness,
    axialShift: directionSign * shell.thickness,
  })
}

/** Overlay geometry for a feature-tree hover, independent of the combined CSG mesh. */
export function buildFeatureHighlightGeometries(
  featureId: string,
  sketches: Sketch[],
  extrudes: ExtrudeFeature[],
  revolves: RevolveFeature[] = [],
  lofts: LoftFeature[] = [],
  sweeps: SweepFeature[] = [],
  shells: ShellFeature[] = [],
  patterns: PatternFeature[] = [],
  wraps: WrapFeature[] = [],
): FeatureHighlightGeometry[] {
  const ext = extrudes.find((e) => e.id === featureId)
  if (ext) {
    const geometry = buildPreviewGeometry(ext, sketches)
    return geometry ? [{ geometry, operation: ext.operation }] : []
  }

  const rev = revolves.find((r) => r.id === featureId)
  if (rev) {
    const geometry = buildRevolveGeometry(rev, sketches)
    return geometry ? [{ geometry, operation: rev.operation === 'cut' ? 'cut' : 'add' }] : []
  }

  const loft = lofts.find((l) => l.id === featureId)
  if (loft) {
    const geometry = buildLoftGeometry(loft, sketches)
    return geometry ? [{ geometry, operation: loft.operation }] : []
  }

  const sweep = sweeps.find((s) => s.id === featureId)
  if (sweep) {
    const geometry = buildSweepGeometry(sweep, sketches)
    return geometry ? [{ geometry, operation: sweep.operation }] : []
  }

  const wrap = wraps.find((w) => w.id === featureId)
  if (wrap) {
    const geometry = buildWrapGeometry(wrap, sketches)
    return geometry ? [{ geometry, operation: wrap.operation }] : []
  }

  const shell = shells.find((s) => s.id === featureId)
  if (shell) {
    const geometry = shellHighlightGeometry(shell, extrudes, sketches)
    return geometry ? [{ geometry, operation: 'cut' }] : []
  }

  const pattern = patterns.find((p) => p.id === featureId)
  if (!pattern) return []
  const source = patternSourceHighlight(pattern, sketches, extrudes, revolves, lofts, sweeps)
  if (!source) return []
  const count = Math.max(2, Math.round(pattern.count))
  const step = ((pattern.angle || 360) / count) * Math.PI / 180
  const highlights: FeatureHighlightGeometry[] = []
  for (let i = 1; i < count; i++) {
    highlights.push({
      geometry: rotateHighlightGeometry(source.geometry, pattern.axis, step * i),
      operation: source.operation,
    })
  }
  source.geometry.dispose()
  return highlights
}

export function disposeSolidMeshes(meshes: Mesh[]) {
  for (const mesh of meshes) {
    mesh.geometry.dispose()
  }
}
