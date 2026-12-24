import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Line } from '@react-three/drei'
import { ThreeEvent } from '@react-three/fiber'
import { useModelStore, Sketch, SketchElement, SketchPlanePose } from '../../store/modelStore'
import { linePts, rectPts, circlePts, arcPts, curveSegmentCount } from '../../lib/sketchGeometry'
import { planeOriginFromPose } from '../../lib/planePose'
import { useWorldPerPixel } from './useWorldPerPixel'

function SketchEl({
  el,
  plane,
  worldPerPixel,
  sketchColor,
  sketchOpacity,
  treeHovered,
}: {
  el: SketchElement
  plane: SketchPlanePose
  worldPerPixel: number
  sketchColor: string
  sketchOpacity: number
  treeHovered: boolean
}) {
  const { mode, activeTool, newSketchArmed, selectedElementId, selectElement } = useModelStore(useShallow((state) => ({
    mode: state.mode,
    activeTool: state.activeTool,
    newSketchArmed: state.newSketchArmed,
    selectedElementId: state.selectedElementId,
    selectElement: state.selectElement,
  })))
  const [hovered, setHovered] = useState(false)
  const lineRef = useRef<any>(null)

  const isConstruction = !!el.construction
  const isSelected = selectedElementId === el.id
  const selectable = (mode === 'view' || activeTool === 'select') && !newSketchArmed
  const baseColor = isConstruction ? '#4488aa' : sketchColor
  const emphasized = treeHovered || hovered
  const color = isSelected ? '#ff8844' : emphasized ? '#ffe888' : baseColor
  const width = isSelected || emphasized ? 3 : 2
  const dashProps = isConstruction ? { dashed: true, dashSize: 0.18, gapSize: 0.12 } : {}

  // Re-apply opacity after every render — drei may reset material when color changes
  useEffect(() => {
    const mat = lineRef.current?.material
    if (!mat) return
    mat.opacity = sketchOpacity
    mat.transparent = sketchOpacity < 1
    mat.needsUpdate = true
  })

  const selectProps = selectable
    ? {
        onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); selectElement(el.id) },
        onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHovered(true) },
        onPointerOut: () => setHovered(false),
      }
    : {}

  if (el.type === 'line')
    return <Line ref={lineRef} points={linePts(el.start, el.end, plane)} color={color} lineWidth={width} {...selectProps} {...dashProps} />
  if (el.type === 'rect')
    return <Line ref={lineRef} points={rectPts(el.start, el.end, plane)} color={color} lineWidth={width} {...selectProps} {...dashProps} />
  if (el.type === 'circle')
    return <Line ref={lineRef} points={circlePts(el.center, el.radius, plane, curveSegmentCount(el.radius, worldPerPixel))} color={color} lineWidth={width} {...selectProps} {...dashProps} />
  if (el.type === 'arc')
    return <Line ref={lineRef} points={arcPts(el.center, el.radius, el.startAngle, el.endAngle, plane, curveSegmentCount(el.radius, worldPerPixel))} color={color} lineWidth={width} {...selectProps} {...dashProps} />
  return null
}

function SavedSketch({ sketch, treeHovered }: { sketch: Sketch; treeHovered: boolean }) {
  const color = sketch.color ?? '#ffdd44'
  const opacity = sketch.opacity ?? 1
  const worldPerPixel = useWorldPerPixel(planeOriginFromPose(sketch.plane))
  return (
    <>
      {sketch.elements.map((el) => (
        <SketchEl key={el.id} el={el} plane={sketch.plane} worldPerPixel={worldPerPixel} sketchColor={color} sketchOpacity={opacity} treeHovered={treeHovered} />
      ))}
    </>
  )
}

function relatedSketchIds(
  featureId: string | null,
  sketches: Sketch[],
  extrudes: { id: string; sketchId: string }[],
  revolves: { id: string; sketchId: string }[],
  lofts: { id: string; sketchId1: string; sketchId2: string }[],
  sweeps: { id: string; profileSketchId: string; pathSketchId: string }[],
  shells: { id: string; sketchId: string }[],
  patterns: { id: string; sourceId: string; sourceKind: string }[],
  wraps: { id: string; sketchId: string }[],
): Set<string> {
  const ids = new Set<string>()
  if (!featureId) return ids
  if (sketches.some((s) => s.id === featureId)) {
    ids.add(featureId)
    return ids
  }
  const ext = extrudes.find((e) => e.id === featureId)
  if (ext) { ids.add(ext.sketchId); return ids }
  const rev = revolves.find((r) => r.id === featureId)
  if (rev) { ids.add(rev.sketchId); return ids }
  const loft = lofts.find((l) => l.id === featureId)
  if (loft) { ids.add(loft.sketchId1); ids.add(loft.sketchId2); return ids }
  const sweep = sweeps.find((s) => s.id === featureId)
  if (sweep) { ids.add(sweep.profileSketchId); ids.add(sweep.pathSketchId); return ids }
  const shell = shells.find((s) => s.id === featureId)
  if (shell) { ids.add(shell.sketchId); return ids }
  const wrap = wraps.find((w) => w.id === featureId)
  if (wrap) { ids.add(wrap.sketchId); return ids }
  const pattern = patterns.find((p) => p.id === featureId)
  if (!pattern) return ids
  if (pattern.sourceKind === 'extrude') {
    const source = extrudes.find((e) => e.id === pattern.sourceId)
    if (source) ids.add(source.sketchId)
  } else if (pattern.sourceKind === 'revolve') {
    const source = revolves.find((r) => r.id === pattern.sourceId)
    if (source) ids.add(source.sketchId)
  } else if (pattern.sourceKind === 'loft') {
    const source = lofts.find((l) => l.id === pattern.sourceId)
    if (source) { ids.add(source.sketchId1); ids.add(source.sketchId2) }
  } else {
    const source = sweeps.find((s) => s.id === pattern.sourceId)
    if (source) { ids.add(source.profileSketchId); ids.add(source.pathSketchId) }
  }
  return ids
}

export function CommittedSketches() {
  const { sketches, extrudes, revolves, lofts, sweeps, shells, patterns, wraps, hoveredFeatureId } = useModelStore(useShallow((state) => ({
    sketches: state.sketches,
    extrudes: state.extrudes,
    revolves: state.revolves,
    lofts: state.lofts,
    sweeps: state.sweeps,
    shells: state.shells,
    patterns: state.patterns,
    wraps: state.wraps,
    hoveredFeatureId: state.hoveredFeatureId,
  })))
  const hoveredSketchIds = relatedSketchIds(hoveredFeatureId, sketches, extrudes, revolves, lofts, sweeps, shells, patterns, wraps)
  return (
    <>
      {sketches.filter((s) => s.visible !== false || hoveredSketchIds.has(s.id)).map((s) => (
        <SavedSketch key={s.id} sketch={s} treeHovered={hoveredSketchIds.has(s.id)} />
      ))}
    </>
  )
}
