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
    expect(results.getPropertyValue('grid-template-columns')).toBe('minmax(360px, 26.875rem) 1fr')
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

  // There the time fills its row, and only the options are below it.
  it('opens it right below its button on the results', () => {
    const departure = declarations(".planner-view[data-screen='results'] .planner-departure")
    expect(departure.getPropertyValue('position')).toBe('relative')
    expect(departure.getPropertyValue('flex')).toBe('1 1 100%')
  })

  // Below the whole row it would be under "Find journeys", far from its button.
  it('opens it in the flow and as wide as the column on the home of a phone, and only there', () => {
    const home = (name: string) => oneColumn().get(`.planner-view[data-screen='home'] ${name}`)
    expect(home('.planner-departure')?.getPropertyValue('flex')).toBe('1 1 100%')
    expect(home('.planner-departure')?.getPropertyValue('flex-wrap')).toBe('wrap')
    expect(home('.planner-when')?.getPropertyValue('flex')).toBe('1 1 100%')
    expect(home('.planner-when-choice')?.getPropertyValue('position')).toBe('static')
    expect(home('.planner-when-choice')?.getPropertyValue('width')).toBe('100%')
    expect(allRules().filter((rule) => rule.style.getPropertyValue('position') === 'static' && rule.selectorText.includes('when')))
      .toHaveLength(1)
    expect(declarations('.planner-when-choice').getPropertyValue('position')).toBe('absolute')
  })

  // "Find journeys" is the one filled button of the form.
  it('gives a pressed option a tint and a ring, and the same size as before', () => {
    const pressed = declarations(".planner-toggles .planner-choice[aria-pressed='true']")
    expect(pressed.getPropertyValue('background')).toBe('var(--action-soft)')
    expect(pressed.getPropertyValue('color')).toBe('var(--ink)')
    expect(pressed.getPropertyValue('box-shadow')).toBe('inset 0 0 0 2px var(--action)')
    for (const name of ['border', 'padding', 'min-height', 'font-size']) expect(pressed.getPropertyValue(name), name).toBe('')
    // The bold text is always there, unseen in the same cell.
    const both = declarations('.planner-toggles .planner-choice > span,\n.planner-toggles .planner-choice::after')
    expect(both.getPropertyValue('grid-area')).toMatch(/^1 \/ 1/)
    expect(css).toContain('.planner-toggles .planner-choice::after { content: attr(data-label); font-weight: 700; visibility: hidden; }')
    // As strong as the rule for forced colours, which wins because it comes later.
    expect(css.indexOf(".planner-toggles .planner-choice[aria-pressed='true']"))
      .toBeLessThan(css.indexOf('@media (forced-colors: active)'))
  })

  it('gives "Now", "Leave at" and "Arrive by" equal parts and cuts none of their words', () => {
    const kinds = declarations('.planner-kinds')
    expect(kinds.getPropertyValue('grid-auto-flow')).toBe('column')
    expect(kinds.getPropertyValue('grid-auto-columns')).toBe('1fr')
    expect(css).not.toMatch(/\.planner-(kinds|toggles|when) [^{]*\{[^}]*(nowrap|ellipsis|overflow)/)
    expect(declarations('.planner-toggles').getPropertyValue('flex-wrap')).toBe('wrap')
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
    expect(css).toContain('font-size: clamp(5.25rem, min(13vw, 24vh), 11rem)')
  })

  /** The rules for forced colours, which drop backgrounds and shadows. */
  const forced = css.match(/@media \(forced-colors: active\) \{[\s\S]*?\n\}/)?.[0] ?? ''

  it('gives controls, cards and popups an edge with forced colours', () => {
    const [, controls] = forced.match(/([^{}]*)\{ border: 1px solid ButtonText; \}/)!
    for (const name of ['choice', 'submit', 'done', 'swap', 'icon-button']) expect(controls).toContain(`.planner-${name}`)
    const [, boxes] = forced.match(/([^{}]*)\{ border: 1px solid CanvasText; \}/)!
    // Closed, the popup of the stations is empty and must stay unseen.
    for (const name of ['line', 'journey', 'favorite', 'popup[data-open]', 'when-choice']) expect(boxes).toContain(`.planner-${name}`)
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

  /** The rules of a media query, by its condition; those of a nested query count as text only. */
  const inMedia = (condition: string) =>
    css.split(`@media ${condition} {\n`).slice(1).map((rest) => rest.split('\n}')[0]).join('\n')

  it('answers a press at once on everything that is pressed', () => {
    const pressed = css.match(/([^{}]*):active:not\(:disabled, \[aria-disabled\]\) \{ transform: scale\(\.97\); \}/)![1]
    for (const name of ['choice', 'submit', 'home', 'done', 'swap', 'icon-button']) expect(pressed).toContain(`.planner-${name}`)
    expect(css).toContain('transition: transform 160ms var(--ease-out)')
    // Large surfaces and rows of a list change their ground instead.
    for (const surface of ['.planner-option:active', '.planner-line button:active', '.planner-card:active:not([aria-disabled])', '.planner-favorite-open:enabled:active']) {
      expect(css).toContain(surface)
    }
  })

  // On a touch screen the hover of the last tap would stay.
  it('shows a hover only where a mouse hovers', () => {
    const hover = inMedia('(hover: hover) and (pointer: fine)')
    expect(hover.match(/:hover/g)!.length).toBeGreaterThanOrEqual(5)
    expect(css.match(/:hover/g)).toHaveLength(hover.match(/:hover/g)!.length)
    // A closed card can be opened, and says so.
    expect(hover).toContain('.planner-journey:has(> .planner-card:hover:not([aria-disabled]))')
    const site = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8')
    expect(site).toMatch(/@media \(hover: hover\) and \(pointer: fine\) \{ \.site-nav button:hover, \.site-language__option:hover/)
  })

  it('has one filled action beside the journeys: the start', () => {
    expect(declarations('.planner-done').getPropertyValue('background')).toBe('transparent')
    expect(declarations('.planner-done').getPropertyValue('color')).toBe('var(--action)')
  })

  // A station must be recognised, so its name wraps instead of ending in dots.
  it('never cuts a name in the line of the search', () => {
    expect(declarations('.planner-line-way').getPropertyValue('overflow-wrap')).toBe('anywhere')
    expect(css).not.toMatch(/planner-line[^{]*\{[^}]*(ellipsis|nowrap)/)
    expect(declarations('.planner-line button').getPropertyValue('min-height')).toBe('56px')
  })

  it('marks "Now" and "Other time" like the areas of the site', () => {
    const rule = declarations(".planner-kinds .planner-choice[aria-pressed='true']")
    expect(rule.getPropertyValue('background')).toBe('var(--thumb)')
    expect(rule.getPropertyValue('color')).toBe('var(--ink)')
    const site = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8')
    expect(site).toMatch(/\.site-nav button\[aria-current='page'\] \{ background: var\(--thumb\)/)
  })

  // What a person reads or types into must not wait: the list of stations, times and numbers.
  it('lets only the choice of when and a trip arrive, briefly', () => {
    const arriving = [...css.matchAll(/([^{}]*)\{[^{}]*@starting-style \{([^}]*)\}/g)].map(([, selector]) => selector.trim().split('\n').at(-1))
    expect(arriving).toEqual(['.planner-when-choice', '.planner-trip'])
    const times = [...css.matchAll(/(\d+)ms/g)].map(([, ms]) => Number(ms))
    expect(Math.max(...times)).toBeLessThanOrEqual(250)
    expect(css).not.toMatch(/transition: all|ease-in[^-]|scale\(0\)|@keyframes/)
  })

  // Without movement a press still has to be answered.
  it('answers a press without movement when the system asks for less motion', () => {
    const reduced = inMedia('(prefers-reduced-motion: reduce)')
    expect(reduced).toMatch(/:active[^{]*\{ transform: none; opacity: \.75; \}/)
  })

  it('stops every transition of the planner when the system asks for less motion', () => {
    const site = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8')
    expect(site).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\*:not[^{]*\{ animation: none !important; transition: none !important; \}/)
  })

  it('writes nothing smaller than 12px', () => {
    const sizes = [...css.matchAll(/font-size: (?:clamp\()?([\d.]+)rem/g)].map(([, size]) => Number(size) * 16)
    expect(sizes.length).toBeGreaterThan(30)
    expect(sizes.filter((size) => size < 12)).toEqual([])
  })

  // A size in px ignores the text size that a person set in the browser.
  it('follows the text size of the browser', () => {
    expect(css).not.toMatch(/font-size: (clamp\()?[\d.]+px/)
    const header = readFileSync(resolve(process.cwd(), 'src', 'App.css'), 'utf8').split('.orbital-shell {')[0]
    expect(header).toContain('.site-brand')
    expect(header).not.toMatch(/font-size: ?[\d.]+px/)
    // What stands beside or around a text grows with it.
    expect(declarations('.planner-stop').getPropertyValue('grid-template-columns')).toBe('3rem 14px minmax(0, 1fr)')
    expect(declarations('.planner-stops > li:not(:last-child)::before').getPropertyValue('left')).toBe('calc(16px + 3rem)')
    expect(declarations('.planner-ribbon').getPropertyValue('height')).toBe('1.75rem')
  })

  it('gives the board one column of 720px, and separates its rows with a rule', () => {
    const [rule] = allRules().filter((one) => one.style.getPropertyValue('max-width') === '720px')
    expect(rule.selectorText).toBe(".planner-view[data-screen='board'] :is(.planner-column, .planner-footer p)")
    const row = declarations('.planner-board-row')
    expect(row.getPropertyValue('border-top')).toBe('1px solid var(--rule)')
    expect(row.getPropertyValue('box-shadow')).toBe('')
    expect(row.getPropertyValue('border-radius')).toBe('')
  })

  // At 320px a long headsign wraps.
  it('cuts nothing on the board and keeps each time whole', () => {
    expect(declarations('.planner-board-row').getPropertyValue('grid-template-columns')).toBe('fit-content(6rem) minmax(0, 1fr) auto')
    expect(declarations('.planner-board-to').getPropertyValue('overflow-wrap')).toBe('anywhere')
    expect(declarations('.planner-board-title').getPropertyValue('overflow-wrap')).toBe('anywhere')
    expect(declarations('.planner-board-next').getPropertyValue('white-space')).toBe('nowrap')
    expect(declarations('.planner-board-later > span').getPropertyValue('white-space')).toBe('nowrap')
    expect(css).not.toMatch(/\.planner-board[^{]*\{[^}]*(ellipsis|overflow: hidden)/)
    // Fixed-width digits come from the page.
    expect(readFileSync(resolve(process.cwd(), 'src', 'index.css'), 'utf8')).toContain('font-variant-numeric: tabular-nums')
  })

  it('keeps the hidden texts of the board in their place, and shows the focus of a row', () => {
    expect(declarations('.planner-board').getPropertyValue('position')).toBe('relative')
    expect(declarations('.planner-board-row').getPropertyValue('position')).toBe('relative')
    expect(css).toMatch(/\.planner :is\([^)]*\.planner-board-row[^)]*\):focus-visible/)
  })

  // Otherwise the hidden text is placed against the page, far from its card.
  it('keeps the hidden weekdays inside their saved journey', () => {
    expect(declarations('.planner-favorite').getPropertyValue('position')).toBe('relative')
  })
})
