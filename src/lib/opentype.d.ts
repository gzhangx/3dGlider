declare module 'opentype.js' {
  export interface PathCommand {
    type: 'M' | 'L' | 'C' | 'Q' | 'Z'
    x?: number
    y?: number
    x1?: number
    y1?: number
    x2?: number
    y2?: number
  }

  export interface Glyph {
    advanceWidth: number
    path: { commands: PathCommand[] }
  }

  export interface Font {
    unitsPerEm: number
    ascender: number
    descender: number
    names: { fontFamily?: { en?: string } }
    tables: { os2?: { sCapHeight?: number } }
    charToGlyph(char: string): Glyph
    getKerningValue(left: Glyph, right: Glyph): number
  }

  export function parse(buffer: ArrayBuffer): Font
}
