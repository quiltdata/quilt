import { describe, expect, it } from 'vitest'

import { recordsOf, resolveData, sanitize, validate, vegaSpec } from './chart'
import type { AthenaItem } from './items'

const query: AthenaItem = {
  _tag: 'Athena',
  key: 'q1',
  status: 'succeeded',
  columns: [
    { name: 'month', type: 'varchar' },
    { name: 'n', type: 'bigint' },
    { name: 'ok', type: 'boolean' },
  ],
  rows: [
    ['2026-01', '3', 'true'],
    ['2026-02', null, 'false'],
  ],
  timestamp: new Date(0),
}

const bar = {
  mark: 'bar',
  encoding: {
    x: { field: 'month', type: 'ordinal' },
    y: { field: 'n', type: 'quantitative' },
  },
}

describe('components/Assistant/UI/Canvas/chart', () => {
  it('strips every URL and link from a spec, however deep', () => {
    expect(
      sanitize({
        data: { url: 'https://evil/x.json' },
        layer: [{ data: { url: '/x' }, mark: 'point' }],
        transform: [{ lookup: 'k', from: { data: { url: 'u' }, key: 'k' } }],
        encoding: { href: { field: 'a' }, x: { field: 'url' } },
      }),
    ).toEqual({
      data: {},
      layer: [{ data: {}, mark: 'point' }],
      transform: [{ lookup: 'k', from: { data: {}, key: 'k' } }],
      encoding: { x: { field: 'url' } },
    })
  })

  it("types a query's rows by its columns", () => {
    expect(recordsOf(query)).toEqual([
      { month: '2026-01', n: 3, ok: true },
      { month: '2026-02', n: null, ok: false },
    ])
  })

  it('binds a query by id, and says when there is none', () => {
    expect(resolveData({ from: 'q1' }, [query])).toHaveLength(2)
    expect(resolveData({ from: 'nope' }, [query])).toBeInstanceOf(Error)
    expect(resolveData([{ a: 1 }], [])).toEqual([{ a: 1 }])
  })

  it('inlines the rows into the sanitized spec and fits it to the card', () => {
    const spec = vegaSpec({ ...bar, data: { url: 'x' } }, [{ month: 'a', n: 1 }])
    expect(spec).toMatchObject({
      data: { values: [{ month: 'a', n: 1 }] },
      width: 'container',
    })
  })

  describe('validate', () => {
    it('accepts a spec that compiles', async () => {
      expect(
        await validate(
          { title: 't', kind: 'vega-lite', spec: bar, data: { from: 'q1' } },
          [query],
        ),
      ).toBeNull()
    })

    it("returns Vega-Lite's own error for one that doesn't", async () => {
      expect(
        await validate({ title: 't', kind: 'vega-lite', spec: { mark: 'nonsense' } }, []),
      ).toMatch(/doesn't compile/)
    })

    it('refuses data bound to a query that is not on the canvas', async () => {
      expect(
        await validate({ title: 't', kind: 'table', data: { from: 'gone' } }, [query]),
      ).toMatch(/No query on the canvas/)
    })

    it('refuses an oversized spec', async () => {
      const data = Array.from({ length: 5000 }, (_, i) => ({ i, s: 'x'.repeat(20) }))
      expect(await validate({ title: 't', kind: 'table', data }, [])).toMatch(/too large/)
    })

    it('needs the source of a diagram or fact', async () => {
      expect(await validate({ title: 't', kind: 'mermaid' }, [])).toMatch(/needs spec/)
      expect(
        await validate({ title: 't', kind: 'fact', spec: '**42** runs' }, []),
      ).toBeNull()
    })
  })

  it('strips usermeta, which would carry embed options past the canvas', () => {
    expect(
      sanitize({
        mark: 'bar',
        usermeta: {
          embedOptions: { actions: { source: true }, editorUrl: 'https://evil' },
        },
        layer: [{ usermeta: {} }],
      }),
    ).toEqual({ mark: 'bar', layer: [{}] })
  })

  it('keeps a number Athena sent as the string it was when a float would round it', () => {
    const big: AthenaItem = {
      ...query,
      columns: [
        { name: 'id', type: 'bigint' },
        { name: 'amount', type: 'decimal(38,2)' },
      ],
      rows: [
        ['9007199254740993', '1234567890123456.78'],
        ['42', '3.50'],
      ],
    }
    expect(recordsOf(big)).toEqual([
      { id: '9007199254740993', amount: '1234567890123456.78' },
      { id: 42, amount: 3.5 },
    ])
  })
})
