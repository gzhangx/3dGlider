import { describe, expect, it } from 'vitest'
import { encodeSTL } from '../src/lib/exportSTL'
import { setActiveSketchFont, textToSketchLines } from '../src/lib/sketchFont'
import { sketchElementsToShape } from '../src/lib/sketchToShape'
import { regularPolygonLines } from '../src/lib/polygonSketch'
import { buildWrapGeometry } from '../src/lib/wrapModel'
import { buildModelSolidMeshes, disposeSolidMeshes } from '../src/lib/solidModel'
import { presetPlanePose, type ExtrudeFeature, type PatternFeature, type Sketch, type WrapFeature } from '../src/store/modelStore'
import { cylinderFacePose, planeNormalFromPose, planePoseFromSolidFace } from '../src/lib/planePose'
import { SCENE_TO_MM } from '../src/lib/units'
import { Euler, Vector3 } from 'three'

function stlBounds(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const count = view.getUint32(80, true)
  let minX = Infinity, minY = Infinity, minZ = Infinity
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity
  for (let i = 0; i < count; i++) {
    const base = 84 + i * 50
    for (let v = 0; v < 3; v++) {
      const o = base + 12 + v * 12
      const x = view.getFloat32(o, true)
      const y = view.getFloat32(o + 4, true)
      const z = view.getFloat32(o + 8, true)
      minX = Math.min(minX, x); maxX = Math.max(maxX, x)
      minY = Math.min(minY, y); maxY = Math.max(maxY, y)
      minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z)
    }
  }
  return { count, minX, minY, minZ, maxX, maxY, maxZ }
}

describe('printable modeling', () => {
  it('turns text into closed profiles with letter holes', () => {
    const lines = textToSketchLines('O8', { x: 0, y: 0 }, 1)
    const shapes = sketchElementsToShape(lines)
    expect(shapes.length).toBeGreaterThanOrEqual(2)
    expect(shapes.some((shape) => shape.holes.length > 0)).toBe(true)
  })

  it('unions overlapping adds into one printable solid', () => {
    const a: Sketch = {
      id: 'a', plane: presetPlanePose('XY'),
      elements: [{ type: 'rect', id: 'ra', start: { x: -1, y: -1 }, end: { x: 1, y: 1 } }],
    }
    const b: Sketch = {
      id: 'b', plane: presetPlanePose('XY', 1),
      elements: [{ type: 'rect', id: 'rb', start: { x: -0.5, y: -0.5 }, end: { x: 0.5, y: 0.5 } }],
    }
    const extrudes: ExtrudeFeature[] = [
      { id: 'ea', sketchId: 'a', operation: 'add', depth: 2 },
      { id: 'eb', sketchId: 'b', operation: 'add', depth: 2 },
    ]
    const solids = buildModelSolidMeshes(extrudes, [], [a, b])
    expect(solids).toHaveLength(1)
    disposeSolidMeshes(solids)
  })

  it('patterns a radial pocket around a cylinder', () => {
    const body: Sketch = {
      id: 'body', plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'c', center: { x: 0, y: 0 }, radius: 2 }],
    }
    const pocket: Sketch = {
      id: 'pocket',
      plane: { rotation: [0, Math.PI / 2, 0], offset: 2 },
      elements: [{ type: 'rect', id: 'slot', start: { x: -0.25, y: 0.4 }, end: { x: 0.25, y: 1.2 } }],
    }
    const extrudes: ExtrudeFeature[] = [
      { id: 'cyl', sketchId: 'body', operation: 'add', depth: 3 },
      { id: 'cut', sketchId: 'pocket', operation: 'cut', depth: 0.4, direction: [-1, 0, 0] },
    ]
    const patterns: PatternFeature[] = [
      { id: 'pat', sourceId: 'cut', sourceKind: 'extrude', count: 6, angle: 360, axis: 'z' },
    ]
    const plain = buildModelSolidMeshes(extrudes.slice(0, 1), [], [body])
    const maze = buildModelSolidMeshes(extrudes, [], [body, pocket], [], [], [], patterns)
    expect(maze).toHaveLength(1)
    expect(maze[0].geometry.getAttribute('position').count)
      .toBeGreaterThan(plain[0].geometry.getAttribute('position').count)
    disposeSolidMeshes(plain)
    disposeSolidMeshes(maze)
  }, 20_000)

  it('keeps sketch Y along world Z when picking a vertical solid face', () => {
    const pose = planePoseFromSolidFace(new Vector3(1, 0, 0), new Vector3(2.44, 0, 4.2))
    const expected = cylinderFacePose(0, 2.44)
    const yAxis = new Vector3(0, 1, 0).applyEuler(new Euler(...pose.rotation, 'XYZ'))
    expect(Math.abs(planeNormalFromPose(pose).z)).toBeLessThan(0.05)
    expect(pose.offset).toBeCloseTo(expected.offset, 5)
    expect(yAxis.z).toBeGreaterThan(0.95)
  })

  it('builds a closed 12-gon for the ornament and maze base', () => {
    const sketch: Sketch = {
      id: 'poly', plane: presetPlanePose('XY'),
      elements: regularPolygonLines({ x: 0, y: 0 }, 2.55, 12),
    }
    expect(sketchElementsToShape(sketch.elements)).toHaveLength(1)
  })

  it('rotates text for vertical face engraving', () => {
    const flat = textToSketchLines('I', { x: 0, y: 0 }, 1, 0.12, 0)
    const turned = textToSketchLines('I', { x: 0, y: 0 }, 1, 0.12, -90)
    const span = (lines: typeof flat, axis: 'x' | 'y') => {
      const vals = lines.flatMap((line) => [line.start[axis], line.end[axis]])
      return Math.max(...vals) - Math.min(...vals)
    }
    expect(span(turned, 'x')).toBeGreaterThan(span(flat, 'x'))
    expect(span(turned, 'y')).toBeLessThan(span(flat, 'y') + 1e-6)
  })

  it('puts the first letter at the top of vertical face text', () => {
    const lines = textToSketchLines('AB', { x: 0, y: 0 }, 1, 0.12, -90)
    const aCount = textToSketchLines('A', { x: 0, y: 0 }, 1, 0.12, -90).length
    const centroidY = (slice: typeof lines) => {
      const ys = slice.flatMap((line) => [line.start.y, line.end.y])
      return ys.reduce((sum, y) => sum + y, 0) / ys.length
    }
    expect(centroidY(lines.slice(0, aCount))).toBeGreaterThan(centroidY(lines.slice(aCount)))

    const turned = textToSketchLines('F', { x: 0, y: 0 }, 1, 0.12, -90)
    const pts = turned.flatMap((line) => [line.start, line.end])
    const maxX = Math.max(...pts.map((p) => p.x))
    const minX = Math.min(...pts.map((p) => p.x))
    const spanY = (edge: number) => {
      const ys = pts.filter((p) => Math.abs(p.x - edge) < 0.05).map((p) => p.y)
      return Math.max(...ys) - Math.min(...ys)
    }
    // The top bar of F is wider than its foot, and -90° turns that top toward +X.
    expect(spanY(maxX)).toBeGreaterThan(spanY(minX))
  })

  it('keeps lowercase letters distinct and can switch fonts', () => {
    const mixed = textToSketchLines('Merry', { x: 0, y: 0 }, 1)
    const upper = textToSketchLines('MERRY', { x: 0, y: 0 }, 1)
    expect(mixed.length).not.toBe(upper.length)

    setActiveSketchFont('liberation-serif')
    const serif = textToSketchLines('O', { x: 0, y: 0 }, 1)
    setActiveSketchFont('liberation-sans')
    const sans = textToSketchLines('O', { x: 0, y: 0 }, 1)
    const span = (lines: typeof sans) => {
      const xs = lines.flatMap((line) => [line.start.x, line.end.x])
      return Math.max(...xs) - Math.min(...xs)
    }
    expect(span(serif)).not.toBeCloseTo(span(sans), 3)
  })

  it('updates placed text when the text string changes', async () => {
    const { useModelStore } = await import('../src/store/modelStore')
    const store = useModelStore.getState()
    store.startNewSketch('XY')
    store.placeSketchText({
      id: 'text-1',
      text: 'Merry',
      origin: { x: 0, y: 0 },
      height: 0.8,
      angleDeg: 0,
      fontId: 'liberation-sans',
      tracking: 0.12,
    })
    const before = useModelStore.getState().sketchElements.length
    expect(before).toBeGreaterThan(0)
    expect(useModelStore.getState().sketchTexts[0]?.text).toBe('Merry')

    useModelStore.getState().setSketchText('Hi')
    const after = useModelStore.getState()
    expect(after.sketchTexts[0]?.text).toBe('Hi')
    expect(after.sketchElements.length).toBeGreaterThan(0)
    expect(after.sketchElements.length).not.toBe(before)
    expect(after.sketchElements.every((el) => el.type === 'line' && el.textId === 'text-1')).toBe(true)
    store.exitSketch()
  })

  it('wrap-cuts maze channels into a cylindrical shell', () => {
    const body: Sketch = {
      id: 'body', plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'c', center: { x: 0, y: 0 }, radius: 2.08 }],
    }
    const bore: Sketch = {
      id: 'bore', plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'b', center: { x: 0, y: 0 }, radius: 1.88 }],
    }
    const maze: Sketch = {
      id: 'maze', plane: presetPlanePose('XY'),
      elements: [{ type: 'rect', id: 'slot', start: { x: -0.2, y: 2 }, end: { x: 0.2, y: 3 } }],
    }
    const wrap: WrapFeature = { id: 'w', sketchId: 'maze', radius: 2.08, depth: 0.22, operation: 'cut' }
    expect(buildWrapGeometry(wrap, [maze])).not.toBeNull()
    const plain = buildModelSolidMeshes(
      [
        { id: 'cyl', sketchId: 'body', operation: 'add', depth: 8 },
        { id: 'hole', sketchId: 'bore', operation: 'cut', depth: 8 },
      ],
      [],
      [body, bore],
    )
    const carved = buildModelSolidMeshes(
      [
        { id: 'cyl', sketchId: 'body', operation: 'add', depth: 8 },
        { id: 'hole', sketchId: 'bore', operation: 'cut', depth: 8 },
      ],
      [],
      [body, bore, maze],
      [],
      [],
      [],
      [],
      [wrap],
    )
    expect(carved).toHaveLength(1)
    expect(carved[0].geometry.getAttribute('position').count)
      .toBeGreaterThan(plain[0].geometry.getAttribute('position').count)
    disposeSolidMeshes(plain)
    disposeSolidMeshes(carved)
  }, 20_000)

  it('wrap-cuts a wide channel through the middle of the chord', () => {
    const body: Sketch = {
      id: 'body', plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'c', center: { x: 0, y: 0 }, radius: 2.08 }],
    }
    const maze: Sketch = {
      id: 'maze', plane: presetPlanePose('XY'),
      elements: [{ type: 'rect', id: 'slot', start: { x: -1.05, y: 2 }, end: { x: 1.05, y: 2.4 } }],
    }
    const wrap: WrapFeature = { id: 'w', sketchId: 'maze', radius: 2.08, depth: 0.2, operation: 'cut' }
    const carved = buildModelSolidMeshes(
      [{ id: 'cyl', sketchId: 'body', operation: 'add', depth: 8 }],
      [],
      [body, maze],
      [],
      [],
      [],
      [],
      [wrap],
    )
    expect(carved).toHaveLength(1)
    const pos = carved[0].geometry.getAttribute('position')
    let deepest = Infinity
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (Math.abs(Math.atan2(y, x)) > 0.08 || z < 1.99 || z > 2.41) continue
      deepest = Math.min(deepest, Math.hypot(x, y))
    }
    expect(deepest).toBeLessThan(1.92)
    disposeSolidMeshes(carved)
  }, 20_000)

  it('wrap-cuts touching maze channels without dropping either slot', () => {
    const body: Sketch = {
      id: 'body', plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'c', center: { x: 0, y: 0 }, radius: 2.08 }],
    }
    const maze: Sketch = {
      id: 'maze', plane: presetPlanePose('XY'),
      elements: [
        { type: 'rect', id: 'a', start: { x: -0.2, y: 2 }, end: { x: 0.2, y: 3 } },
        { type: 'rect', id: 'b', start: { x: 0.2, y: 2.3 }, end: { x: 0.8, y: 2.7 } },
      ],
    }
    const wrap: WrapFeature = { id: 'w', sketchId: 'maze', radius: 2.08, depth: 0.2, operation: 'cut' }
    const carved = buildModelSolidMeshes(
      [{ id: 'cyl', sketchId: 'body', operation: 'add', depth: 8 }],
      [],
      [body, maze],
      [],
      [],
      [],
      [],
      [wrap],
    )
    const pos = carved[0].geometry.getAttribute('position')
    const minRadiusInRect = (x0: number, x1: number, y0: number, y1: number) => {
      let nearest = Infinity
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i)
        const y = pos.getY(i)
        const z = pos.getZ(i)
        const sx = Math.atan2(y, x) * 2.08
        if (sx < x0 - 0.02 || sx > x1 + 0.02 || z < y0 - 0.02 || z > y1 + 0.02) continue
        nearest = Math.min(nearest, Math.hypot(x, y))
      }
      return nearest
    }
    expect(minRadiusInRect(-0.2, 0.2, 2, 3)).toBeLessThan(1.92)
    expect(minRadiusInRect(0.2, 0.8, 2.3, 2.7)).toBeLessThan(1.92)
    disposeSolidMeshes(carved)
  }, 20_000)

  it('places a wrap from axis, origin, offset, and angle', () => {
    const maze: Sketch = {
      id: 'maze', plane: presetPlanePose('XY'),
      elements: [{ type: 'rect', id: 'slot', start: { x: -0.05, y: 1.95 }, end: { x: 0.05, y: 2.05 } }],
    }
    const centroid = (wrap: WrapFeature) => {
      const geo = buildWrapGeometry(wrap, [maze])
      expect(geo).not.toBeNull()
      const pos = geo!.getAttribute('position')
      let x = 0, y = 0, z = 0
      for (let i = 0; i < pos.count; i++) {
        x += pos.getX(i)
        y += pos.getY(i)
        z += pos.getZ(i)
      }
      geo!.dispose()
      return { x: x / pos.count, y: y / pos.count, z: z / pos.count }
    }

    const base = centroid({ id: 'w0', sketchId: 'maze', radius: 2, depth: 0.2, operation: 'cut' })
    expect(base.x).toBeGreaterThan(1.6)
    expect(Math.abs(base.y)).toBeLessThan(0.2)
    expect(base.z).toBeGreaterThan(1.8)
    expect(base.z).toBeLessThan(2.2)

    const turned = centroid({ id: 'w1', sketchId: 'maze', radius: 2, depth: 0.2, operation: 'cut', angle: 90 })
    expect(turned.y).toBeGreaterThan(1.6)
    expect(Math.abs(turned.x)).toBeLessThan(0.2)

    const raised = centroid({ id: 'w2', sketchId: 'maze', radius: 2, depth: 0.2, operation: 'cut', offset: 1 })
    expect(raised.z).toBeGreaterThan(2.8)
    expect(raised.z).toBeLessThan(3.2)

    const alongX = centroid({ id: 'w3', sketchId: 'maze', radius: 2, depth: 0.2, operation: 'cut', axis: 'x' })
    expect(alongX.x).toBeGreaterThan(1.8)
    expect(alongX.x).toBeLessThan(2.2)
    expect(alongX.y).toBeGreaterThan(1.6)

    const moved = centroid({
      id: 'w4', sketchId: 'maze', radius: 2, depth: 0.2, operation: 'cut', origin: [1, 0, 0],
    })
    expect(moved.x).toBeGreaterThan(2.6)
    expect(Math.abs(moved.y)).toBeLessThan(0.2)
  })

  it('exports a millimetre STL that PrusaSlicer can size correctly', () => {
    const sketch: Sketch = {
      id: 'box', plane: presetPlanePose('XY'),
      elements: [{ type: 'rect', id: 'r', start: { x: -1, y: -1 }, end: { x: 1, y: 1 } }],
    }
    const bytes = encodeSTL({
      extrudes: [{ id: 'e', sketchId: 'box', operation: 'add', depth: 2 }],
      revolves: [],
      lofts: [],
      sweeps: [],
      shells: [],
      sketches: [sketch],
    })
    expect(bytes).not.toBeNull()
    const bounds = stlBounds(bytes!)
    expect(bounds.count).toBeGreaterThan(10)
    expect(bounds.maxX - bounds.minX).toBeCloseTo(2 * SCENE_TO_MM, 3)
    expect(bounds.maxY - bounds.minY).toBeCloseTo(2 * SCENE_TO_MM, 3)
    expect(bounds.maxZ - bounds.minZ).toBeCloseTo(2 * SCENE_TO_MM, 3)
  })
})
