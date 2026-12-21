import type { SketchLine, SketchPoint } from '../store/modelStore'

/** Closed regular polygon as sketch lines. `radius` is the vertex radius. */
export function regularPolygonLines(
  center: SketchPoint,
  radius: number,
  sides: number,
  rotation = Math.PI / 12,
): SketchLine[] {
  const n = Math.max(3, Math.round(sides))
  const r = Math.max(radius, 1e-6)
  const pts: SketchPoint[] = []
  for (let i = 0; i < n; i++) {
    const a = rotation + (i / n) * Math.PI * 2
    pts.push({ x: center.x + r * Math.cos(a), y: center.y + r * Math.sin(a) })
  }
  return pts.map((start, i) => ({
    type: 'line' as const,
    id: crypto.randomUUID(),
    start,
    end: pts[(i + 1) % n],
  }))
}
