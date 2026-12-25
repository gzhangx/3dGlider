import styles from './AboutDialog.module.css'

interface AboutDialogProps {
  onClose: () => void
}

export function AboutDialog({ onClose }: AboutDialogProps) {
  return (
    <div className={styles.modalOverlay} onClick={onClose}>
      <div
        className={styles.modal}
        role="dialog"
        aria-modal="true"
        aria-labelledby="about-title"
        data-testid="about-dialog"
        onClick={(event) => event.stopPropagation()}
      >
        <div className={styles.header}>
          <h2 id="about-title">About 3D Glider</h2>
          <button className={styles.closeBtn} onClick={onClose} aria-label="Close about dialog">×</button>
        </div>

        <div className={styles.body}>
          <p className={styles.lead}>
            This page is an AI-friendly 3D CAD designer. People can sketch and build solids in the regular UI.
            AI agents can do the same work through a page API, model JSON, and readable status text.
          </p>

          <h3>What you can design</h3>
          <ul>
            <li>Sketches on XY, XZ, YZ, custom planes, and faces</li>
            <li>Extrude, pocket, revolve, loft, sweep, shell, wrap, and circular patterns</li>
            <li>Editable font text for engraved ornaments</li>
            <li>Save and load JSON, then export STL or STEP for PrusaSlicer</li>
          </ul>

          <h3>AI features</h3>
          <ul>
            <li><code>window.glider</code> exposes the scripting API after the page loads</li>
            <li>Agents can create sketches, solids, shells, and wraps without clicking the canvas</li>
            <li><code>getModel()</code>, <code>loadModel()</code>, and <code>newDocument()</code> read and write the same JSON the toolbar saves</li>
            <li><code>getState()</code> and <code>getSummary()</code> report mode, sketches, solids, and the last error</li>
            <li><code>exportSTL()</code> and <code>exportSTEP()</code> can return file bytes or download the files</li>
            <li>Page text in <code>#app-status</code>, <code>#model-summary</code>, <code>#model-json</code>, and <code>#app-error</code> is readable without screenshots</li>
            <li>Toolbar and feature-tree controls have accessible names for click-based agents</li>
            <li>The agent guide is published at <a href={`${import.meta.env.BASE_URL}llms.txt`}>llms.txt</a></li>
          </ul>

          <h3>Units</h3>
          <p>
            Scene units are centimetres. The UI and print export use millimetres.
            One scene unit equals 10 mm.
          </p>
        </div>

        <div className={styles.footer}>
          <button className={styles.closeFooterBtn} onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  )
}
