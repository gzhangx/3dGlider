import { BufferGeometry, Float32BufferAttribute, ShapeGeometry } from 'three'
import type { Sketch, WrapFeature } from '../store/modelStore'
import { sketchElementsToShape } from './sketchToShape'

const WRAP_OVERCUT = 0.04

function mapToCylinder(x: number, y: number, radius: number): [number, number, number] {
  const theta = x / Math.max(radius, 1e-6)
  return [radius * Math.cos(theta), radius * Math.sin(theta), y]
}

function edgeKey(a: number, b: number) {
  return a < b ? `${a}:${b}` : `${b}:${a}`
}

/**
 * Wrap an XY sketch onto a Z-axis cylinder.
 * Sketch X is arc length, sketch Y is height along Z.
 */
export function buildWrapGeometry(wrap: WrapFeature, sketches: Sketch[]): BufferGeometry | null {
  const sketch = sketches.find((s) => s.id === wrap.sketchId)
  if (!sketch) return null
  const shapes = sketchElementsToShape(sketch.elements)
  if (shapes.length === 0) return null

  const radius = Math.abs(wrap.radius)
  const depth = Math.abs(wrap.depth)
  if (radius < 1e-4 || depth < 1e-4) return null

  const cut = wrap.operation === 'cut'
  const outerR = cut ? radius + WRAP_OVERCUT : radius + depth
  const innerR = cut ? Math.max(radius - depth, radius * 0.05) : radius

  const positions: number[] = []

  for (const shape of shapes) {
    const flat = new ShapeGeometry(shape, 12)
    const pos = flat.getAttribute('position')
    const index = flat.getIndex()
    const triCount = index ? index.count / 3 : pos.count / 3
    const read = (i: number) => {
      const vi = index ? index.getX(i) : i
      return { x: pos.getX(vi), y: pos.getY(vi) }
    }

    const edgeUse = new Map<string, { a: number; b: number; count: number }>()
    const vertKey = (x: number, y: number) => `${x.toFixed(5)},${y.toFixed(5)}`
    const verts: Array<{ x: number; y: number }> = []
    const vertIndex = new Map<string, number>()
    const idOf = (x: number, y: number) => {
      const key = vertKey(x, y)
      const existing = vertIndex.get(key)
      if (existing !== undefined) return existing
      const id = verts.length
      verts.push({ x, y })
      vertIndex.set(key, id)
      return id
    }

    for (let t = 0; t < triCount; t++) {
      const a = read(t * 3)
      const b = read(t * 3 + 1)
      const c = read(t * 3 + 2)
      const ia = idOf(a.x, a.y)
      const ib = idOf(b.x, b.y)
      const ic = idOf(c.x, c.y)
      const outerA = mapToCylinder(a.x, a.y, outerR)
      const outerB = mapToCylinder(b.x, b.y, outerR)
      const outerC = mapToCylinder(c.x, c.y, outerR)
      const innerA = mapToCylinder(a.x, a.y, innerR)
      const innerB = mapToCylinder(b.x, b.y, innerR)
      const innerC = mapToCylinder(c.x, c.y, innerR)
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
      const outerA = mapToCylinder(a.x, a.y, outerR)
      const outerB = mapToCylinder(b.x, b.y, outerR)
      const innerA = mapToCylinder(a.x, a.y, innerR)
      const innerB = mapToCylinder(b.x, b.y, innerR)
      positions.push(...outerA, ...innerA, ...outerB)
      positions.push(...outerB, ...innerA, ...innerB)
    }

    flat.dispose()
  }

  if (positions.length < 9) return null
  const merged = new BufferGeometry()
  merged.setAttribute('position', new Float32BufferAttribute(positions, 3))
  merged.computeVertexNormals()
  merged.computeBoundingBox()
  merged.computeBoundingSphere()
  return merged
}
