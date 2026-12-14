import * as Eff from 'effect'
import { describe, expect, it, vi } from 'vitest'

vi.mock('constants/config', () => ({ default: {} }))

import * as Content from '../../Model/Content'
import * as Conversation from '../../Model/Conversation'
import * as Tool from '../../Model/Tool'

import { canvasItems } from './items'

const at = new Date('2026-12-11T00:00:00Z')

const text = (t: string) => Content.ToolResultContentBlock.Text({ text: t })

const done = (
  toolUseId: string,
  name: string,
  input: Record<string, unknown>,
  result: Tool.Result,
  extra: { discarded?: boolean } = {},
) =>
  Conversation.Event.ToolUse({
    id: `e-${toolUseId}`,
    timestamp: at,
    toolUseId,
    name,
    input,
    result,
    ...extra,
  })

const succeeded = Tool.Result({
  status: 'success',
  content: [text('1 row(s):')],
  structured: {
    state: 'succeeded',
    execution_id: 'x1',
    query: 'SELECT a FROM t',
    workgroup: 'wg',
    catalog: 'AwsDataCatalog',
    database: 'db',
    columns: [{ name: 'a', type: 'integer' }],
    rows: [['1'], [null]],
    truncated: true,
  },
})

const running = Tool.Result({
  status: 'success',
  content: [text('Query still running')],
  structured: { state: 'running', execution_id: 'x1', query: 'SELECT a FROM t' },
})

const idle = (events: Conversation.Event[]) =>
  Conversation.State.Idle({ events, timestamp: at, error: Eff.Option.none() })

describe('components/Assistant/UI/Canvas/items', () => {
  it('shows a running query from its input, before any result', () => {
    const state = Conversation.State.ToolUse({
      events: [],
      timestamp: at,
      calls: {
        t1: {
          name: 'platform__athena_query',
          input: { sql: 'SELECT 1', database: 'db' },
        },
      },
    } as any)
    expect(canvasItems(state)).toEqual([
      {
        _tag: 'Athena',
        key: 't1',
        status: 'running',
        sql: 'SELECT 1',
        database: 'db',
        catalog: undefined,
        workgroup: undefined,
        timestamp: at,
      },
    ])
  })

  it('leaves a call waiting for approval off the canvas', () => {
    const state = Conversation.State.ToolUse({
      events: [],
      timestamp: at,
      calls: {
        t1: {
          name: 'platform__athena_query',
          input: { sql: 'SELECT 1' },
          approval: 'write',
        },
      },
    } as any)
    expect(canvasItems(state)).toEqual([])
  })

  it('fills the same item with the structured result', () => {
    const [item] = canvasItems(
      idle([done('t1', 'platform__athena_query', { sql: 'SELECT a FROM t' }, succeeded)]),
    )
    expect(item).toMatchObject({
      key: 't1',
      status: 'succeeded',
      executionId: 'x1',
      workgroup: 'wg',
      columns: [{ name: 'a', type: 'integer' }],
      rows: [['1'], [null]],
      truncated: true,
      text: undefined,
    })
  })

  it('merges a results poll into the query it follows, by execution id', () => {
    const items = canvasItems(
      idle([
        done('t1', 'platform__athena_query', { sql: 'SELECT a FROM t' }, running),
        done('t2', 'platform__athena_query_results', { execution_id: 'x1' }, succeeded),
      ]),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      key: 't1',
      status: 'succeeded',
      rows: [['1'], [null]],
    })
  })

  it('makes its own item of a poll for an execution it never saw start', () => {
    const items = canvasItems(
      idle([
        done('t2', 'platform__athena_query_results', { execution_id: 'x1' }, succeeded),
      ]),
    )
    expect(items).toMatchObject([{ key: 't2', executionId: 'x1', status: 'succeeded' }])
  })

  it('shows a failure with its message', () => {
    const [item] = canvasItems(
      idle([
        done(
          't1',
          'platform__athena_query',
          { sql: 'SELECT nope' },
          Tool.fail(text('Query failed: COLUMN_NOT_FOUND')),
        ),
      ]),
    )
    expect(item).toMatchObject({
      status: 'failed',
      sql: 'SELECT nope',
      text: 'Query failed: COLUMN_NOT_FOUND',
    })
  })

  it("shows an older server's text table as it is", () => {
    const [item] = canvasItems(
      idle([
        done(
          't1',
          'platform__athena_query',
          { sql: 'SELECT 1' },
          Tool.succeed(text('1 row(s):')),
        ),
      ]),
    )
    expect(item).toMatchObject({ status: 'succeeded', text: '1 row(s):' })
    expect(item).not.toHaveProperty('rows')
  })

  it('drops discarded calls and tools without a renderer, newest first', () => {
    const items = canvasItems(
      idle([
        done('t1', 'platform__athena_query', { sql: 'SELECT 1' }, succeeded),
        done('t2', 'platform__bucket_list', {}, Tool.succeed(text('b'))),
        done('t3', 'platform__athena_query', { sql: 'SELECT 2' }, succeeded, {
          discarded: true,
        }),
        done('t4', 'platform__athena_query', { sql: 'SELECT 3' }, succeeded),
      ]),
    )
    expect(items.map((i) => i.key)).toEqual(['t4', 't1'])
  })

  it('is empty for a cleared conversation', () => {
    expect(canvasItems(idle([]))).toEqual([])
  })

  it('shows a canvas_show item once shown, and lets a later one replace it', () => {
    const show = (id: string, input: Record<string, unknown>, ok = true) =>
      done(
        id,
        'canvas_show',
        input,
        ok ? Tool.succeed(text('Shown')) : Tool.fail(text('bad spec')),
      )
    const items = canvasItems(
      idle([
        done('q1', 'platform__athena_query', { sql: 'SELECT 1' }, succeeded),
        show('c1', {
          title: 'By month',
          kind: 'vega-lite',
          spec: {},
          data: { from: 'q1' },
        }),
        show('c2', { title: 'Broken', kind: 'vega-lite', spec: {} }, false),
        show('c3', {
          title: 'By month, stacked',
          kind: 'vega-lite',
          spec: {},
          replaces: 'c1',
        }),
      ]),
    )
    expect(items.map((i) => i.key)).toEqual(['c1', 'q1'])
    expect(items[0]).toMatchObject({ _tag: 'Chart', title: 'By month, stacked' })
  })

  it('previews each file or package a read names, once, in first-read order', () => {
    const ok = Tool.succeed(text('ok'))
    const items = canvasItems(
      idle([
        done('r1', 'platform__object_read', { uri: 's3://b/data/a.csv' }, ok),
        done('r2', 'platform__search_objects', { query: 'ext:.csv' }, ok),
        done('r3', 'platform__package_browse', { bucket: 'b', name: 'team/pkg' }, ok),
        done('r4', 'catalog_preview', { s3_uri: 's3://b/data/a.csv' }, ok),
        done(
          'r5',
          'platform__object_read',
          { uri: 's3://b/gone' },
          Tool.fail(text('404')),
        ),
        done('r6', 'platform__bucket_list', {}, ok),
      ]),
    )
    expect(items).toEqual([
      expect.objectContaining({
        _tag: 'Preview',
        ref: { kind: 'package', bucket: 'b', name: 'team/pkg' },
      }),
      expect.objectContaining({
        _tag: 'Preview',
        key: 'preview:s3://b/data/a.csv',
        ref: { kind: 'object', bucket: 'b', key: 'data/a.csv' },
      }),
    ])
  })

  it("reads a text-only server's running result as running, and merges its polls", () => {
    const stillRunning = Tool.succeed(
      text(
        'Query still running (execution_id: "x9").\nUse athena_query_results(execution_id="x9") to check status and fetch results.',
      ),
    )
    const items = canvasItems(
      idle([
        done('t1', 'platform__athena_query', { sql: 'SELECT 1' }, stillRunning),
        done(
          't2',
          'platform__athena_query_results',
          { execution_id: 'x9' },
          stillRunning,
        ),
      ]),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ key: 't1', status: 'running', executionId: 'x9' })
  })

  it('keeps a revised chart the item it revises', () => {
    const shown = Tool.succeed(text('Shown'))
    const items = canvasItems(
      idle([
        done('c1', 'canvas_show', { title: 'v1', kind: 'fact', spec: 'a' }, shown),
        done(
          'c2',
          'canvas_show',
          { title: 'v2', kind: 'fact', spec: 'b', replaces: 'c1' },
          shown,
        ),
        done(
          'c3',
          'canvas_show',
          { title: 'v3', kind: 'fact', spec: 'c', replaces: 'c2' },
          shown,
        ),
      ]),
    )
    expect(items).toMatchObject([{ key: 'c1', ids: ['c1', 'c2', 'c3'], title: 'v3' }])
  })
})
