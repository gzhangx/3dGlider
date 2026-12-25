import { useState } from 'react'
import { useModelStore } from '../../store/modelStore'
import { createScriptingAPI } from '../../lib/scriptingAPI'
import styles from './ScriptEditor.module.css'

interface ScriptEditorProps {
  onClose: () => void
}

const EXAMPLE_SCRIPT = `// Example: Create a simple box
// Start a new sketch on the XY plane
await api.startSketch('XY');

// Add a rectangle
await api.addRect(-1, -1, 1, 1);

// Exit the sketch and save it
await api.exitSketch();

// Extrude the sketch to create a 3D box
await api.addExtrude('last', 2);

// Done! You now have a box.
`

const MAZE_SCRIPT = `// Outer maze shell: 12-gon base, thin cylinder, wrap-cut maze channels
await api.startSketch('XY');
await api.addPolygon(0, 0, 2.53, 12);
await api.exitSketch();
await api.addExtrude('last', 0.8);

await api.startSketch('XY');
await api.addCircle(0, 0, 2.08);
await api.exitSketch();
await api.addExtrude('last', 8.1);

await api.startSketch('XY');
await api.addCircle(0, 0, 1.88);
await api.exitSketch();
await api.addExtrude('last', 8.1, 'cut');

// Unwrapped maze: X is arc length around the cylinder, Y is height
await api.startSketch('XY');
const radius = 2.08;
const circ = 2 * Math.PI * radius;
const cols = 10;
const rows = 8;
const slot = 0.18;
for (let row = 0; row < rows; row++) {
  for (let col = 0; col < cols; col++) {
    const x = -circ / 2 + (col + 0.5) * (circ / cols);
    const y = 1.3 + row * 0.78;
    if ((row + col) % 3 !== 0) await api.addRect(x - slot, y, x + slot, y + 0.52);
    if ((row * 2 + col) % 4 !== 0) await api.addRect(x, y + 0.18, x + circ / cols * 0.55, y + 0.18 + slot);
  }
}
await api.exitSketch();
await api.addWrap('last', radius, 0.22, 'cut');
`

const ORNAMENT_SCRIPT = `// 12-sided ornament sleeve with vertical engraved text
const sides = 12;
const vertexR = 2.55;
const apothem = vertexR * Math.cos(Math.PI / sides);

await api.startSketch('XY');
await api.addPolygon(0, 0, vertexR, sides);
await api.exitSketch();
await api.addExtrude('last', 8.4);

await api.startSketch('XY');
await api.addCircle(0, 0, 2.36);
await api.exitSketch();
await api.addExtrude('last', 8.4, 'cut');

const words = [
  { text: 'Merry', angle: 0 },
  { text: 'Christmas', angle: 60 },
  { text: 'and', angle: 120 },
  { text: 'Happy', angle: 180 },
  { text: 'New', angle: 240 },
  { text: 'Year', angle: 300 },
];
for (const word of words) {
  const rad = word.angle * Math.PI / 180;
  const nx = Math.cos(rad);
  const ny = Math.sin(rad);
  const height = 0.55;
  await api.startFaceSketch(word.angle, apothem);
  await api.addText(word.text, 0, 4.2, height, -90);
  await api.exitSketch();
  await api.addExtrude('last', 0.08, 'cut', [-nx, -ny, 0]);
}
`

export function ScriptEditor({ onClose }: ScriptEditorProps) {
  const [code, setCode] = useState(EXAMPLE_SCRIPT)
  const [output, setOutput] = useState<string[]>([])
  const [isRunning, setIsRunning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handleRun = async () => {
    setIsRunning(true)
    setOutput([])
    setError(null)

    try {
      const api = createScriptingAPI(useModelStore)
      const logs: string[] = []

      // Create a custom console for capturing logs
      const customConsole = {
        log: (...args: unknown[]) => logs.push(args.map((a) => String(a)).join(' ')),
        error: (...args: unknown[]) => logs.push('ERROR: ' + args.map((a) => String(a)).join(' ')),
        warn: (...args: unknown[]) => logs.push('WARN: ' + args.map((a) => String(a)).join(' ')),
        info: (...args: unknown[]) => logs.push('INFO: ' + args.map((a) => String(a)).join(' ')),
      }

      // Wrap user code in an async function so await works
      const wrappedCode = `(async function() { ${code} })()`
      const execFn = new Function('api', 'console', `return ${wrappedCode}`)
      await execFn(api, customConsole)

      setOutput([...logs, 'Script executed successfully!'])
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err)
      setError(errMsg)
      setOutput([errMsg])
    } finally {
      setIsRunning(false)
    }
  }

  const handleLoadExample = (script: string) => {
    setCode(script)
    setOutput([])
    setError(null)
  }

  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div className={styles.modal} onClick={(e) => e.stopPropagation()}>
        <div className={styles.header}>
          <h2>Script Editor</h2>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close script editor">×</button>
        </div>

        <div className={styles.content}>
          <div className={styles.editorSection}>
            <div className={styles.editorHeader}>
              <label>JavaScript Code</label>
              <button className={styles.exampleBtn} onClick={() => handleLoadExample(EXAMPLE_SCRIPT)}>
                Box
              </button>
              <button className={styles.exampleBtn} onClick={() => handleLoadExample(MAZE_SCRIPT)}>
                Maze shell
              </button>
              <button className={styles.exampleBtn} onClick={() => handleLoadExample(ORNAMENT_SCRIPT)}>
                Ornament
              </button>
            </div>
            <textarea
              className={styles.editor}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Write your script here..."
              spellCheck="false"
              aria-label="JavaScript Code"
              data-testid="script-code"
            />
          </div>

          <div className={styles.outputSection}>
            <div className={styles.outputHeader}>Output</div>
            <div className={styles.output} data-testid="script-output" aria-live="polite">
              {error && <div className={styles.errorLine}>{error}</div>}
              {output.map((line, i) => (
                <div key={i} className={line.startsWith('ERROR:') ? styles.errorLine : line.startsWith('WARN:') ? styles.warnLine : styles.outputLine}>
                  {line}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className={styles.footer}>
          <button className={styles.runBtn} onClick={handleRun} disabled={isRunning} data-testid="run-script" aria-label="Run Script">
            {isRunning ? 'Running...' : 'Run Script'}
          </button>
          <button className={styles.closeFooterBtn} onClick={onClose}>
            Close
          </button>
        </div>

        <div className={styles.helpSection}>
          <details>
            <summary>API Reference</summary>
            <div className={styles.apiDocs}>
              <h4>Sketch Operations</h4>
              <code>await api.startSketch('XY' | 'XZ' | 'YZ')</code>
              <code>await api.startFaceSketch(angleDeg, radius)</code>
              <code>await api.addLine(x1, y1, x2, y2)</code>
              <code>await api.addRect(x1, y1, x2, y2)</code>
              <code>await api.addCircle(x, y, radius)</code>
              <code>await api.addArc(cx, cy, r, startDeg, endDeg)</code>
              <code>await api.addText(text, x, y, height, angleDeg?, fontId?)</code>
              <code>await api.addPolygon(cx, cy, radius, sides?)</code>
              <code>await api.addWrap(sketchId, radius, depth, 'cut', {'{'} axis, origin, offset, angle {'}'})</code>
              <code>await api.addCircularPattern(extrudeId, count)</code>
              <code>await api.exitSketch()</code>
              <code>await api.editSketch(sketchName)</code>

              <h4>Constraints</h4>
              <code>await api.addConstraint(&#123; type: 'length', elementId, value &#125;)</code>
              <code>await api.addConstraint(&#123; type: 'horizontal', elementId &#125;)</code>
              <code>await api.addConstraint(&#123; type: 'vertical', elementId &#125;)</code>
              <code>await api.addConstraint(&#123; type: 'parallel', elementId1, elementId2 &#125;)</code>

              <h4>3D Features</h4>
              <code>await api.addExtrude('last', depth)</code>
              <code>await api.addRevolve('last', 'z', 360)</code>
              <code>await api.addLoft(sketch1, sketch2)</code>
              <code>await api.addSweep(profileSketch, pathSketch)</code>
              <code>await api.addShell('last', thickness)</code>

              <h4>Parameters</h4>
              <code>await api.addParameter(name, value)</code>
              <code>await api.updateParameter(name, newValue)</code>

              <h4>Utilities</h4>
              <code>api.getSketches()</code>
              <code>api.getParameters()</code>
              <code>api.getModel()</code>
              <code>api.getState()</code>
              <code>await api.loadModel(json)</code>
              <code>await api.newDocument()</code>
              <code>await api.exportSTL()</code>
              <code>await api.exportSTEP()</code>
              <code>await api.setSketchColor(sketchName, '#ff0000')</code>
              <code>window.glider</code>
            </div>
          </details>
        </div>
      </div>
    </div>
  )
}
