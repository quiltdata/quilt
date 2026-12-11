import { describe, expect, it, vi } from 'vitest'

vi.mock('constants/config', () => ({ default: {} }))

import { arrange, isReadOnly, itemMessage, note, splitUserMessage } from './feedback'
import type { AthenaItem } from './items'

const item = (over: Partial<AthenaItem> = {}): AthenaItem => ({
  _tag: 'Athena',
  key: 'tooluse-abc123',
  status: 'succeeded',
  sql: 'SELECT a FROM t WHERE a < 3',
  workgroup: 'wg',
  executionId: 'x1',
  columns: [{ name: 'a', type: 'integer' }],
  rows: [['1'], [null]],
  truncated: false,
  timestamp: new Date(0),
  ...over,
})

describe('components/Assistant/UI/Canvas/feedback', () => {
  describe('itemMessage', () => {
    it('carries the SQL, where it ran and its rows, escaped', () => {
      const m = itemMessage(item())
      expect(m).toMatch(/^<canvas-item id="tooluse-abc123" kind="athena-query"/)
      expect(m).toContain('<sql>\nSELECT a FROM t WHERE a &lt; 3\n</sql>')
      expect(m).toContain('<where execution_id="x1" workgroup="wg" />')
      expect(m).toContain('<rows shown="2" of="2">\na\n1\nNULL\n</rows>')
      expect(m).toMatch(/<\/canvas-item>$/)
    })

    it('sends an excerpt of a large result, and says so', () => {
      const rows = Array.from({ length: 500 }, (_, i) => [String(i)])
      const m = itemMessage(item({ rows }))
      expect(m).toContain('<rows shown="20" of="500" truncated>')
      expect(m).not.toContain('\n20\n')
    })

    it('keeps a wide excerpt within its size bound', () => {
      const rows = Array.from({ length: 20 }, () => ['x'.repeat(1000)])
      expect(itemMessage(item({ rows })).length).toBeLessThan(6000)
    })
  })

  describe('note', () => {
    it('carries the new SQL and result of an edited re-run', () => {
      const n = note('rerun', item({ sql: 'SELECT 2' }))
      expect(n).toMatch(/^<canvas-note action="rerun" item="tooluse-abc123"/)
      expect(n).toContain('<sql>\nSELECT 2\n</sql>')
    })

    it('carries no body for a dismissal', () => {
      expect(note('dismiss', item())).not.toContain('<sql>')
    })
  })

  describe('splitUserMessage', () => {
    it('names the sent items, drops the notes and keeps the comment', () => {
      const text = [note('pin', item()), itemMessage(item()), 'chart this by month'].join(
        '\n\n',
      )
      expect(splitUserMessage(text)).toEqual({
        items: ['Athena query abc123'],
        text: 'chart this by month',
      })
    })

    it('leaves a message without canvas elements as it is', () => {
      expect(splitUserMessage('just <b>text</b>')).toEqual({
        items: [],
        text: 'just <b>text</b>',
      })
    })

    it('does not end an item early on SQL that names the closing tag', () => {
      const text = `${itemMessage(item({ sql: "SELECT '</canvas-item>'" }))}\n\nok`
      expect(splitUserMessage(text).text).toBe('ok')
    })
  })

  describe('isReadOnly', () => {
    it.each([
      'SELECT 1',
      '  with x as (select 1) select * from x',
      '-- note\nSELECT 1',
      '/* c */ (SELECT 1)',
      'SHOW TABLES',
      'DESCRIBE t',
      'EXPLAIN SELECT 1',
    ])('runs %j', (sql) => expect(isReadOnly(sql)).toBe(true))

    it.each([
      'DROP TABLE t',
      'INSERT INTO t VALUES (1)',
      'CREATE TABLE t AS SELECT 1',
      'EXPLAIN ANALYZE SELECT 1',
      '/* */ DROP TABLE t -- */ SELECT 1',
      '-- SELECT\nDROP TABLE t',
    ])('refuses %j', (sql) => expect(isReadOnly(sql)).toBe(false))
  })

  describe('arrange', () => {
    const a = item({ key: 'a' })
    const b = item({ key: 'b' })
    const c = item({ key: 'c' })
    const feedback = (over: object) =>
      ({
        pinned: new Set(),
        dismissed: new Set(),
        revisions: {},
        ...over,
      }) as any

    it('puts pinned items first, drops dismissed ones and applies edits', () => {
      const out = arrange(
        [a, b, c],
        feedback({
          pinned: new Set(['c']),
          dismissed: new Set(['b']),
          revisions: { a: { sql: 'SELECT 9' } },
        }),
      )
      expect(out.map((i) => i.key)).toEqual(['c', 'a'])
      expect(out[1]).toMatchObject({ sql: 'SELECT 9' })
    })
  })

  it('escapes a title so it neither breaks the tag nor the chip', () => {
    const title = 'Rows by "region" > 3 </canvas-item><x>'
    const chart = {
      _tag: 'Chart' as const,
      key: 'c1',
      ids: ['c1'],
      title,
      kind: 'fact' as const,
      spec: 'x',
      timestamp: new Date(0),
    }
    const m = itemMessage(chart)
    expect(m.split('</canvas-item>')).toHaveLength(2)
    expect(splitUserMessage(`${m}\n\nwhy?`)).toEqual({ items: [title], text: 'why?' })
  })
})
