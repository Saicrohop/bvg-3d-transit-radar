// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

// CPU only: the parsed rules are inspected, nothing is painted.
describe('planner.css', () => {
  const css = readFileSync(resolve(process.cwd(), 'src', 'planner', 'planner.css'), 'utf8')
  let style: HTMLStyleElement

  beforeEach(() => {
    style = document.createElement('style')
    style.textContent = css
    document.head.appendChild(style)
  })
  afterEach(() => { style.remove() })

  const declarations = (selector: string) => {
    const rule = Array.from(style.sheet!.cssRules).find(
      (candidate): candidate is CSSStyleRule =>
        candidate.type === CSSRule.STYLE_RULE && (candidate as CSSStyleRule).selectorText === selector,
    )
    expect(rule, selector).toBeTruthy()
    return rule!.style
  }

  // Both rings are inset: the map clips whatever is drawn outside it.
  it.each([
    // The colour of the scheme, which the base map follows too.
    ['.planner-map .maplibregl-canvas:focus-visible', 'var(--action)'],
    // Dark, because the attribution box is light.
    ['.planner-map .maplibregl-ctrl-attrib a:focus-visible', '#1a1a1a'],
  ])('draws an inset ring for %s', (selector, color) => {
    const rule = declarations(selector)
    expect(rule.getPropertyValue('outline')).toBe(`2px solid ${color}`)
    expect(rule.getPropertyValue('outline-offset')).toBe('-2px')
  })

  // The site's half-transparent disabled style would take the text below 4.5:1.
  it('draws disabled buttons with a readable pair instead of transparency', () => {
    const rule = declarations('.planner button:disabled')
    expect(rule.getPropertyValue('opacity')).toBe('1')
    expect(rule.getPropertyValue('color')).toBe('var(--soft)')
    expect(rule.getPropertyValue('background')).toBe('var(--inset)')
  })

  it('rings the rail and its dots, so that any line shows on the panel', () => {
    expect(declarations('.planner-stops > li:not(:last-child)::before').getPropertyValue('box-shadow'))
      .toBe('-1px 0 var(--rail-ring), 1px 0 var(--rail-ring)')
    expect(declarations('.planner-stop-dot').getPropertyValue('box-shadow')).toBe('0 0 0 1px var(--rail-ring)')
  })

  it('writes errors and placeholders in colours of the current scheme', () => {
    expect(declarations('.planner-problem p').getPropertyValue('color')).toBe('var(--ink)')
    expect(declarations('.planner-input::placeholder').getPropertyValue('color')).toBe('var(--soft)')
  })

  // Every other colour comes from theme.css. The attribution box of the map stays light in both schemes,
  // and a trip has white on the colour of its line in both.
  it('has no colour of its own apart from the map and the trip', () => {
    const trip = css.match(/\n\.planner-trip \{[^}]*\}/)![0]
    expect(trip.match(/#[0-9a-f]{3,8}\b/gi)).toEqual(['#ffffff', '#ffffff', '#fff9', '#ffffff', '#17181c'])
    const own = css.replace(trip, '').match(/#[0-9a-f]{3,8}\b/gi)!// The one black that is allowed, in shadows and on the colour of a line.
      .filter((color) => color !== '#0003')
    expect([...new Set(own)].sort()).toEqual(['#1a1a1a', '#fffc'])
  })

  /** The rules for the phone, by selector. */
  const oneColumn = () => {
    const media = Array.from(style.sheet!.cssRules).find((rule): rule is CSSMediaRule =>
      rule.type === CSSRule.MEDIA_RULE && (rule as CSSMediaRule).conditionText === '(max-width: 859px)')
    expect(media).toBeTruthy()
    return new Map(Array.from(media!.cssRules).map((rule) => [(rule as CSSStyleRule).selectorText, (rule as CSSStyleRule).style]))
  }

  it('puts the panel beside a map that reaches the edges, and lets the panel scroll on its own', () => {
    const results = declarations(".planner-view[data-screen='results']")
    expect(results.getPropertyValue('grid-template-columns')).toBe('minmax(360px, 430px) 1fr')
    // Without a bound on the row the panel would grow with its journeys instead of scrolling.
    expect(results.getPropertyValue('grid-template-rows')).toBe('minmax(0, 1fr) auto')
    expect(declarations('.planner-scroll').getPropertyValue('min-height')).toBe('0px')
    expect(declarations('.planner-scroll').getPropertyValue('overflow-y')).toBe('auto')
    expect(declarations('.planner-column').getPropertyValue('max-width')).toBe('860px')
  })

  it('puts the map above the panel on a phone, where both scroll together above the notice', () => {
    const rules = oneColumn()
    const body = rules.get(".planner-view[data-screen='results'] .planner-body")
    expect(body?.getPropertyValue('overflow-y')).toBe('auto')
    expect(body?.getPropertyValue('min-height')).toBe('0px')
    expect(rules.get('.planner-map-pane')?.getPropertyValue('height')).toBe('36dvh')
    expect(css).toMatch(/height: 36vh;\s*height: 36dvh;/)
  })

  // Laid over what scrolls, the notice would cover an open list that no scrolling can free.
  it('never lays the notice over the content', () => {
    expect(css).not.toMatch(/position: (sticky|fixed)/)
    expect(declarations('.planner-footer').getPropertyValue('position')).toBe('')
  })

  it('opens the choice of when below the whole row, also when its buttons wrap', () => {
    expect(declarations('.planner-form-row').getPropertyValue('position')).toBe('relative')
    expect(declarations('.planner-when-choice').getPropertyValue('top')).toBe('calc(100% + 8px)')
  })

  it('gives the buttons of a departed journey an edge, because its card has their colour', () => {
    const rule = declarations(".planner-journey:has(> .planner-card-departed) .planner-choice:enabled:not([aria-pressed='true'])")
    expect(rule.getPropertyValue('background')).toBe('var(--panel)')
    expect(rule.getPropertyValue('box-shadow')).toContain('var(--soft)')
  })

  it('gives a trip the whole screen, half of it for the map, and scrolls it above its notice', () => {
    const trip = declarations(".planner-view[data-screen='trip']")
    expect(trip.getPropertyValue('grid-template-columns')).toBe('minmax(440px, 1fr) 1fr')
    expect(trip.getPropertyValue('grid-template-rows')).toBe('minmax(0, 1fr)')
    expect(oneColumn().get(".planner-view[data-screen='trip']")?.getPropertyValue('display')).toBe('flex')
    expect(declarations('.planner-trip-scroll').getPropertyValue('overflow-y')).toBe('auto')
    expect(declarations('.planner-trip-scroll').getPropertyValue('min-height')).toBe('0px')
    expect(declarations('.planner-trip').getPropertyValue('min-height')).toBe('0px')
    expect(css).toContain('font-size: clamp(84px, min(13vw, 24vh), 176px)')
  })

  // Forced colours drop backgrounds and shadows, which is all that these are made of.
  it('keeps the trip readable with forced colours', () => {
    const forced = css.match(/@media \(forced-colors: active\) \{[\s\S]*?\n\}/)?.[0] ?? ''
    expect(forced).toMatch(/\.planner-trip-marker \{[^}]*forced-color-adjust: none;[^}]*background: CanvasText/)
    expect(forced).toMatch(/\.planner-trip \.planner-ribbon-ride \{[^}]*border: 1px solid CanvasText/)
    expect(forced).toMatch(/\.planner-trip \.planner-ribbon-wait \{[^}]*forced-color-adjust: none;[^}]*background: CanvasText/)
    expect(forced).toMatch(/\.planner-trip \.planner-ribbon-walk \{[^}]*forced-color-adjust: none;[^}]*--soft: CanvasText/)
    expect(forced).toMatch(/\.planner-trip \.planner-choice \{[^}]*border: 1px solid ButtonText/)
  })

  // What is seen and what the keyboard walks have to be in the same order.
  it('moves no action away from its place in the document', () => {
    expect(css).not.toMatch(/(^|[\s;{])order: 1/m)
  })

  it('writes nothing smaller than 12px', () => {
    const sizes = [...css.matchAll(/font-size: (?:clamp\()?(\d+)px/g)].map(([, size]) => Number(size))
    expect(sizes.length).toBeGreaterThan(10)
    expect(sizes.filter((size) => size < 12)).toEqual([])
  })

  // Otherwise the hidden text is placed against the page, far from its card.
  it('keeps the hidden weekdays inside their saved journey', () => {
    expect(declarations('.planner-favorite').getPropertyValue('position')).toBe('relative')
  })
})
