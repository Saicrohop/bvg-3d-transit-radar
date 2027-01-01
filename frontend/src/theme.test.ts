// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contrastRatio } from './planner/modes'

// CPU only: the parsed rules are inspected, nothing is painted.
const source = (file: string) => readFileSync(resolve(process.cwd(), 'src', file), 'utf8')

function rules(file: string): CSSRule[] {
  const style = document.createElement('style')
  style.textContent = source(file)
  document.head.appendChild(style)
  const parsed = Array.from(style.sheet!.cssRules)
  style.remove()
  return parsed
}

const styleRule = (list: CSSRule[], selector: string) => {
  const rule = list.find((candidate): candidate is CSSStyleRule =>
    candidate.type === CSSRule.STYLE_RULE && (candidate as CSSStyleRule).selectorText === selector)
  expect(rule, selector).toBeTruthy()
  return rule!.style
}

// Design §6: name, light, dark.
const TABLE = [
  ['--ground', '#f2f3f6', '#121316'],
  ['--panel', '#ffffff', '#1e2024'],
  ['--inset', '#eceef2', '#2b2e34'],
  ['--ink', '#17181c', '#f4f5f7'],
  ['--soft', '#5c5f69', '#a9adb8'],
  ['--rule', '#dcdee4', '#363a42'],
  ['--action', '#0062d6', '#6cb0ff'],
  ['--action-ink', '#ffffff', '#07182c'],
  ['--action-soft', '#e4effc', '#1d3048'],
  // The chosen part of a control with two parts; in the dark scheme the panel is darker than its track.
  ['--thumb', '#ffffff', '#4a4e57'],
] as const

const theme = rules('theme.css')
const darkMedia = theme.find((rule): rule is CSSMediaRule => rule.type === CSSRule.MEDIA_RULE)
const SCHEMES = {
  light: styleRule(theme, ':root'),
  dark: styleRule(Array.from(darkMedia!.cssRules), ':root'),
}

describe('theme colours', () => {
  it('is light by default and dark when the system asks for it', () => {
    expect(darkMedia!.media.mediaText).toBe('(prefers-color-scheme: dark)')
    for (const [name, light, dark] of TABLE) {
      expect(SCHEMES.light.getPropertyValue(name).trim(), name).toBe(light)
      expect(SCHEMES.dark.getPropertyValue(name).trim(), name).toBe(dark)
    }
    expect(SCHEMES.light.getPropertyValue('--lift').trim()).not.toBe('')
    expect(SCHEMES.dark.getPropertyValue('--lift').trim()).toBe('none')
  })

  it('gives the header the dark values while the radar is open', () => {
    const header = styleRule(theme, ".site-header[data-area='radar']")
    expect(header.getPropertyValue('color-scheme')).toBe('dark')
    for (const name of [...TABLE.map(row => row[0]), '--lift']) {
      expect(header.getPropertyValue(name).trim(), name).toBe(SCHEMES.dark.getPropertyValue(name).trim())
    }
  })

  const PAIRS = [
    ...['--ink', '--soft'].flatMap(text => ['--ground', '--panel', '--inset'].map(fill => [text, fill])),
    ['--action', '--panel'],
    ['--action', '--ground'],
    // The swap button, and what is pressed.
    ['--action', '--inset'],
    ['--ink', '--thumb'],
    ['--action-ink', '--action'],
    ['--ink', '--action-soft'],
    // A chosen journey card keeps its secondary text.
    ['--soft', '--action-soft'],
  ]

  it.each(Object.entries(SCHEMES))('keeps text at 4.5:1 in the %s scheme', (_scheme, values) => {
    for (const [text, fill] of PAIRS) {
      const ratio = contrastRatio(values.getPropertyValue(text).trim(), values.getPropertyValue(fill).trim())
      expect(ratio, `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5)
    }
  })
})

describe('a pressed option of the search', () => {
  it.each(Object.entries(SCHEMES))('has a ring of 3:1 against its tint and what is around it in the %s scheme', (_scheme, values) => {
    for (const around of ['--action-soft', '--ground', '--panel']) {
      const ratio = contrastRatio(values.getPropertyValue('--action').trim(), values.getPropertyValue(around).trim())
      expect(ratio, around).toBeGreaterThanOrEqual(3)
    }
  })
})

describe('more contrast', () => {
  const media = (condition: string) => {
    const rule = theme.find((one): one is CSSMediaRule =>
      one.type === CSSRule.MEDIA_RULE && (one as CSSMediaRule).media.mediaText === condition)
    expect(rule, condition).toBeTruthy()
    return Array.from(rule!.cssRules)
  }
  const MORE = '(prefers-contrast: more)'
  const more = {
    light: styleRule(media(MORE), ':root'),
    dark: styleRule(media(`${MORE} and (prefers-color-scheme: dark)`), ':root'),
  }

  /** As they cascade: the dark rules come last. */
  const strong = (scheme: 'light' | 'dark', name: string) => (
    (scheme === 'dark' && more.dark.getPropertyValue(name))
    || more.light.getPropertyValue(name) || SCHEMES[scheme].getPropertyValue(name)
  ).trim()

  it.each(['light', 'dark'] as const)('has stronger texts and edges in the %s scheme', (scheme) => {
    const value = (name: string) => strong(scheme, name)
    for (const fill of ['--ground', '--panel', '--inset']) {
      expect(contrastRatio(value('--soft'), value(fill)), `--soft on ${fill}`).toBeGreaterThanOrEqual(7)
      expect(contrastRatio(value('--action'), value(fill)), `--action on ${fill}`).toBeGreaterThanOrEqual(7)
      expect(contrastRatio(value('--rule'), value(fill)), `--rule on ${fill}`).toBeGreaterThanOrEqual(3)
    }
    expect(contrastRatio(value('--action-ink'), value('--action'))).toBeGreaterThanOrEqual(7)
    // Cards have no border otherwise.
    expect(value('--lift')).toBe('0 0 0 1px var(--rule)')
  })

  it('gives the header of the radar the dark values', () => {
    const header = styleRule(media(MORE), ".site-header[data-area='radar']")
    for (const name of ['--soft', '--rule', '--action', '--lift']) {
      expect(header.getPropertyValue(name).trim(), name).toBe(strong('dark', name))
    }
  })
})

describe('the radar', () => {
  it('has the page around it, scrollbar included, as dark as itself', () => {
    const page = styleRule(rules('index.css'), ":root:has(.site[data-area='radar'])")
    expect(page.getPropertyValue('color-scheme')).toBe('dark')
    expect(page.getPropertyValue('background')).toMatch(/#070510|rgb\(7, 5, 16\)/)
  })

  it('keeps its own font, scheme and number style', () => {
    const shell = styleRule(rules('App.css'), '.orbital-shell')
    expect(shell.getPropertyValue('font-family')).toBe('"Bahnschrift", "Segoe UI", sans-serif')
    expect(shell.getPropertyValue('color-scheme')).toBe('dark')
    expect(shell.getPropertyValue('font-variant-numeric')).toBe('normal')
  })

  it('keeps its focus ring and selection colours', () => {
    const app = rules('App.css')
    expect(styleRule(app, '.orbital-shell :is(button, input, summary, a):focus-visible')
      .getPropertyValue('outline-color')).toBe('rgb(231, 255, 73)')
    const selection = styleRule(app, '.orbital-shell ::selection')
    expect([selection.getPropertyValue('background'), selection.getPropertyValue('color')]).toEqual(['rgb(53, 243, 255)', 'rgb(7, 5, 16)'])
  })
})
