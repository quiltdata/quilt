import { describe, expect, it, vi } from 'vitest'

vi.mock('constants/config', () => ({ default: {} }))

import type { AthenaItem, ChartItem } from './items'
import { canvasFiles } from './save'

const query: AthenaItem = {
  _tag: 'Athena',
  key: 'q1',
  status: 'succeeded',
  sql: 'SELECT month, n FROM t',
  columns: [
    { name: 'month', type: 'varchar' },
    { name: 'n', type: 'bigint' },
  ],
  rows: [
    ['2026-01', '3'],
    ['a "quoted", value', null],
  ],
  timestamp: new Date(1),
}

const chart: ChartItem = {
  _tag: 'Chart',
  key: 'c1',
  ids: ['c1'],
  title: 'By month',
  kind: 'vega-lite',
  spec: { mark: 'bar', data: { url: 'https://x' } },
  data: { from: 'q1' },
  timestamp: new Date(2),
}

const fact: ChartItem = {
  _tag: 'Chart',
  key: 'f1',
  ids: ['f1'],
  title: 'Total',
  kind: 'fact',
  spec: '**42** runs',
  timestamp: new Date(3),
}

describe('components/Assistant/UI/Canvas/save', () => {
  it('saves each query, its rows and each chart, oldest first', () => {
    const files = canvasFiles([fact, chart, query], true)
    expect(files.map((f) => f.path)).toEqual([
      'canvas/queries/001.sql',
      'canvas/queries/001.csv',
      'canvas/charts/001.vl.json',
      'canvas/charts/002.md',
    ])
    expect(files[0].body).toBe('SELECT month, n FROM t\n')
    expect(files[1].body).toBe('month,n\n2026-01,3\n"a ""quoted"", value",\n')
    const spec = JSON.parse(files[2].body)
    expect(spec.data).toEqual({
      values: [
        { month: '2026-01', n: 3 },
        { month: 'a "quoted", value', n: null },
      ],
    })
    expect(spec.usermeta).toEqual({ source: 'canvas/queries/001.sql' })
    expect(JSON.stringify(spec)).not.toContain('https://x')
    expect(files[3].body).toBe('# Total\n\n**42** runs\n')
  })

  it('leaves the rows out of a save without results', () => {
    const files = canvasFiles([query, chart], false)
    expect(files.map((f) => f.path)).toEqual([
      'canvas/queries/001.sql',
      'canvas/charts/001.vl.json',
    ])
    expect(JSON.parse(files[1].body).data?.values).toBeUndefined()
  })

  it('binds a chart to a query the user dismissed', () => {
    const files = canvasFiles([chart], true, [query, chart])
    expect(JSON.parse(files[0].body).data.values).toHaveLength(2)
  })
})
