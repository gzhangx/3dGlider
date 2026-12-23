import { BufferGeometry, Euler, Float32BufferAttribute, Shape, ShapeGeometry, Vector3 } from 'three'
import type { CrossSection } from 'manifold-3d'
import type { Sketch, SketchLine, WrapFeature } from '../store/modelStore'
import { requireManifold } from './manifoldBoolean'
import { sketchElementsToShape } from './sketchToShape'
import { planeOriginFromPose } from './planePose'

const WRAP_OVERCUT = 0.04
const WRAP_CHORD = 0.015

type Point2 = { x: number; y: number }
type Triangle2 = [Point2, Point2, Point2]
type Contour = Array<[number, number]>

interface WrapFrame {
  origin: Vector3
  axis: Vector3
  u: Vector3
  v: Vector3
  offset: number
  angleRad: number
}

function axisBasis(axis: Vector3): { u: Vector3; v: Vector3 } {
  const dir = axis.clone().normalize()
  if (Math.abs(dir.z) > 0.9) {
    const u = new Vector3(1, 0, 0)
    const v = new Vector3().crossVectors(dir, u).normalize()
    u.crossVectors(v, dir).normalize()
    return { u, v }
  }
  if (Math.abs(dir.x) > 0.9) {
    const u = new Vector3(0, 1, 0)
    const v = new Vector3().crossVectors(dir, u).normalize()
    u.crossVectors(v, dir).normalize()
    return { u, v }
  }
  if (Math.abs(dir.y) > 0.9) {
    const u = new Vector3(1, 0, 0)
    const v = new Vector3().crossVectors(dir, u).normalize()
    u.crossVectors(v, dir).normalize()
    return { u, v }
  }
  const helper = Math.abs(dir.z) < 0.9 ? new Vector3(0, 0, 1) : new Vector3(1, 0, 0)
  const u = new Vector3().crossVectors(helper, dir).normalize()
  const v = new Vector3().crossVectors(dir, u).normalize()
  return { u, v }
}

function lineAxis(sketch: Sketch, elementId: string): { origin: Vector3; axis: Vector3 } | null {
  const el = sketch.elements.find((e) => e.id === elementId && e.type === 'line') as SketchLine | undefined
  if (!el) return null
  const euler = new Euler(...sketch.plane.rotation, 'XYZ')
  const planeOrigin = planeOriginFromPose(sketch.plane)
  const toWorld = (p: { x: number; y: number }) =>
    new Vector3(p.x, p.y, 0).applyEuler(euler).add(planeOrigin)
  const origin = toWorld(el.start)
  const axis = toWorld(el.end).sub(origin)
  if (axis.length() < 1e-8) return null
  return { origin, axis: axis.normalize() }
}

export function resolveWrapFrame(wrap: WrapFeature, sketches: Sketch[]): WrapFrame | null {
  const axisType = wrap.axis ?? 'z'
  let origin = new Vector3(...(wrap.origin ?? [0, 0, 0]))
  let axis = new Vector3(0, 0, 1)
  if (axisType === 'x') axis = new Vector3(1, 0, 0)
  else if (axisType === 'y') axis = new Vector3(0, 1, 0)
  else if (axisType === 'z') axis = new Vector3(0, 0, 1)
  else {
    const elementId = wrap.axisElementId
    if (!elementId) return null
    const host = wrap.axisSketchId
      ? sketches.find((s) => s.id === wrap.axisSketchId)
      : sketches.find((s) => s.elements.some((e) => e.id === elementId))
    if (!host) return null
    const line = lineAxis(host, elementId)
    if (!line) return null
    origin = line.origin
    axis = line.axis
  }
  const { u, v } = axisBasis(axis)
  return {
    origin,
    axis,
    u,
    v,
    offset: wrap.offset ?? 0,
    angleRad: ((wrap.angle ?? 0) * Math.PI) / 180,
  }
}

function mapToCylinder(
  x: number,
  y: number,
  surfaceRadius: number,
  wrapRadius: number,
  frame: WrapFrame,
): [number, number, number] {
  const theta = x / Math.max(wrapRadius, 1e-6) + frame.angleRad
  const height = y + frame.offset
  const radial = frame.u.clone().multiplyScalar(surfaceRadius * Math.cos(theta))
    .add(frame.v.clone().multiplyScalar(surfaceRadius * Math.sin(theta)))
  const point = frame.origin.clone()
    .add(frame.axis.clone().multiplyScalar(height))
    .add(radial)
  return [point.x, point.y, point.z]
}

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

function pointKey(point: Point2) {
  return `${point.x.toFixed(6)},${point.y.toFixed(6)}`
}

function undirectedEdgeKey(a: Point2, b: Point2) {
  const ka = pointKey(a)
  const kb = pointKey(b)
  return ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`
}

function midpoint(a: Point2, b: Point2): Point2 {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function maxWrapSpan(radius: number) {
  // Keep cylindrical chord error near WRAP_CHORD so a wide channel still
  // reaches through the wrap overcut instead of collapsing into a flat facet.
  const r = Math.max(radius, 1e-6)
  return Math.max(0.04, Math.sqrt(8 * r * WRAP_CHORD))
}

function dropDuplicateClose(points: Contour): Contour {
  if (points.length < 2) return points
  const first = points[0]
  const last = points[points.length - 1]
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) return points.slice(0, -1)
  return points
}

function shapeContours(shape: Shape): Contour[] {
  const sample = (path: Shape) => dropDuplicateClose(path.getPoints(24).map((point) => [point.x, point.y] as [number, number]))
  return [sample(shape), ...shape.holes.map((hole) => sample(hole as Shape))].filter((contour) => contour.length >= 3)
}

function polygonArea(points: Contour) {
  let area = 0
  for (let i = 0; i < points.length; i++) {
    const [x0, y0] = points[i]
    const [x1, y1] = points[(i + 1) % points.length]
    area += x0 * y1 - x1 * y0
  }
  return area / 2
}

function contourToPath(points: Contour) {
  const path = new Shape()
  path.moveTo(points[0][0], points[0][1])
  for (let i = 1; i < points.length; i++) path.lineTo(points[i][0], points[i][1])
  path.closePath()
  return path
}

function unionWrapShapes(shapes: Shape[]): Shape[] {
  const kernel = requireManifold()
  const sections: CrossSection[] = []
  try {
    for (const shape of shapes) {
      const contours = shapeContours(shape)
      if (contours.length === 0) continue
      const section = kernel.CrossSection.evenOdd(contours)
      if (!section.isEmpty()) sections.push(section)
      else section.delete()
    }
    if (sections.length === 0) return []
    const united = sections.length === 1 ? sections[0] : kernel.CrossSection.union(sections)
    const islands = united.decompose()
    const merged: Shape[] = []
    for (const island of islands) {
      const polygons = island.toPolygons()
        .map((polygon) => dropDuplicateClose(polygon.map((point) => [point[0], point[1]] as [number, number])))
        .filter((polygon) => polygon.length >= 3)
        .sort((a, b) => Math.abs(polygonArea(b)) - Math.abs(polygonArea(a)))
      if (polygons.length > 0) {
        const outer = contourToPath(polygons[0])
        for (const hole of polygons.slice(1)) outer.holes.push(contourToPath(hole))
        merged.push(outer)
      }
      island.delete()
    }
    if (united !== sections[0]) united.delete()
    return merged
  } finally {
    for (const section of sections) section.delete()
  }
}

function triangulateShape(shape: Shape): Triangle2[] {
  const flat = new ShapeGeometry(shape, 12)
  const pos = flat.getAttribute('position')
  const index = flat.getIndex()
  const triCount = index ? index.count / 3 : pos.count / 3
  const read = (i: number): Point2 => {
    const vi = index ? index.getX(i) : i
    return { x: pos.getX(vi), y: pos.getY(vi) }
  }
  const triangles: Triangle2[] = []
  for (let t = 0; t < triCount; t++) {
    triangles.push([read(t * 3), read(t * 3 + 1), read(t * 3 + 2)])
  }
  flat.dispose()
  return triangles
}

function splitTriangle(triangle: Triangle2, splits: Map<string, Point2>): Triangle2[] {
  const [a, b, c] = triangle
  const ab = splits.get(undirectedEdgeKey(a, b))
  const bc = splits.get(undirectedEdgeKey(b, c))
  const ca = splits.get(undirectedEdgeKey(c, a))
  const count = Number(Boolean(ab)) + Number(Boolean(bc)) + Number(Boolean(ca))
  if (count === 0) return [triangle]
  if (count === 3 && ab && bc && ca) {
    return [
      [a, ab, ca],
      [ab, b, bc],
      [ca, bc, c],
      [ab, bc, ca],
    ]
  }
  if (count === 1) {
    if (ab) return [[a, ab, c], [ab, b, c]]
    if (bc) return [[b, bc, a], [bc, c, a]]
    return [[c, ca!, b], [ca!, a, b]]
  }
  if (ab && bc) return [[b, bc, ab], [a, ab, c], [ab, bc, c]]
  if (bc && ca) return [[c, ca, bc], [b, bc, a], [bc, ca, a]]
  return [[a, ab!, ca!], [c, ca!, b], [ca!, ab!, b]]
}

function subdivideTriangles(triangles: Triangle2[], maxSpan: number): Triangle2[] {
  let current = triangles
  for (let pass = 0; pass < 12; pass++) {
    const splits = new Map<string, Point2>()
    for (const [a, b, c] of current) {
      for (const [u, v] of [[a, b], [b, c], [c, a]] as Array<[Point2, Point2]>) {
        if (Math.abs(u.x - v.x) > maxSpan) splits.set(undirectedEdgeKey(u, v), midpoint(u, v))
      }
    }
    if (splits.size === 0) break
    current = current.flatMap((triangle) => splitTriangle(triangle, splits))
  }
  return current
}

function appendWrappedShape(
  positions: number[],
  shape: Shape,
  outerR: number,
  innerR: number,
  wrapRadius: number,
  maxSpan: number,
  frame: WrapFrame,
) {
  const triangles = subdivideTriangles(triangulateShape(shape), maxSpan)
  const edgeUse = new Map<string, { a: number; b: number; count: number }>()
  const verts: Point2[] = []
  const vertIndex = new Map<string, number>()
  const idOf = (point: Point2) => {
    const key = pointKey(point)
    const existing = vertIndex.get(key)
    if (existing !== undefined) return existing
    const id = verts.length
    verts.push(point)
    vertIndex.set(key, id)
    return id
  }

  for (const [a, b, c] of triangles) {
    const ia = idOf(a)
    const ib = idOf(b)
    const ic = idOf(c)
    const outerA = mapToCylinder(a.x, a.y, outerR, wrapRadius, frame)
    const outerB = mapToCylinder(b.x, b.y, outerR, wrapRadius, frame)
    const outerC = mapToCylinder(c.x, c.y, outerR, wrapRadius, frame)
    const innerA = mapToCylinder(a.x, a.y, innerR, wrapRadius, frame)
    const innerB = mapToCylinder(b.x, b.y, innerR, wrapRadius, frame)
    const innerC = mapToCylinder(c.x, c.y, innerR, wrapRadius, frame)
    positions.push(...outerA, ...outerB, ...outerC)
    positions.push(...innerA, ...innerC, ...innerB)

    for (const [u, v] of [[ia, ib], [ib, ic], [ic, ia]] as Array<[number, number]>) {
      const key = edgeKey(u, v)
      const prev = edgeUse.get(key)
      if (prev) prev.count += 1
      else edgeUse.set(key, { a: u, b: v, count: 1 })
    }
  }

  for (const edge of edgeUse.values()) {
    if (edge.count !== 1) continue
    const a = verts[edge.a]
    const b = verts[edge.b]
    const outerA = mapToCylinder(a.x, a.y, outerR, wrapRadius, frame)
    const outerB = mapToCylinder(b.x, b.y, outerR, wrapRadius, frame)
    const innerA = mapToCylinder(a.x, a.y, innerR, wrapRadius, frame)
    const innerB = mapToCylinder(b.x, b.y, innerR, wrapRadius, frame)
    positions.push(...outerA, ...innerA, ...outerB)
    positions.push(...outerB, ...innerA, ...innerB)
  }
}

/**
 * Wrap a sketch onto a cylinder.
 * Sketch X is arc length around the axis, sketch Y is height along the axis.
 * Axis, origin, axial offset, and start angle default to Z through the world origin.
 */
export function buildWrapGeometry(wrap: WrapFeature, sketches: Sketch[]): BufferGeometry | null {
  const sketch = sketches.find((s) => s.id === wrap.sketchId)
  if (!sketch) return null
  const rawShapes = sketchElementsToShape(sketch.elements)
  if (rawShapes.length === 0) return null
  const shapes = unionWrapShapes(rawShapes)
  if (shapes.length === 0) return null
  const frame = resolveWrapFrame(wrap, sketches)
  if (!frame) return null

  const radius = Math.abs(wrap.radius)
  const depth = Math.abs(wrap.depth)
  if (radius < 1e-4 || depth < 1e-4) return null

  const cut = wrap.operation === 'cut'
  const outerR = cut ? radius + WRAP_OVERCUT : radius + depth
  const innerR = cut ? Math.max(radius - depth, radius * 0.05) : radius
  const maxSpan = maxWrapSpan(Math.max(outerR, innerR))

  const positions: number[] = []
  for (const shape of shapes) {
    appendWrappedShape(positions, shape, outerR, innerR, radius, maxSpan, frame)
  }

  if (positions.length < 9) return null
  const merged = new BufferGeometry()
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3))
  merged.computeVertexNormals()
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}
