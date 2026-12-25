import { afterEach, describe, expect, it } from 'vitest'
import { createScriptingAPI } from '../src/lib/scriptingAPI'
import { serializeModel, summarizeModel } from '../src/lib/modelDocument'
import { useModelStore } from '../src/store/modelStore'
import { getAgentError } from '../src/lib/agentStatus'

describe('agent API', () => {
  afterEach(async () => {
    const api = createScriptingAPI(useModelStore)
    await api.newDocument()
  })

  it('builds a shelled box and round-trips the model JSON', async () => {
    const api = createScriptingAPI(useModelStore)
    await api.newDocument()
    await api.startSketch('XY')
    await api.addRect(-1, -1, 1, 1)
    await api.exitSketch()
    await api.addExtrude('last', 2)
    const shellId = await api.addShell('last', 0.2)

    const model = api.getModel()
    expect(model.version).toBe(1)
    expect(model.sketches).toHaveLength(1)
    expect(model.extrudes).toHaveLength(1)
    expect(model.shells).toEqual([expect.objectContaining({ id: shellId, thickness: 0.2 })])
    expect(summarizeModel(model)).toContain('1 sketches')
    expect(api.getState().shells).toHaveLength(1)

    await api.newDocument()
    expect(api.getModel().sketches).toHaveLength(0)

    await api.loadModel(model)
    expect(api.getModel().extrudes).toHaveLength(1)
    expect(api.getModel().shells[0]?.thickness).toBe(0.2)
  })

  it('records a readable error for an invalid model', async () => {
    const api = createScriptingAPI(useModelStore)
    await expect(api.loadModel({ nope: true })).rejects.toThrow('Invalid model JSON format.')
    expect(getAgentError()).toBe('Invalid model JSON format.')
    expect(api.getState().lastError).toBe('Invalid model JSON format.')
    expect(getAgentError()).toBe('Invalid model JSON format.')
  })

  it('undoes and redoes an extrude', async () => {
    const api = createScriptingAPI(useModelStore)
    await api.newDocument()
    await api.startSketch('XY')
    await api.addCircle(0, 0, 1)
    await api.exitSketch()
    await api.addExtrude('last', 1)
    expect(api.getModel().extrudes).toHaveLength(1)

    api.undo()
    expect(serializeModel(useModelStore.getState()).extrudes).toHaveLength(0)
    api.redo()
    expect(api.getModel().extrudes).toHaveLength(1)
  })

  it('exports STL bytes for a solid', async () => {
    const api = createScriptingAPI(useModelStore)
    await api.newDocument()
    await api.startSketch('XY')
    await api.addRect(-1, -1, 1, 1)
    await api.exitSketch()
    await api.addExtrude('last', 1)
    const exported = await api.exportSTL({ download: false })
    expect(exported.byteLength).toBeGreaterThan(80)
    expect(exported.filename).toMatch(/\.stl$/)
  })
})
