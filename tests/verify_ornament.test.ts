import { describe, expect, it } from 'vitest'
import { Euler, Matrix4, Vector3 } from 'three'
import { cylinderFacePose, planeOriginFromPose } from '../src/lib/planePose'
import { regularPolygonLines } from '../src/lib/polygonSketch'
import { textToSketchLines } from '../src/lib/sketchFont'
import { sketchElementsToShape } from '../src/lib/sketchToShape'
import { buildModelSolidMeshes, disposeSolidMeshes } from '../src/lib/solidModel'
import { presetPlanePose, type ExtrudeFeature, type Sketch } from '../src/store/modelStore'

describe('ornament sleeve', () => {
  it('engraves centered vertical face text into the 12-gon sleeve', () => {
    const sides = 12
    const vertexR = 2.55
    const apothem = vertexR * Math.cos(Math.PI / sides)
    const faceHalfWidth = vertexR * Math.sin(Math.PI / sides)
    const height = 0.55
    const cutDepth = 0.08
    const text = 'Merry'
    const pose = cylinderFacePose(0, apothem)
    const origin = planeOriginFromPose(pose)
    const basis = new Matrix4().makeRotationFromEuler(new Euler(...pose.rotation, 'XYZ'))
    const xAxis = new Vector3(1, 0, 0).applyMatrix4(basis)
    const yAxis = new Vector3(0, 1, 0).applyMatrix4(basis)
    const lines = textToSketchLines(text, { x: 0, y: 4.2 }, height, 0.12, -90)

    for (const line of lines) {
      for (const p of [line.start, line.end]) {
        const world = origin.clone().add(xAxis.clone().multiplyScalar(p.x)).add(yAxis.clone().multiplyScalar(p.y))
        expect(Math.abs(world.y)).toBeLessThan(faceHalfWidth)
        expect(world.z).toBeGreaterThan(1)
        expect(world.z).toBeLessThan(7.5)
      }
    }
    expect(sketchElementsToShape(lines).length).toBeGreaterThan(0)

    const body: Sketch = {
      id: 'body',
      plane: presetPlanePose('XY'),
      elements: regularPolygonLines({ x: 0, y: 0 }, vertexR, sides),
    }
    const bore: Sketch = {
      id: 'bore',
      plane: presetPlanePose('XY'),
      elements: [{ type: 'circle', id: 'bore-c', center: { x: 0, y: 0 }, radius: 2.36 }],
    }
    const textSketch: Sketch = { id: 'text-0', plane: pose, elements: lines }
    const baseExtrudes: ExtrudeFeature[] = [
      { id: 'body-e', sketchId: 'body', operation: 'add', depth: 8.4 },
      { id: 'bore-e', sketchId: 'bore', operation: 'cut', depth: 8.4 },
    ]
    const plain = buildModelSolidMeshes(baseExtrudes, [], [body, bore])
    const carved = buildModelSolidMeshes(
      [...baseExtrudes, { id: 'text-e', sketchId: 'text-0', operation: 'cut', depth: cutDepth, direction: [-1, 0, 0] }],
      [],
      [body, bore, textSketch],
    )

    expect(carved[0].geometry.getAttribute('position').count)
      .toBeGreaterThan(plain[0].geometry.getAttribute('position').count)

    const pos = carved[0].geometry.getAttribute('position')
    const floorX = apothem - cutDepth
    let pocketFloor = 0
    let punchedThrough = 0
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i)
      const y = pos.getY(i)
      const z = pos.getZ(i)
      if (Math.abs(y) < 0.3 && z > 3.2 && z < 5.2) {
        if (Math.abs(x - floorX) < 0.02) pocketFloor++
        if (x < 2.36 && x > 2.2) punchedThrough++
      }
    }
    expect(pocketFloor).toBeGreaterThan(10)
    expect(punchedThrough).toBe(0)

    const geometry = carved[0].geometry
    const positions = geometry.getAttribute('position')
    const index = geometry.index
    const edges = new Map<string, number>()
    const keyOf = (i: number) => `${positions.getX(i).toFixed(5)},${positions.getY(i).toFixed(5)},${positions.getZ(i).toFixed(5)}`
    const triCount = index ? index.count / 3 : positions.count / 3
    for (let t = 0; t < triCount; t++) {
      const ids = [0, 1, 2].map((c) => index ? index.getX(t * 3 + c) : t * 3 + c)
      for (let e = 0; e < 3; e++) {
        const a = keyOf(ids[e])
        const b = keyOf(ids[(e + 1) % 3])
        const id = a < b ? `${a}|${b}` : `${b}|${a}`
        edges.set(id, (edges.get(id) ?? 0) + 1)
      }
    }
    expect([...edges.values()].filter((count) => count === 1)).toHaveLength(0)

    disposeSolidMeshes(plain)
    disposeSolidMeshes(carved)
  }, 30_000)
})
