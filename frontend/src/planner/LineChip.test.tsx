// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { LineChip } from './LineChip'

afterEach(cleanup)

// As on the signs in Berlin.
describe('LineChip', () => {
  it.each([
    ['S1', 's_bahn', 'round'],
    ['U2', 'u_bahn', 'square'],
    ['100', 'bus', 'square'],
  ] as const)('shapes %s by its mode', (name, mode, shape) => {
    render(<LineChip name={name} mode={mode} color={null} />)
    expect(screen.getByText(name).getAttribute('data-shape')).toBe(shape)
  })
})
