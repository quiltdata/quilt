import type * as Conversation from '../../Model/Conversation'
import type * as Tool from '../../Model/Tool'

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

export type Item = AthenaItem

const QUERY = /(^|__)athena_query$/
const RESULTS = /(^|__)athena_query_results$/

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
    // A server without structured results: its text is all there is.
    return { status: 'succeeded', text: resultText(result) }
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
  for (const call of calls(state)) {
    if (QUERY.test(call.name)) {
      const base: AthenaItem = {
        _tag: 'Athena',
        key: call.toolUseId,
        status: 'running',
        timestamp: call.timestamp,
        ...fromInput(call.input),
      }
      items.push(call.result ? merge(base, fromResult(call.result)) : base)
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
      }
    }
  }
  return items.reverse()
}
