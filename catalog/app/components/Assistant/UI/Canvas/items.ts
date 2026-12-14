import type * as Conversation from '../../Model/Conversation'
import * as SessionPackage from '../../Model/SessionPackage'
import type * as Tool from '../../Model/Tool'

import type { ChartData, ChartKind } from './chart'

export interface AthenaColumn {
  name: string
  type: string
}

/** A cell as Athena returns it; `null` is SQL NULL. */
export type AthenaCell = string | null

export type AthenaStatus = 'running' | 'succeeded' | 'failed'

/**
 * One query on the canvas: an `athena_query` call and the
 * `athena_query_results` polls that followed it for the same execution.
 */
export interface AthenaItem {
  readonly _tag: 'Athena'
  /** The `toolUseId` of the call that made the item, stable from running to done. */
  readonly key: string
  readonly status: AthenaStatus
  readonly sql?: string
  readonly database?: string
  readonly catalog?: string
  readonly workgroup?: string
  readonly executionId?: string
  readonly columns?: AthenaColumn[]
  readonly rows?: AthenaCell[][]
  readonly truncated?: boolean
  /** The result's text, where it carries no rows: an error, or an older server's table. */
  readonly text?: string
  readonly timestamp: Date
}

/** A chart, diagram, table or fact Qurator put on the canvas with `canvas_show`. */
export interface ChartItem {
  readonly _tag: 'Chart'
  readonly key: string
  /** Every `canvas_show` call that made or revised it: any is its id to `replaces`. */
  readonly ids: readonly string[]
  readonly title: string
  readonly kind: ChartKind
  readonly spec?: unknown
  readonly data?: ChartData
  readonly timestamp: Date
}

export type PreviewRef = Exclude<SessionPackage.Reference, { kind: 'bucket' }>

/** A file or package Qurator read, previewed as the catalog shows it. */
export interface PreviewItem {
  readonly _tag: 'Preview'
  readonly key: string
  readonly ref: PreviewRef
  readonly timestamp: Date
}

export type Item = AthenaItem | ChartItem | PreviewItem

// Tools that read one thing. A search or a listing touches many; the session
// view lists those.
const READS =
  /(^|__)(object_read|catalog_preview|s3_object_info|package_browse|package_revision)$/

/** The catalog's own tool, so unprefixed. */
export const CANVAS_SHOW = 'canvas_show'

const QUERY = /(^|__)athena_query$/
const RESULTS = /(^|__)athena_query_results$/

// The MCP server's own words for a query its poll outlived.
const RUNNING = /^Query still running \(execution_id: "?([^")]+)"?\)/

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)

const resultText = (result: Tool.Result) =>
  result.content
    .flatMap((c) => (c._tag === 'Text' ? [c.text] : []))
    .join('\n')
    .trim() || undefined

/** What a finished call says about its execution; `undefined` fields leave the item's as they are. */
function fromResult(result: Tool.Result): Partial<AthenaItem> {
  if (result.status === 'error') return { status: 'failed', text: resultText(result) }
  const s = result.structured
  if (!s || (s.state !== 'succeeded' && s.state !== 'running')) {
    // A server without structured results: its text is all there is, and
    // only it says whether the query is still running, and as which execution.
    const text = resultText(result)
    const running = text && RUNNING.exec(text)
    return running
      ? { status: 'running', executionId: running[1] }
      : { status: 'succeeded', text }
  }
  const where = {
    executionId: str(s.execution_id),
    sql: str(s.query),
    workgroup: str(s.workgroup),
    catalog: str(s.catalog),
    database: str(s.database),
  }
  if (s.state === 'running') return { status: 'running', ...where }
  return {
    status: 'succeeded',
    ...where,
    columns: Array.isArray(s.columns)
      ? s.columns.map((c: any) => ({
          name: String(c?.name ?? ''),
          type: String(c?.type ?? ''),
        }))
      : [],
    rows: Array.isArray(s.rows) ? (s.rows as AthenaCell[][]) : [],
    truncated: s.truncated === true,
    text: undefined,
  }
}

/**
 * Fields a later update names win; `undefined` ones keep what the item had,
 * except `text`, which a result with rows clears.
 */
function merge(item: AthenaItem, update: Partial<AthenaItem>): AthenaItem {
  const next: Record<string, unknown> = { ...item }
  Object.entries(update).forEach(([k, v]) => {
    if (v !== undefined || k === 'text') next[k] = v
  })
  return next as unknown as AthenaItem
}

function fromInput(input: Record<string, any>): Partial<AthenaItem> {
  return {
    sql: str(input.sql),
    database: str(input.database),
    catalog: str(input.catalog),
    workgroup: str(input.workgroup),
  }
}

interface Call {
  toolUseId: string
  name: string
  input: Record<string, any>
  result?: Tool.Result
  timestamp: Date
}

function calls(state: Conversation.State): Call[] {
  const done: Call[] = state.events.flatMap((e) =>
    e._tag === 'ToolUse' && !e.discarded
      ? [
          {
            toolUseId: e.toolUseId,
            name: e.name,
            input: e.input,
            result: e.result,
            timestamp: e.timestamp,
          },
        ]
      : [],
  )
  if (state._tag !== 'ToolUse') return done
  // Calls waiting for approval haven't run; only running ones are on the canvas.
  const running = Object.entries(state.calls).flatMap(([toolUseId, c]) =>
    c.approval
      ? []
      : [{ toolUseId, name: c.name, input: c.input, timestamp: state.timestamp }],
  )
  return done.concat(running)
}

/**
 * The canvas, newest first, as a pure function of the conversation: a
 * discarded event drops its item and a cleared conversation clears the canvas.
 * Only tools with a canvas renderer make items.
 */
export function canvasItems(state: Conversation.State): Item[] {
  const items: AthenaItem[] = []
  const charts: ChartItem[] = []
  const previews: PreviewItem[] = []
  const order: string[] = []
  for (const call of calls(state)) {
    if (READS.test(call.name)) {
      if (call.result?.status !== 'success') continue
      SessionPackage.referencesIn(call.input).forEach((ref) => {
        if (ref.kind === 'bucket') return
        const key = `preview:${SessionPackage.referenceId(ref)}`
        // First read places it; reading it again doesn't move it.
        if (previews.some((p) => p.key === key)) return
        previews.push({ _tag: 'Preview', key, ref, timestamp: call.timestamp })
        order.push(key)
      })
      continue
    }
    if (call.name === CANVAS_SHOW) {
      // Only a shown item: a refused spec went back to the model to correct.
      if (call.result?.status !== 'success') continue
      const replaced = str(call.input.replaces)
      const at = replaced ? charts.findIndex((c) => c.ids.includes(replaced)) : -1
      const chart: ChartItem = {
        _tag: 'Chart',
        // A revision stays the item it revises: pinned, dismissed or selected
        // as that one was, where it was.
        key: at >= 0 ? charts[at].key : call.toolUseId,
        ids: at >= 0 ? [...charts[at].ids, call.toolUseId] : [call.toolUseId],
        title: str(call.input.title) ?? 'Chart',
        kind: call.input.kind,
        spec: call.input.spec,
        data: call.input.data,
        timestamp: call.timestamp,
      }
      if (at >= 0) {
        charts[at] = chart
      } else {
        charts.push(chart)
        order.push(call.toolUseId)
      }
      continue
    }
    if (QUERY.test(call.name)) {
      const base: AthenaItem = {
        _tag: 'Athena',
        key: call.toolUseId,
        status: 'running',
        timestamp: call.timestamp,
        ...fromInput(call.input),
      }
      items.push(call.result ? merge(base, fromResult(call.result)) : base)
      order.push(call.toolUseId)
      continue
    }
    if (RESULTS.test(call.name)) {
      const executionId = str(call.input.execution_id)
      const at = executionId ? items.findIndex((i) => i.executionId === executionId) : -1
      const update: Partial<AthenaItem> = call.result
        ? fromResult(call.result)
        : { status: 'running' }
      if (at >= 0) {
        // The item keeps its first timestamp: a running query's time counts from its start.
        items[at] = merge(items[at], update)
      } else {
        items.push(
          merge(
            {
              _tag: 'Athena',
              key: call.toolUseId,
              status: 'running',
              executionId,
              timestamp: call.timestamp,
            },
            update,
          ),
        )
        order.push(call.toolUseId)
      }
    }
  }
  const byKey = new Map<string, Item>(
    [...items, ...charts, ...previews].map((i) => [i.key, i]),
  )
  return order.flatMap((k) => byKey.get(k) ?? []).reverse()
}
