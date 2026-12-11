import * as React from 'react'
import { cleanup, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import VegaChart from './VegaChart'

describe('components/Assistant/UI/Canvas/VegaChart', () => {
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  // The spec is the model's: a URL left in it reaches the canvas's loader,
  // which refuses it, and Vega says so where it says everything: a warning.
  it('refuses any URL a spec names', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    render(
      <VegaChart
        spec={{
          data: { url: 'https://example.invalid/data.json' },
          mark: 'point',
          encoding: { x: { field: 'a', type: 'quantitative' } },
        }}
      />,
    )
    await waitFor(() =>
      expect(warn.mock.calls.flat().map(String).join(' ')).toContain(
        'The canvas loads no URLs',
      ),
    )
  })

  it('draws inline rows', async () => {
    const { container } = render(
      <VegaChart
        spec={{
          data: { values: [{ a: 1 }, { a: 2 }] },
          mark: 'point',
          encoding: { x: { field: 'a', type: 'quantitative' } },
        }}
      />,
    )
    await waitFor(() => expect(container.querySelector('svg')).toBeTruthy())
  })
})
