import { afterEach, describe, expect, it } from 'vitest'
import { constraintsEquivalent } from '../src/lib/constraintUtils'
import { solveConstraints, solveConstraintsDetailed } from '../src/lib/constraintSolve'
import { createScriptingAPI } from '../src/lib/scriptingAPI'
import { type SketchArc, type SketchCircle, type SketchConstraint, type SketchLine, useModelStore } from '../src/store/modelStore'

describe('model core', () => {
  afterEach(() => {
    useModelStore.setState({ parameters: [], sketchElements: [], sketchConstraints: [] })
  })

  it('reports constraint solver convergence', () => {
    const elements = [{ type: 'line' as const, id: 'line', start: { x: 0, y: 0 }, end: { x: 4, y: 2 } }]
    const constraints: SketchConstraint[] = [{ id: 'horizontal', type: 'horizontal', elementId: 'line' }]
    const result = solveConstraintsDetailed(elements, constraints)

    expect(result.converged).toBe(true)
    expect(result.iterations).toBeGreaterThan(0)
    expect(result.maxResidual).toBeLessThan(1e-6)
    expect(result.debug.steps.length).toBeGreaterThan(0)
    expect(result.debug.steps.some((step) =>
      step.moves.some((move) => move.elementId === 'line' && move.pointType === 'end' && move.kind === 'point'),
    )).toBe(true)
  })

  it('moves an arc endpoint when it is coincident with a fixed line endpoint', () => {
    const arc: SketchArc = {
      type: 'arc', id: 'arc', center: { x: 0, y: 0 }, radius: 5,
      startAngle: 0, endAngle: Math.PI,
    }
    const line: SketchLine = {
      type: 'line', id: 'line', start: { x: -2, y: 1 }, end: { x: 3, y: 4 },
    }
    const constraints: SketchConstraint[] = [{
      id: 'join', type: 'coincident',
      p1: { elementId: 'arc', which: 'start' },
      p2: { elementId: 'line', which: 'end' },
    }]

    const result = solveConstraintsDetailed(
      [arc, line], constraints,
      new Set(['arc:center', 'arc:end', 'line:start', 'line:end']),
    )
    const solved = result.elements.find((element): element is SketchArc => element.id === 'arc')!
    const start = {
      x: solved.center.x + Math.cos(solved.startAngle) * solved.radius,
      y: solved.center.y + Math.sin(solved.startAngle) * solved.radius,
    }

    expect(result.converged).toBe(true)
    expect(start.x).toBeCloseTo(3, 4)
    expect(start.y).toBeCloseTo(4, 4)
  })

  it('solves an explicit radius dimension on an arc', () => {
    const arc: SketchArc = {
      type: 'arc', id: 'arc', center: { x: 0, y: 0 }, radius: 2,
      startAngle: 0, endAngle: Math.PI / 2,
    }
    const constraints: SketchConstraint[] = [{
      id: 'radius', type: 'length', elementId: 'arc', value: 5, dimension: 'radius',
    }]

    const result = solveConstraintsDetailed([arc], constraints)
    const solved = result.elements[0] as SketchArc

    expect(result.converged).toBe(true)
    expect(solved.radius).toBeCloseTo(5, 4)
  })

  it('moves a coincident line endpoint when an arc radius is dimensioned', () => {
    const arc: SketchArc = {
      type: 'arc', id: 'arc', center: { x: 0, y: 0 }, radius: 2,
      startAngle: 0, endAngle: Math.PI / 2,
    }
    const line: SketchLine = {
      type: 'line', id: 'line', start: { x: -2, y: 0 }, end: { x: 2, y: 0 },
    }
    const constraints: SketchConstraint[] = [
      { id: 'radius', type: 'length', elementId: 'arc', value: 5, dimension: 'radius' },
      { id: 'join', type: 'coincident', p1: { elementId: 'arc', which: 'start' }, p2: { elementId: 'line', which: 'end' } },
    ]

    const result = solveConstraintsDetailed(
      [arc, line], constraints,
      new Set(['arc:center', 'arc:end', 'line:start']),
    )
    const solvedLine = result.elements.find((element): element is SketchLine => element.id === 'line')!

    expect(result.converged).toBe(true)
    expect(solvedLine.end.x).toBeCloseTo(5, 3)
    expect(solvedLine.end.y).toBeCloseTo(0, 3)
  })

  it('recognizes symmetric constraint duplicates without casts', () => {
    const left: SketchConstraint = {
      id: 'a', type: 'coincident',
      p1: { elementId: 'one', which: 'end' }, p2: { elementId: 'two', which: 'start' },
    }
    const right: SketchConstraint = {
      id: 'b', type: 'coincident',
      p1: { elementId: 'two', which: 'start' }, p2: { elementId: 'one', which: 'end' },
    }
    expect(constraintsEquivalent(left, right)).toBe(true)
  })

  it('re-points a coincident constraint at the cut replacement instead of dropping it', () => {
    const circle: SketchCircle = { type: 'circle', id: 'c1', center: { x: 4, y: 4 }, radius: 2 }
    const line: SketchLine = { type: 'line', id: 'l1', start: { x: 4, y: 4 }, end: { x: 10, y: 10 } }
    const coincident: SketchConstraint = {
      id: 'co1', type: 'coincident',
      p1: { elementId: 'l1', which: 'start' },
      p2: { elementId: 'c1', which: 'center' },
    }
    // Stand-in for the arc(s) computeCircleCut would produce — same center, new id.
    const keptArc: SketchArc = { type: 'arc', id: 'arc1', center: { x: 4, y: 4 }, radius: 2, startAngle: 0, endAngle: 5 }

    useModelStore.setState({ sketchElements: [circle, line], sketchConstraints: [coincident] })
    useModelStore.getState().cutSketchElement('c1', [keptArc])

    const constraints = useModelStore.getState().sketchConstraints
    expect(constraints).toHaveLength(1)
    const remapped = constraints[0]
    expect(remapped.type).toBe('coincident')
    if (remapped.type === 'coincident') {
      expect(remapped.p2).toEqual({ elementId: 'arc1', which: 'center' })
    }

    // Drag the line's other endpoint — its start should stay coincident with
    // the arc's center (i.e. the constraint is actively enforced), not just
    // correctly shaped.
    const elements = useModelStore.getState().sketchElements
    const dragged = elements.map((el) => el.id === 'l1' ? { ...el, end: { x: 50, y: 50 } } : el)
    const solved = solveConstraints(dragged, constraints, new Set(['l1:end']))
    const solvedLine = solved.find((e): e is SketchLine => e.id === 'l1' && e.type === 'line')
    expect(solvedLine).toBeDefined()
    expect(Math.hypot(solvedLine!.start.x - 4, solvedLine!.start.y - 4) < 0.01).toBe(true)
  })

  it('re-points a tangent constraint at the cut replacement instead of dropping it', () => {
    const circle: SketchCircle = { type: 'circle', id: 'c1', center: { x: 0, y: 0 }, radius: 2 }
    const line: SketchLine = { type: 'line', id: 'l1', start: { x: -3, y: 2 }, end: { x: 3, y: 2 } }
    const tangent: SketchConstraint = { id: 't1', type: 'tangent', elementId1: 'l1', elementId2: 'c1' }
    const keptArc: SketchArc = { type: 'arc', id: 'arc1', center: { x: 0, y: 0 }, radius: 2, startAngle: 0, endAngle: 5 }

    useModelStore.setState({ sketchElements: [circle, line], sketchConstraints: [tangent] })
    useModelStore.getState().cutSketchElement('c1', [keptArc])

    const constraints = useModelStore.getState().sketchConstraints
    expect(constraints).toHaveLength(1)
    const remapped = constraints[0]
    expect(remapped.type).toBe('tangent')
    if (remapped.type === 'tangent') {
      expect(remapped.elementId2).toBe('arc1')
    }

    // Drag the line away from tangency; solving against the remapped constraint
    // should pull it back to tangent with the *arc's* center/radius.
    const elements = useModelStore.getState().sketchElements
    const dragged = elements.map((el) => el.id === 'l1' ? { ...el, start: { x: -3, y: 5 }, end: { x: 3, y: 6 } } : el)
    const solved = solveConstraints(dragged, constraints, new Set(['arc1:center']))
    const solvedLine = solved.find((e): e is SketchLine => e.id === 'l1' && e.type === 'line')
    expect(solvedLine).toBeDefined()

    const { start, end } = solvedLine!
    const dx = end.x - start.x, dy = end.y - start.y
    const dist = Math.abs(dy * 0 - dx * 0 + end.x * start.y - end.y * start.x) / Math.hypot(dx, dy)
    expect(Math.abs(dist - 2) < 0.01).toBe(true)
  })

  it('allows scripts to update a parameter to zero', async () => {
    const api = createScriptingAPI(useModelStore)
    const id = await api.addParameter('offset', 5)
    await api.updateParameter('offset', 0)

    expect(useModelStore.getState().parameters.find((parameter) => parameter.id === id)?.value).toBe(0)
  })

  it('updates a wrap after it is created', () => {
    useModelStore.setState({
      sketches: [{
        id: 'sk-wrap',
        plane: { rotation: [0, 0, 0], offset: 0 },
        elements: [{ type: 'circle', id: 'c1', center: { x: 0, y: 0 }, radius: 1 }],
      }],
      wraps: [],
    })
    const wrapId = useModelStore.getState().addWrap('sk-wrap', 2, 0.2, 'cut', { axis: 'z', offset: 0.1, angle: 15 })
    useModelStore.getState().updateWrap(wrapId, 2.5, 0.3, 'add', {
      axis: 'x',
      origin: [0.1, 0.2, 0.3],
      offset: 0.4,
      angle: 30,
    })
    useModelStore.getState().setWrapVisible(wrapId, false)

    const wrap = useModelStore.getState().wraps.find((item) => item.id === wrapId)
    expect(wrap).toMatchObject({
      radius: 2.5,
      depth: 0.3,
      operation: 'add',
      axis: 'x',
      origin: [0.1, 0.2, 0.3],
      offset: 0.4,
      angle: 30,
      visible: false,
    })
  })

  it('keeps per-feature hide flags when a model is loaded', () => {
    const loaded = useModelStore.getState().loadModel({
      version: 1,
      sketches: [
        { id: 'sk1', plane: { rotation: [0, 0, 0], offset: 0 }, elements: [] },
        { id: 'sk2', plane: { rotation: [0, 0, 0], offset: 1 }, elements: [] },
      ],
      extrudes: [{ id: 'ext1', sketchId: 'sk1', operation: 'add', depth: 1 }],
      revolves: [{ id: 'rev1', sketchId: 'sk1', axisType: 'z', angle: 360, visible: false }],
      lofts: [{ id: 'loft1', sketchId1: 'sk1', sketchId2: 'sk2', operation: 'add', visible: false }],
      sweeps: [{ id: 'sweep1', profileSketchId: 'sk1', pathSketchId: 'sk2', operation: 'add', visible: false }],
      shells: [{ id: 'shell1', sketchId: 'sk1', thickness: 0.2, visible: false }],
      patterns: [{ id: 'pat1', sourceId: 'ext1', sourceKind: 'extrude', count: 4, angle: 360, axis: 'z', visible: false }],
      wraps: [{ id: 'wrap1', sketchId: 'sk1', radius: 2, depth: 0.2, operation: 'cut', visible: false }],
    })

    expect(loaded).toBe(true)
    const state = useModelStore.getState()
    expect(state.revolves[0]?.visible).toBe(false)
    expect(state.lofts[0]?.visible).toBe(false)
    expect(state.sweeps[0]?.visible).toBe(false)
    expect(state.shells[0]?.visible).toBe(false)
    expect(state.patterns[0]?.visible).toBe(false)
    expect(state.wraps[0]?.visible).toBe(false)
  })

})
