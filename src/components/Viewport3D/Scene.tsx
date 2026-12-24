import { useRef, useEffect, useLayoutEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Grid, CameraControls } from '@react-three/drei'
import { useThree } from '@react-three/fiber'
import { Box3, PlaneGeometry, EdgesGeometry, DoubleSide, Vector3 } from 'three'
import type { CameraControls as CameraControlsImpl } from '@react-three/drei'
import { useModelStore, SketchPlanePose } from '../../store/modelStore'
import { planeNormalFromPose, planeOriginFromPose, planeYAxisFromPose } from '../../lib/planePose'
import { PLANE_SIZE, distanceToFitPlane } from '../../lib/units'
import { AxesHelper } from './AxesHelper'
import { PlaneGizmo } from './PlaneGizmo'
import { SketchPlane } from './SketchPlane'
import { CommittedSketches } from './CommittedSketches'
import { ExtrudedSolids } from './ExtrudedSolids'

// camera-controls ACTION enum values
const ACTION_NONE = 0
const ACTION_ROTATE = 1
const ACTION_TRUCK = 2
const WORLD_UP = new Vector3(0, 1, 0)

function lookAtSketchPlane(
  controls: CameraControlsImpl,
  cameraUp: Vector3,
  plane: SketchPlanePose,
  distance: number,
) {
  const normal = planeNormalFromPose(plane)
  const origin = planeOriginFromPose(plane)
  cameraUp.copy(planeYAxisFromPose(plane))
  controls.updateCameraUp()
  controls.setLookAt(
    origin.x + normal.x * distance,
    origin.y + normal.y * distance,
    origin.z + normal.z * distance,
    origin.x, origin.y, origin.z,
    true,
  )
}

function PreviewPlane({ plane }: { plane: SketchPlanePose }) {
  const position = planeOriginFromPose(plane)
  const edges = useMemo(() => new EdgesGeometry(new PlaneGeometry(PLANE_SIZE, PLANE_SIZE)), [])
  return (
    <group position={[position.x, position.y, position.z]} rotation={plane.rotation}>
      <mesh>
        <planeGeometry args={[PLANE_SIZE, PLANE_SIZE]} />
        <meshStandardMaterial
          color="#ffff88"
          transparent
          opacity={0.16}
          side={DoubleSide}
          depthWrite={false}
        />
      </mesh>
      <lineSegments geometry={edges}>
        <lineBasicMaterial color="#ffff88" transparent opacity={0.6} />
      </lineSegments>
    </group>
  )
}

export function Scene() {
  const { activePlane, mode, activeTool, isDraggingPoint, sketchViewResetCounter, hideOtherSketches, showSketches, showSolids, previewPlane, hoveredFeatureId, sketches } = useModelStore(useShallow((state) => ({
    activePlane: state.activePlane,
    mode: state.mode,
    activeTool: state.activeTool,
    isDraggingPoint: state.isDraggingPoint,
    sketchViewResetCounter: state.sketchViewResetCounter,
    hideOtherSketches: state.hideOtherSketches,
    showSketches: state.showSketches,
    showSolids: state.showSolids,
    previewPlane: state.previewPlane,
    hoveredFeatureId: state.hoveredFeatureId,
    sketches: state.sketches,
  })))
  const hoveredSolidFeature = !!hoveredFeatureId && !sketches.some((sketch) => sketch.id === hoveredFeatureId)
  const { camera } = useThree()
  const controlsRef = useRef<CameraControls>(null)
  const initialViewSet = useRef(false)
  const sketchViewActive = useRef(false)
  const plateDist = distanceToFitPlane('fov' in camera && typeof camera.fov === 'number' ? camera.fov : 50)

  useLayoutEffect(() => {
    if (initialViewSet.current) return
    const id = requestAnimationFrame(() => {
      const controls = controlsRef.current
      if (!controls) return
      const half = PLANE_SIZE / 2
      const sceneBounds = new Box3(
        new Vector3(-half, 0, -half),
        new Vector3(half, half * 0.08, half),
      )
      controls.fitToBox(sceneBounds, false)
      initialViewSet.current = true
    })
    return () => cancelAnimationFrame(id)
  }, [])

  // Snap camera perpendicular to plane when entering sketch mode.
  // Sketch +Y stays screen-up so placed text reads in the same direction as the sketch.
  useEffect(() => {
    if (!controlsRef.current) return
    if (!activePlane) {
      if (!sketchViewActive.current) return
      sketchViewActive.current = false
      camera.up.copy(WORLD_UP)
      controlsRef.current.updateCameraUp()
      controlsRef.current.applyCameraUp()
      return
    }
    sketchViewActive.current = true
    lookAtSketchPlane(controlsRef.current, camera.up, activePlane, plateDist)
  }, [activePlane, plateDist, camera])

  // Reset sketch view on demand (same logic as entering sketch mode)
  useEffect(() => {
    if (!sketchViewResetCounter || !activePlane || !controlsRef.current) return
    lookAtSketchPlane(controlsRef.current, camera.up, activePlane, plateDist)
  }, [sketchViewResetCounter, activePlane, plateDist, camera])

  // Left-drag orbits only when no sketch tool is active.
  // Select and draw tools use the left button, so it must not move the camera.
  // Right-drag and scroll still pan and zoom.
  useEffect(() => {
    if (!controlsRef.current) return
    const c = controlsRef.current
    const toolUsesLeftButton = mode === 'sketch' && (activeTool !== null || isDraggingPoint)
    c.mouseButtons.left = toolUsesLeftButton ? ACTION_NONE : ACTION_ROTATE
    c.mouseButtons.right = ACTION_TRUCK
  }, [mode, activeTool, isDraggingPoint])

  return (
    <>
      <ambientLight intensity={0.6} />
      <directionalLight position={[5, 10, 5]} intensity={1} />

      <Grid
        args={[PLANE_SIZE, PLANE_SIZE]}
        cellSize={1}
        cellThickness={0.5}
        cellColor="#3a3a5c"
        sectionSize={10}
        sectionThickness={1}
        sectionColor="#5a5a8c"
        fadeDistance={PLANE_SIZE * 1.6}
        fadeStrength={1}
        followCamera={false}
        infiniteGrid
      />

      <AxesHelper />

      {mode === 'view' && (
        <>
          <PlaneGizmo id="XY" rotation={[0, 0, 0]}            color="#4488ff" label="XY" />
          <PlaneGizmo id="XZ" rotation={[-Math.PI / 2, 0, 0]} color="#44cc44" label="XZ" />
          <PlaneGizmo id="YZ" rotation={[0, Math.PI / 2, 0]}  color="#ff6644" label="YZ" />
          {previewPlane && <PreviewPlane plane={previewPlane} />}
        </>
      )}

      {(showSolids || hoveredSolidFeature) && !(mode === 'sketch' && hideOtherSketches) && <ExtrudedSolids />}
      {(showSketches || !!hoveredFeatureId) && !(mode === 'sketch' && hideOtherSketches) && <CommittedSketches />}

      {mode === 'sketch' && <SketchPlane />}

      <CameraControls
        ref={controlsRef}
        makeDefault
        minDistance={0.5}
        maxDistance={PLANE_SIZE * 6}
        smoothTime={0.25}
      />
    </>
  )
}
