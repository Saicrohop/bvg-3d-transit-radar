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
    ['.planner-map .maplibregl-canvas:focus-visible', '#e7ff49'],
    // Dark, because the attribution box is light.
    ['.planner-map .maplibregl-ctrl-attrib a:focus-visible', '#1a1a1a'],
  ])('draws an inset ring for %s', (selector, color) => {
    const rule = declarations(selector)
    expect(rule.getPropertyValue('outline')).toBe(`2px solid ${color}`)
    expect(rule.getPropertyValue('outline-offset')).toBe('-2px')
  })

  // Otherwise the hidden text is placed against the page, far from its card.
  it('keeps the hidden weekdays inside their saved journey', () => {
    expect(declarations('.planner-favorite').getPropertyValue('position')).toBe('relative')
  })
})
