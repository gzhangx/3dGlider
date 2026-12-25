import { parse as parseFontBuffer, type Font, type Glyph, type PathCommand } from 'opentype.js'
import liberationSansUrl from '../assets/fonts/LiberationSans-Regular.ttf?url'
import liberationSerifUrl from '../assets/fonts/LiberationSerif-Regular.ttf?url'
import liberationMonoUrl from '../assets/fonts/LiberationMono-Regular.ttf?url'
import type { SketchLine, SketchPoint } from '../store/modelStore'

type Contour = Array<[number, number]>
type FontLoader = (fileName: string) => Promise<ArrayBuffer>

export const DEFAULT_SKETCH_FONT_ID = 'liberation-sans'

export const BUILTIN_SKETCH_FONTS = [
  { id: 'liberation-sans', label: 'Liberation Sans', fileName: 'LiberationSans-Regular.ttf', url: liberationSansUrl },
  { id: 'liberation-serif', label: 'Liberation Serif', fileName: 'LiberationSerif-Regular.ttf', url: liberationSerifUrl },
  { id: 'liberation-mono', label: 'Liberation Mono', fileName: 'LiberationMono-Regular.ttf', url: liberationMonoUrl },
] as const

const fonts = new Map<string, Font>()
const fontLabels = new Map<string, string>(BUILTIN_SKETCH_FONTS.map((font) => [font.id, font.label]))
let activeFontId = DEFAULT_SKETCH_FONT_ID
let initPromise: Promise<void> | null = null

function parseFont(buffer: ArrayBuffer): Font {
  return parseFontBuffer(buffer)
}

async function fetchBundledFont(fileName: string): Promise<ArrayBuffer> {
  const font = BUILTIN_SKETCH_FONTS.find((item) => item.fileName === fileName)
  if (!font) throw new Error(`Unknown bundled font ${fileName}`)
  const response = await fetch(font.url)
  if (!response.ok) throw new Error(`Failed to load font ${fileName}`)
  return response.arrayBuffer()
}

export function listSketchFonts(): Array<{ id: string; label: string }> {
  return [...fontLabels.entries()].map(([id, label]) => ({ id, label }))
}

export function getActiveSketchFontId(): string {
  return activeFontId
}

export function setActiveSketchFont(id: string): void {
  if (!fonts.has(id) && !fontLabels.has(id)) {
    throw new Error(`Unknown sketch font: ${id}`)
  }
  activeFontId = id
}

export function registerSketchFont(id: string, label: string, buffer: ArrayBuffer): void {
  fonts.set(id, parseFont(buffer))
  fontLabels.set(id, label)
  activeFontId = id
}

export async function initSketchFonts(load: FontLoader = fetchBundledFont): Promise<void> {
  if (BUILTIN_SKETCH_FONTS.every((font) => fonts.has(font.id))) return
  if (!initPromise) {
    initPromise = (async () => {
      for (const font of BUILTIN_SKETCH_FONTS) {
        if (fonts.has(font.id)) continue
        const buffer = await load(font.fileName)
        fonts.set(font.id, parseFont(buffer))
      }
      if (!fonts.has(activeFontId)) activeFontId = DEFAULT_SKETCH_FONT_ID
    })().catch((error) => {
      initPromise = null
      throw error
    })
  }
  await initPromise
}

function requireFont(fontId = activeFontId): Font {
  const font = fonts.get(fontId)
  if (!font) throw new Error('Sketch fonts are not loaded')
  return font
}

function capHeight(font: Font): number {
  const measured = font.tables.os2?.sCapHeight
  if (measured && measured > 0) return measured
  return Math.max(font.ascender, 1)
}

function midpoint(a: SketchPoint, b: SketchPoint): SketchPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

function distToSegment(p: SketchPoint, a: SketchPoint, b: SketchPoint): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const len2 = dx * dx + dy * dy
  if (len2 < 1e-12) return Math.hypot(p.x - a.x, p.y - a.y)
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2))
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
}

function flattenQuadratic(p0: SketchPoint, p1: SketchPoint, p2: SketchPoint, out: SketchPoint[], tol: number, depth = 0) {
  if (depth >= 8 || distToSegment(p1, p0, p2) <= tol) {
    out.push(p2)
    return
  }
  const p01 = midpoint(p0, p1)
  const p12 = midpoint(p1, p2)
  const p012 = midpoint(p01, p12)
  flattenQuadratic(p0, p01, p012, out, tol, depth + 1)
  flattenQuadratic(p012, p12, p2, out, tol, depth + 1)
}

function flattenCubic(
  p0: SketchPoint,
  p1: SketchPoint,
  p2: SketchPoint,
  p3: SketchPoint,
  out: SketchPoint[],
  tol: number,
  depth = 0,
) {
  if (depth >= 8 || (distToSegment(p1, p0, p3) <= tol && distToSegment(p2, p0, p3) <= tol)) {
    out.push(p3)
    return
  }
  const p01 = midpoint(p0, p1)
  const p12 = midpoint(p1, p2)
  const p23 = midpoint(p2, p3)
  const p012 = midpoint(p01, p12)
  const p123 = midpoint(p12, p23)
  const p0123 = midpoint(p012, p123)
  flattenCubic(p0, p01, p012, p0123, out, tol, depth + 1)
  flattenCubic(p0123, p123, p23, p3, out, tol, depth + 1)
}

function commandsToContours(commands: PathCommand[], tol: number): Contour[] {
  const contours: Contour[] = []
  let current: SketchPoint[] = []
  let cursor: SketchPoint = { x: 0, y: 0 }
  let start: SketchPoint = { x: 0, y: 0 }

  const pushPoint = (pt: SketchPoint) => {
    const last = current[current.length - 1]
    if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1e-6) return
    current.push(pt)
    cursor = pt
  }

  const finish = () => {
    if (current.length >= 3) {
      const first = current[0]
      const last = current[current.length - 1]
      if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-6) current.pop()
      if (current.length >= 3) contours.push(current.map((pt) => [pt.x, pt.y]))
    }
    current = []
  }

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      finish()
      start = { x: cmd.x ?? 0, y: cmd.y ?? 0 }
      current = [start]
      cursor = start
    } else if (cmd.type === 'L') {
      pushPoint({ x: cmd.x ?? 0, y: cmd.y ?? 0 })
    } else if (cmd.type === 'Q') {
      const samples: SketchPoint[] = []
      flattenQuadratic(
        cursor,
        { x: cmd.x1 ?? 0, y: cmd.y1 ?? 0 },
        { x: cmd.x ?? 0, y: cmd.y ?? 0 },
        samples,
        tol,
      )
      for (const pt of samples) pushPoint(pt)
    } else if (cmd.type === 'C') {
      const samples: SketchPoint[] = []
      flattenCubic(
        cursor,
        { x: cmd.x1 ?? 0, y: cmd.y1 ?? 0 },
        { x: cmd.x2 ?? 0, y: cmd.y2 ?? 0 },
        { x: cmd.x ?? 0, y: cmd.y ?? 0 },
        samples,
        tol,
      )
      for (const pt of samples) pushPoint(pt)
    } else if (cmd.type === 'Z') {
      pushPoint(start)
      finish()
    }
  }
  finish()
  return contours
}

function glyphContours(glyph: Glyph, tol: number): Contour[] {
  return commandsToContours(glyph.path.commands, tol)
}

function rotatePoint(x: number, y: number, angleRad: number): SketchPoint {
  const c = Math.cos(angleRad)
  const s = Math.sin(angleRad)
  return { x: x * c - y * s, y: x * s + y * c }
}

function contourToLines(contour: Contour, origin: SketchPoint, angleRad: number): SketchLine[] {
  if (contour.length < 3) return []
  const lines: SketchLine[] = []
  for (let i = 0; i < contour.length; i++) {
    const a = contour[i]
    const b = contour[(i + 1) % contour.length]
    const ra = rotatePoint(a[0], a[1], angleRad)
    const rb = rotatePoint(b[0], b[1], angleRad)
    lines.push({
      type: 'line',
      id: crypto.randomUUID(),
      start: { x: origin.x + ra.x, y: origin.y + ra.y },
      end: { x: origin.x + rb.x, y: origin.y + rb.y },
    })
  }
  return lines
}

function layoutText(text: string, height: number, tracking: number, fontId?: string) {
  const font = requireFont(fontId)
  const size = Math.max(height, 1e-4)
  const scale = size / capHeight(font)
  const gap = size * tracking
  const tol = Math.max(font.unitsPerEm / 800, 1)
  const glyphs: Array<{ contours: Contour[]; x: number }> = []
  let cursor = 0
  let prev: Glyph | null = null
  const chars = [...text]
  for (let i = 0; i < chars.length; i++) {
    const glyph = font.charToGlyph(chars[i])
    if (prev) cursor += font.getKerningValue(prev, glyph) * scale
    const contours = glyphContours(glyph, tol).map((contour) =>
      contour.map(([x, y]) => [x * scale + cursor, y * scale] as [number, number]),
    )
    glyphs.push({ contours, x: cursor })
    cursor += glyph.advanceWidth * scale
    if (i < chars.length - 1) cursor += gap
    prev = glyph
  }
  return { glyphs, width: Math.max(cursor, 0), height: size }
}

function boundsOf(glyphs: Array<{ contours: Contour[] }>) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const glyph of glyphs) {
    for (const contour of glyph.contours) {
      for (const [x, y] of contour) {
        minX = Math.min(minX, x)
        minY = Math.min(minY, y)
        maxX = Math.max(maxX, x)
        maxY = Math.max(maxY, y)
      }
    }
  }
  if (!Number.isFinite(minX)) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  return { minX, minY, maxX, maxY }
}

/** Convert a text string into closed sketch line loops, sized in scene units. */
export function textToSketchLines(
  text: string,
  origin: SketchPoint,
  height: number,
  tracking = 0.12,
  angleDeg = 0,
  fontId?: string,
): SketchLine[] {
  if (!text) return []
  const layout = layoutText(text, height, tracking, fontId)
  const box = boundsOf(layout.glyphs)
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  const angleRad = (angleDeg * Math.PI) / 180
  const lines: SketchLine[] = []
  for (const glyph of layout.glyphs) {
    for (const contour of glyph.contours) {
      const centered = contour.map(([x, y]) => [x - cx, y - cy] as [number, number])
      lines.push(...contourToLines(centered, origin, angleRad))
    }
  }
  return lines
}

export function measureTextWidth(text: string, height: number, tracking = 0.12, fontId?: string): number {
  if (!text) return 0
  return layoutText(text, height, tracking, fontId).width
}

export function sketchTextLines(
  item: {
    id: string
    text: string
    origin: SketchPoint
    height: number
    angleDeg: number
    fontId: string
    tracking: number
  },
): SketchLine[] {
  if (!item.text) return []
  return textToSketchLines(item.text, item.origin, item.height, item.tracking, item.angleDeg, item.fontId)
    .map((line) => ({ ...line, textId: item.id }))
}
