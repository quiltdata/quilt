import * as Eff from 'effect'

import type { AthenaColumn, AthenaItem } from './items'

export const KINDS = ['vega-lite', 'mermaid', 'table', 'fact'] as const

export type ChartKind = (typeof KINDS)[number]

export type Rows = Record<string, unknown>[]

/** Rows inline, or the rows of an Athena item on the canvas, by its id. */
export type ChartData = Rows | { from: string }

const S = Eff.Schema

export const CanvasShowSchema = S.Struct({
  title: S.String.annotations({ description: 'a short title for the item' }),
  kind: S.Literal(...KINDS).annotations({
    description:
      'vega-lite: a chart from a Vega-Lite spec; mermaid: a diagram; table: rows as a table; fact: a figure or short finding in markdown',
  }),
  spec: S.optional(
    S.Union(S.String, S.Record({ key: S.String, value: S.Unknown })).annotations({
      description:
        'vega-lite: the spec object, without data (pass data instead); mermaid: the diagram source; fact: the markdown. Not used for table.',
    }),
  ),
  data: S.optional(
    S.Union(
      S.Array(S.Record({ key: S.String, value: S.Unknown })),
      S.Struct({
        from: S.String.annotations({
          description: 'the tool use id of an athena_query call whose rows to use',
        }),
      }),
    ).annotations({
      description:
        'rows for vega-lite or table: inline, or { from } to bind the rows of a query on the canvas, which re-renders when the user re-runs it. Prefer { from } over copying rows.',
    }),
  ),
  replaces: S.optional(
    S.String.annotations({
      description: 'the tool use id of an earlier canvas_show item this one revises',
    }),
  ),
}).annotations({
  title: 'show on the canvas',
  description:
    'Show a chart, diagram, table or fact on the canvas beside the chat. The user can send it back to you with a comment. Renders declarative specs only: no URLs are loaded.',
})

export type CanvasShowInput = typeof CanvasShowSchema.Type

// Big enough for any hand-written spec; inline rows past it belong in a query.
export const MAX_SPEC_CHARS = 100_000

// `url` and `href` reach the network; `usermeta` carries `embedOptions`,
// which vega-embed merges over the canvas's own and would turn its source
// view and editor link (a URL of the spec's choosing) back on.
const UNSAFE = new Set(['url', 'href', 'usermeta'])

/**
 * A Vega-Lite spec with every way out of the chart removed, however deep:
 * `url` data sources (layers, lookups, datasets), `href` encodings and
 * `usermeta`. The loader the canvas renders with refuses requests besides;
 * this keeps a spec that tried one from failing for a reason the user can't see.
 */
export function sanitize(spec: unknown): unknown {
  if (Array.isArray(spec)) return spec.map(sanitize)
  if (!spec || typeof spec !== 'object') return spec
  return Object.fromEntries(
    Object.entries(spec as Record<string, unknown>)
      .filter(([k]) => !UNSAFE.has(k))
      .map(([k, v]) => [k, sanitize(v)]),
  )
}

const NUMERIC = /^(tinyint|smallint|int|integer|bigint|real|double|float|decimal)/i

function coerce(value: string | null, column?: AthenaColumn): unknown {
  if (value == null) return null
  const type = column?.type ?? ''
  if (NUMERIC.test(type)) {
    const n = Number(value)
    // A number only where it is exact: a bigint past 2^53 or a long decimal
    // stays the string Athena sent rather than round.
    const digits = value.replace(/[^0-9]/g, '').replace(/^0+/, '').length
    return Number.isFinite(n) && digits <= 15 ? n : value
  }
  if (/^boolean/i.test(type)) return value === 'true'
  return value
}

/** An Athena item's rows as records, typed by its columns so a chart can scale them. */
export function recordsOf(item: AthenaItem): Rows {
  const columns = item.columns ?? []
  return (item.rows ?? []).map((row) =>
    Object.fromEntries(columns.map((c, i) => [c.name, coerce(row[i] ?? null, c)])),
  )
}

/** The rows a chart draws: inline, or its bound item's as they are now. */
export function resolveData(
  data: ChartData | undefined,
  items: readonly { key: string; _tag: string }[],
): Rows | Error | undefined {
  if (!data) return undefined
  if (Array.isArray(data)) return data
  const bound = items.find((i) => i.key === data.from)
  if (!bound || bound._tag !== 'Athena') {
    return new Error(`No query on the canvas has id "${data.from}".`)
  }
  const athena = bound as AthenaItem
  if (!athena.rows) return new Error(`The query "${data.from}" has no rows yet.`)
  return recordsOf(athena)
}

/** The spec a Vega-Lite item renders: sanitized, with its rows inlined. */
export function vegaSpec(spec: unknown, rows: Rows | undefined) {
  const clean = sanitize(spec) as Record<string, unknown>
  return {
    ...clean,
    ...(rows && { data: { values: rows } }),
    width: clean.width ?? 'container',
    autosize: clean.autosize ?? { type: 'fit', contains: 'padding' },
  }
}

/**
 * Why `canvas_show` can't show its input, or `null`: checked before the item
 * appears, so the model gets the error back and can correct the spec.
 */
export async function validate(
  input: CanvasShowInput,
  items: readonly { key: string; _tag: string }[],
): Promise<string | null> {
  const size =
    JSON.stringify(input.spec ?? '').length + JSON.stringify(input.data ?? '').length
  if (size > MAX_SPEC_CHARS) {
    return `The spec and data are too large (${size} characters; at most ${MAX_SPEC_CHARS}). Bind a query's rows with data: { from } instead of inlining them.`
  }
  const rows = resolveData(input.data as ChartData | undefined, items)
  if (rows instanceof Error) return rows.message
  switch (input.kind) {
    case 'vega-lite': {
      if (!input.spec || typeof input.spec !== 'object') {
        return 'A vega-lite item needs spec: a Vega-Lite spec object.'
      }
      try {
        const vl = await import('vega-lite')
        vl.compile(vegaSpec(input.spec, rows ?? []) as any)
      } catch (e) {
        return `The Vega-Lite spec doesn't compile: ${e instanceof Error ? e.message : e}`
      }
      return null
    }
    case 'mermaid':
    case 'fact':
      return typeof input.spec === 'string' && input.spec.trim()
        ? null
        : `A ${input.kind} item needs spec: its ${input.kind === 'fact' ? 'markdown' : 'diagram source'} as a string.`
    case 'table':
      return rows
        ? null
        : 'A table item needs data: rows, or { from } a query on the canvas.'
  }
}
