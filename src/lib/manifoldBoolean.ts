import { BufferGeometry, Float32BufferAttribute } from 'three'
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import Module from 'manifold-3d'
import wasmUrl from 'manifold-3d/manifold.wasm?url'
import type { Manifold, ManifoldToplevel, Mat4 } from 'manifold-3d'

let wasm: ManifoldToplevel | null = null
let pending: Promise<void> | null = null

export type SolidManifold = Manifold

export function isManifoldReady(): boolean {
  return wasm !== null
}

export function requireManifold(): ManifoldToplevel {
  if (!wasm) throw new Error('Solid kernel is still loading')
  return wasm
}

export async function initManifold(): Promise<void> {
  if (wasm) return
  if (pending) return pending
  pending = (async () => {
    const module = typeof window === 'undefined'
      ? await Module()
      : await Module({
        locateFile: () => wasmUrl,
      })
    module.setup()
    wasm = module
  })()
  try {
    await pending
  } catch (err) {
    pending = null
    throw err
  }
}

function dropDuplicateClose(points: Array<[number, number]>): Array<[number, number]> {
  if (points.length < 2) return points
  const first = points[0]
  const last = points[points.length - 1]
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-9) return points.slice(0, -1)
  return points
}

export function extrudePolygons(contours: Array<Array<[number, number]>>, height: number): Manifold | null {
  const kernel = requireManifold()
  const polygons = contours
    .map((contour) => dropDuplicateClose(contour))
    .filter((contour) => contour.length >= 3)
  if (polygons.length === 0 || !(height > 0)) return null
  const section = kernel.CrossSection.evenOdd(polygons)
  try {
    if (section.isEmpty()) return null
    return section.extrude(height)
  } finally {
    section.delete()
  }
}

export function geometryToManifold(geometry: BufferGeometry): Manifold {
  const kernel = requireManifold()
  const welded = mergeVertices(geometry, 1e-4)
  const pos = welded.getAttribute('position')
  const index = welded.index
  const vertProperties = new Float32Array(pos.count * 3)
  for (let i = 0; i < pos.count; i++) {
    vertProperties[i * 3] = pos.getX(i)
    vertProperties[i * 3 + 1] = pos.getY(i)
    vertProperties[i * 3 + 2] = pos.getZ(i)
  }
  const triVerts = index
    ? Uint32Array.from(index.array as ArrayLike<number>)
    : Uint32Array.from({ length: pos.count }, (_, i) => i)
  welded.dispose()
  const mesh = new kernel.Mesh({ numProp: 3, vertProperties, triVerts })
  return new kernel.Manifold(mesh.merge())
}

export function manifoldToGeometry(solid: Manifold): BufferGeometry {
  const mesh = solid.getMesh()
  const positions = new Float32Array(mesh.numVert * 3)
  for (let i = 0; i < mesh.numVert; i++) {
    positions[i * 3] = mesh.vertProperties[i * mesh.numProp]
    positions[i * 3 + 1] = mesh.vertProperties[i * mesh.numProp + 1]
    positions[i * 3 + 2] = mesh.vertProperties[i * mesh.numProp + 2]
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setIndex(Array.from(mesh.triVerts))
  geometry.computeVertexNormals()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return geometry
}

export function transformManifold(solid: Manifold, elements: ArrayLike<number>): Manifold {
  const matrix = Array.from(elements) as unknown as Mat4
  const next = solid.transform(matrix)
  solid.delete()
  return next
}

export function translateManifold(solid: Manifold, x: number, y: number, z: number): Manifold {
  const next = solid.translate(x, y, z)
  solid.delete()
  return next
}

export function scaleManifold(solid: Manifold, x: number, y: number, z: number): Manifold {
  const next = solid.scale([x, y, z])
  solid.delete()
  return next
}
