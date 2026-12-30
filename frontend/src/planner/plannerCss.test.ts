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
    expect(css).not.toMatch(/(rgb|hsl|oklch)a?\(/)
    const trip = css.match(/\n\.planner-trip \{[^}]*\}/)![0]
    expect(trip.match(/#[0-9a-f]{3,8}\b/gi)).toEqual(['#ffffff', '#ffffff', '#fff9', '#ffffff', '#17181c'])
    // The one black that is allowed, in shadows and on the colour of a line.
    const own = css.replace(trip, '').match(/#[0-9a-f]{3,8}\b/gi)!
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

  /** The rules for forced colours, which drop backgrounds and shadows. */
  const forced = css.match(/@media \(forced-colors: active\) \{[\s\S]*?\n\}/)?.[0] ?? ''

  it('gives controls, cards and popups an edge with forced colours', () => {
    const [, controls] = forced.match(/([^{}]*)\{ border: 1px solid ButtonText; \}/)!
    for (const name of ['choice', 'submit', 'swap', 'icon-button']) expect(controls).toContain(`.planner-${name}`)
    const [, boxes] = forced.match(/([^{}]*)\{ border: 1px solid CanvasText; \}/)!
    // Closed, the popup of the stations is empty and must stay unseen.
    for (const name of ['journey', 'favorite', 'popup[data-open]', 'when-choice']) expect(boxes).toContain(`.planner-${name}`)
    expect(forced).toMatch(/\.planner-submit\[aria-disabled\] \{[^}]*GrayText/)
  })

  it('shows what is pressed, checked or selected with forced colours', () => {
    const [, chosen, rule] = forced.match(/([^{}]*)\{([^{}]*color: HighlightText[^{}]*)\}/)!
    for (const state of ["[aria-pressed='true']", "[aria-checked='true']", ".planner-option[aria-selected='true']"]) {
      expect(chosen).toContain(state)
    }
    // As strong as the rule for "Now" and "Other time", which would else keep its background.
    expect(chosen).toContain(".planner .planner-choice[aria-pressed='true']")
    expect(css).toContain(".planner-kinds .planner-choice[aria-pressed='true'] {")
    expect(rule).toContain('forced-color-adjust: none')
    expect(rule).toContain('background: Highlight')
    // For the ring of the focus, which has the colour of actions.
    expect(rule).toContain('--action: Highlight')
    expect(forced).toMatch(/\.planner-journey\[data-open\] \{ outline-color: Highlight; \}/)
  })

  it('takes the empty messages of the actions out of their grid, where each would leave a gap', () => {
    const empty = declarations(
      '.planner-actions > .planner-actions-status:empty,\n.planner-actions > .planner-save-area > .planner-save-status:empty',
    )
    expect(empty.getPropertyValue('position')).toBe('absolute')
    // Hidden, they would no longer be live regions.
    expect(empty.getPropertyValue('display')).toBe('')
    expect(empty.getPropertyValue('visibility')).toBe('')
    expect(declarations('.planner-actions').getPropertyValue('position')).toBe('relative')
  })

  // Forced colours drop backgrounds and shadows, which is all that these are made of.
  it('keeps the trip readable with forced colours', () => {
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

  it('blurs nothing behind a box', () => {
    expect(css).not.toContain('backdrop-filter')
  })

  /** Every style rule, those of media queries included. */
  const allRules = () => {
    const walk = (list: CSSRuleList): CSSStyleRule[] => Array.from(list).flatMap((rule) =>
      rule.type === CSSRule.STYLE_RULE ? [rule as CSSStyleRule] : walk((rule as CSSMediaRule).cssRules))
    return walk(style.sheet!.cssRules)
  }

  it('makes every control at least 44px high', () => {
    for (const selector of [
      '.planner-choice,\n.planner-submit', '.planner-input,\n.planner-select', '.planner-home',
    ]) {
      const rule = allRules().find((one) => one.selectorText.replace(/,\s*/g, ',\n') === selector)
      expect(Number.parseInt(rule!.style.getPropertyValue('min-height')), selector).toBeGreaterThanOrEqual(44)
    }
    for (const selector of ['.planner-swap', '.planner-icon-button']) {
      expect(declarations(selector).getPropertyValue('height'), selector).toBe('44px')
    }
    expect(declarations('.planner-stops-between summary').getPropertyValue('min-height')).toBe('44px')
    expect(declarations('.planner-option').getPropertyValue('min-height')).toBe('52px')
    // No rule for one of them takes it below that.
    const lower = allRules()
      .filter((rule) => /choice|submit|input|select|summary|option|swap|weekday|icon-button|planner-home|planner-when\b/.test(rule.selectorText))
      .flatMap((rule) => ['height', 'min-height', 'max-height']
        .map((name) => [rule.selectorText, name, rule.style.getPropertyValue(name)] as const))
      .filter(([selector, , value]) => value.endsWith('px') && Number.parseFloat(value) < 44 && !selector.includes('options'))
    expect(lower).toEqual([])
  })

  // The planner has no movement of its own, and the rule of the site stops any other.
  it('moves nothing when the system asks for less motion', () => {
    expect(css).not.toMatch(/(^|[\s;{])(transition|animation)(-[a-z]+)?:/)
    const site = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8')
    expect(site).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*:not[^{]*\{ animation: none !important; transition: none !important; \}/)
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
