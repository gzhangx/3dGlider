import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { PRESET_PLANE_ROTATION, PlaneId, SketchPlanePose } from '../store/modelStore'

const Z_AXIS = new Vector3(0, 0, 1)

function angularDiff(a: number, b: number): number {
  let d = a - b
  while (d > Math.PI) d -= Math.PI * 2
  while (d < -Math.PI) d += Math.PI * 2
  return Math.abs(d)
}

export function planeNormalFromPose(pose: SketchPlanePose): Vector3 {
  return Z_AXIS.clone().applyEuler(new Euler(...pose.rotation, 'XYZ')).normalize()
}

export function planeOriginFromPose(pose: SketchPlanePose): Vector3 {
  return planeNormalFromPose(pose).multiplyScalar(pose.offset)
}

export function planePoseFromHit(normal: Vector3, point: Vector3): SketchPlanePose {
  const n = normal.clone().normalize()
  const q = new Quaternion().setFromUnitVectors(Z_AXIS, n)
  const e = new Euler().setFromQuaternion(q, 'XYZ')
  return {
    rotation: [e.x, e.y, e.z],
    offset: n.dot(point),
  }
}

export function isVerticalFacePose(pose: SketchPlanePose, eps = 0.35): boolean {
  return Math.abs(planeNormalFromPose(pose).z) < eps
}

/** Sketch +Y in world space. Face sketches keep this along world Z. */
export function planeYAxisFromPose(pose: SketchPlanePose): Vector3 {
  return new Vector3(0, 1, 0).applyEuler(new Euler(...pose.rotation, 'XYZ')).normalize()
}

/**
 * Vertical face text starts at -90° so the first letter is at the top
 * and letter tops point to sketch +X, which reads correctly from outside.
 */
export function defaultSketchTextAngleDeg(pose: SketchPlanePose): number {
  return isVerticalFacePose(pose) ? -90 : 0
}

/** Face pick for a solid. Vertical prism faces keep sketch Y along world Z. */
export function planePoseFromSolidFace(normal: Vector3, point: Vector3): SketchPlanePose {
  const n = normal.clone().normalize()
  if (Math.abs(n.z) < 0.35) {
    const pose = cylinderFacePose(Math.atan2(n.y, n.x), 0)
    return { rotation: pose.rotation, offset: planeNormalFromPose(pose).dot(point) }
  }
  return planePoseFromHit(n, point)
}

/** Sketch plane on a vertical cylinder/prism face, with sketch Y along world Z. */
export function cylinderFacePose(angleRad: number, offset: number): SketchPlanePose {
  const normal = new Vector3(Math.cos(angleRad), Math.sin(angleRad), 0).normalize()
  const yAxis = new Vector3(0, 0, 1)
  const xAxis = new Vector3().crossVectors(yAxis, normal).normalize()
  const matrix = new Matrix4().makeBasis(xAxis, yAxis, normal)
  const euler = new Euler().setFromRotationMatrix(matrix, 'XYZ')
  return { rotation: [euler.x, euler.y, euler.z], offset }
}

export function planeIdFromPose(pose: SketchPlanePose, eps = 1e-3): PlaneId | 'Custom' {
  const [x, y, z] = pose.rotation
  for (const id of Object.keys(PRESET_PLANE_ROTATION) as PlaneId[]) {
    const [px, py, pz] = PRESET_PLANE_ROTATION[id]
    if (angularDiff(x, px) < eps && angularDiff(y, py) < eps && angularDiff(z, pz) < eps) {
      return id
    }
  }
  return 'Custom'
}
