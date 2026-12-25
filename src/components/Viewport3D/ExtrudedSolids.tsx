import { useMemo, useEffect, useRef, useState } from 'react'
import { ThreeEvent } from '@react-three/fiber'
import { Vector3, Mesh, BufferGeometry, DoubleSide, EdgesGeometry } from 'three'
import { useModelStore } from '../../store/modelStore'
import { useShallow } from 'zustand/react/shallow'
import { planePoseFromSolidFace } from '../../lib/planePose'
import { buildModelSolidMeshes, buildCutGeometries, buildPreviewGeometry, buildFeatureHighlightGeometries, disposeSolidMeshes } from '../../lib/solidModel'
import { initManifold, isManifoldReady } from '../../lib/manifoldBoolean'

interface HoverPreview {
  position: [number, number, number]
  rotation: [number, number, number]
}

const noopRaycast: () => void = () => {}

function SolidMesh({
  solidMesh,
  color,
  opacity,
  onHover,
  onHoverOut,
}: {
  solidMesh: Mesh
  color: string
  opacity: number
  onHover: (point: Vector3, normal: Vector3) => void
  onHoverOut: () => void
}) {
  const { mode, newSketchArmed, startNewSketch } = useModelStore(useShallow((state) => ({
    mode: state.mode,
    newSketchArmed: state.newSketchArmed,
    startNewSketch: state.startNewSketch,
  })))

  const onPointerMove = (e: ThreeEvent<PointerEvent>) => {
    if (mode !== 'view' || !newSketchArmed || !e.face) return
    const worldNormal = e.face.normal.clone().transformDirection(e.object.matrixWorld).normalize()
    onHover(e.point.clone(), worldNormal)
  }

  const onPointerOut = () => {
    onHoverOut()
  }

  const onClick = (e: ThreeEvent<MouseEvent>) => {
    if (mode !== 'view' || !newSketchArmed || !e.face) return
    e.stopPropagation()
    const worldNormal = e.face.normal.clone().transformDirection(e.object.matrixWorld).normalize()
    startNewSketch(planePoseFromSolidFace(worldNormal, e.point))
  }

  return (
    <mesh geometry={solidMesh.geometry} onClick={onClick} onPointerMove={onPointerMove} onPointerOut={onPointerOut}>
      <meshStandardMaterial color={color} transparent={opacity < 1} opacity={opacity} side={DoubleSide} />
    </mesh>
  )
}

function CutVolumeMesh({ geo, color, opacity }: { geo: BufferGeometry; color: string; opacity: number }) {
  const meshRef = useRef<Mesh>(null)
  useEffect(() => {
    if (meshRef.current) meshRef.current.geometry = geo
  }, [geo])
  return (
    <mesh ref={meshRef} raycast={noopRaycast} renderOrder={1000}>
      <meshBasicMaterial color={color} transparent opacity={opacity} side={DoubleSide} depthWrite={false} />
    </mesh>
  )
}

function FeatureHighlightMesh({ geo, operation }: { geo: BufferGeometry; operation: 'add' | 'cut' }) {
  const meshRef = useRef<Mesh>(null)
  const edges = useMemo(() => new EdgesGeometry(geo, 18), [geo])
  useEffect(() => {
    if (meshRef.current) meshRef.current.geometry = geo
  }, [geo])
  useEffect(() => () => edges.dispose(), [edges])
  const color = operation === 'cut' ? '#ff8844' : '#ffe866'
  return (
    <>
      <mesh ref={meshRef} raycast={noopRaycast} renderOrder={1100}>
        <meshBasicMaterial color={color} transparent opacity={0.4} side={DoubleSide} depthWrite={false} />
      </mesh>
      <lineSegments geometry={edges} raycast={noopRaycast} renderOrder={1101}>
        <lineBasicMaterial color={color} />
      </lineSegments>
    </>
  )
}

function PreviewMesh({ geo, operation }: { geo: BufferGeometry; operation: 'add' | 'cut' }) {
  const meshRef = useRef<Mesh>(null)
  useEffect(() => {
    if (meshRef.current) meshRef.current.geometry = geo
  }, [geo])
  const color = operation === 'cut' ? '#ff4422' : '#88aaff'
  const opacity = operation === 'cut' ? 0.28 : 0.38
  return (
    <mesh ref={meshRef} raycast={noopRaycast} renderOrder={1000}>
      <meshBasicMaterial color={color} transparent opacity={opacity} side={DoubleSide} depthWrite={false} />
    </mesh>
  )
}

export function ExtrudedSolids() {
  const { extrudes, shells, sketches, revolves, lofts, sweeps, patterns, wraps, editingExtrudeId, previewExtrude, hoveredFeatureId, showSolids } = useModelStore(useShallow((state) => ({
    extrudes: state.extrudes,
    shells: state.shells,
    sketches: state.sketches,
    revolves: state.revolves,
    lofts: state.lofts,
    sweeps: state.sweeps,
    patterns: state.patterns,
    wraps: state.wraps,
    editingExtrudeId: state.editingExtrudeId,
    previewExtrude: state.previewExtrude,
    hoveredFeatureId: state.hoveredFeatureId,
    showSolids: state.showSolids,
  })))
  const [hoverPreview, setHoverPreview] = useState<HoverPreview | null>(null)
  const [solidsReady, setSolidsReady] = useState(isManifoldReady)

  useEffect(() => {
    let cancelled = false
    void initManifold().then(() => {
      if (!cancelled) setSolidsReady(true)
    })
    return () => { cancelled = true }
  }, [])

  const visibleExtrudes = useMemo(() => extrudes.filter((e) => e.visible !== false), [extrudes])
  const visibleRevolves = useMemo(() => revolves.filter((r) => r.visible !== false), [revolves])
  const visibleLofts = useMemo(() => lofts.filter((l) => l.visible !== false), [lofts])
  const visibleSweeps = useMemo(() => sweeps.filter((sw) => sw.visible !== false), [sweeps])
  const visibleShells = useMemo(() => shells.filter((sh) => sh.visible !== false), [shells])
  const visibleWraps = useMemo(() => wraps.filter((w) => w.visible !== false), [wraps])
  const visiblePatterns = useMemo(() => {
    const visibleSourceIds = new Set([
      ...visibleExtrudes.map((e) => e.id),
      ...visibleRevolves.map((r) => r.id),
      ...visibleLofts.map((l) => l.id),
      ...visibleSweeps.map((sw) => sw.id),
    ])
    return patterns.filter((p) => p.visible !== false && visibleSourceIds.has(p.sourceId))
  }, [patterns, visibleExtrudes, visibleRevolves, visibleLofts, visibleSweeps])
  const extrudesById = useMemo(() => new Map(extrudes.map((e) => [e.id, e])), [extrudes])
  const solids = useMemo(
    () => solidsReady ? buildModelSolidMeshes(visibleExtrudes, visibleShells, sketches, visibleRevolves, visibleLofts, visibleSweeps, visiblePatterns, visibleWraps) : [],
    [solidsReady, visibleExtrudes, visibleShells, sketches, visibleRevolves, visibleLofts, visibleSweeps, visiblePatterns, visibleWraps],
  )
  const cutGeos = useMemo(() => buildCutGeometries(visibleExtrudes, sketches), [visibleExtrudes, sketches])
  const previewGeo = useMemo(
    () => previewExtrude ? buildPreviewGeometry(previewExtrude, sketches) : null,
    [previewExtrude, sketches],
  )
  const highlightGeos = useMemo(
    () => hoveredFeatureId
      ? buildFeatureHighlightGeometries(hoveredFeatureId, sketches, extrudes, revolves, lofts, sweeps, shells, patterns, wraps)
      : [],
    [hoveredFeatureId, sketches, extrudes, revolves, lofts, sweeps, shells, patterns, wraps],
  )

  const handleHover = (point: Vector3, normal: Vector3) => {
    const pose = planePoseFromSolidFace(normal, point)
    const lifted = point.clone().add(normal.clone().multiplyScalar(0.02))
    setHoverPreview({
      position: [lifted.x, lifted.y, lifted.z],
      rotation: pose.rotation,
    })
  }

  const clearHover = () => setHoverPreview(null)

  useEffect(() => {
    return () => disposeSolidMeshes(solids)
  }, [solids])

  useEffect(() => {
    return () => cutGeos.forEach((g) => g.dispose())
  }, [cutGeos])

  useEffect(() => {
    return () => { previewGeo?.dispose() }
  }, [previewGeo])

  useEffect(() => {
    return () => highlightGeos.forEach((item) => item.geometry.dispose())
  }, [highlightGeos])

  return (
    <>
      {showSolids && solids.map((mesh) => {
        const ext = extrudesById.get(mesh.userData.featureId)
        return (
          <SolidMesh
            key={mesh.uuid}
            solidMesh={mesh}
            color={ext?.color ?? '#4477bb'}
            opacity={ext?.opacity ?? 0.82}
            onHover={handleHover}
            onHoverOut={clearHover}
          />
        )
      })}
      {cutGeos.map((geo) => {
        const ext = extrudesById.get(geo.userData.featureId)
        if (ext?.id !== editingExtrudeId) return null
        return (
          <CutVolumeMesh
            key={geo.uuid}
            geo={geo}
            color={ext?.color ?? '#ff4422'}
            opacity={ext?.opacity ?? 0.22}
          />
        )
      })}
      {previewGeo && previewExtrude && (
        <PreviewMesh geo={previewGeo} operation={previewExtrude.operation} />
      )}
      {highlightGeos.map((item, index) => (
        <FeatureHighlightMesh key={`${hoveredFeatureId}-${index}`} geo={item.geometry} operation={item.operation} />
      ))}
      {hoverPreview && (
        <mesh position={hoverPreview.position} rotation={hoverPreview.rotation} raycast={noopRaycast} renderOrder={1000}>
          <planeGeometry args={[2.5, 2.5]} />
          <meshBasicMaterial color="#ffe866" transparent opacity={0.22} side={DoubleSide} depthWrite={false} />
        </mesh>
      )}
    </>
  )
}
