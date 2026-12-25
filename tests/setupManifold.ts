import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { initManifold } from '../src/lib/manifoldBoolean'
import { initSketchFonts } from '../src/lib/sketchFont'

await initManifold()
await initSketchFonts(async (fileName) => {
  const path = fileURLToPath(new URL(`../src/assets/fonts/${fileName}`, import.meta.url))
  const data = await readFile(path)
  return data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
})
