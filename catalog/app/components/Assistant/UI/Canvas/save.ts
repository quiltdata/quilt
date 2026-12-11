import * as React from 'react'

import type { ExtraFile, ExtraFiles } from '../../Model/SessionSave'

import * as Chart from './chart'
import { arrange, revised, type Feedback } from './feedback'
import type { Item } from './items'

const pad = (n: number) => String(n).padStart(3, '0')

const csvCell = (v: unknown) => {
  if (v == null) return ''
  const s = String(v)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

const toCsv = (columns: readonly string[], rows: readonly (readonly unknown[])[]) =>
  [columns, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n'

/**
 * The canvas as files in the session package, oldest first, as the user left
 * it: an edited query is saved as edited, a dismissed item not at all. Rows
 * are tool results, so they go only where the save includes results; a
 * chart's spec goes regardless, naming the query its rows came from.
 */
export function canvasFiles(
  items: readonly Item[],
  includeResults: boolean,
  /** What charts' rows are bound against; dismissed items included. */
  all: readonly Item[] = items,
): ExtraFile[] {
  const files: ExtraFile[] = []
  const queryFile = new Map<string, string>()
  const ordered = [...items].sort((a, b) => a.timestamp.getTime() - b.timestamp.getTime())

  let q = 0
  ordered.forEach((item) => {
    if (item._tag !== 'Athena' || !item.sql) return
    q += 1
    const base = `canvas/queries/${pad(q)}`
    queryFile.set(item.key, `${base}.sql`)
    files.push({
      path: `${base}.sql`,
      body: `${item.sql.trim()}\n`,
      type: 'application/sql',
      about: 'an Athena query, as last run',
    })
    if (includeResults && item.rows && item.columns) {
      files.push({
        path: `${base}.csv`,
        body: toCsv(
          item.columns.map((c) => c.name),
          item.rows,
        ),
        type: 'text/csv',
        about: item.truncated ? 'its first rows' : 'its rows',
      })
    }
  })

  let c = 0
  ordered.forEach((item) => {
    if (item._tag !== 'Chart') return
    c += 1
    const base = `canvas/charts/${pad(c)}`
    const data = item.data as Chart.ChartData | undefined
    const source = data && !Array.isArray(data) ? queryFile.get(data.from) : undefined
    const rows = includeResults ? Chart.resolveData(data, all) : undefined
    const resolved = rows instanceof Error ? undefined : rows
    switch (item.kind) {
      case 'vega-lite':
        files.push({
          path: `${base}.vl.json`,
          body: `${JSON.stringify(
            {
              ...Chart.vegaSpec(item.spec, resolved),
              title: item.title,
              ...(source && { usermeta: { source } }),
            },
            null,
            2,
          )}\n`,
          type: 'application/json',
          about: `"${item.title}", a Vega-Lite chart`,
        })
        return
      case 'mermaid':
        files.push({
          path: `${base}.mmd`,
          body: `${String(item.spec ?? '')}\n`,
          type: 'text/plain',
          about: `"${item.title}", a diagram`,
        })
        return
      case 'fact':
        files.push({
          path: `${base}.md`,
          body: `# ${item.title}\n\n${String(item.spec ?? '')}\n`,
          type: 'text/markdown',
          about: `"${item.title}"`,
        })
        return
      case 'table':
        if (!resolved) return
        {
          const columns = Array.from(new Set(resolved.flatMap((r) => Object.keys(r))))
          files.push({
            path: `${base}.csv`,
            body: toCsv(
              columns,
              resolved.map((r) => columns.map((k) => r[k])),
            ),
            type: 'text/csv',
            about: `"${item.title}", a table`,
          })
        }
    }
  })
  return files
}

/** The session save's view of the canvas, read at the click. */
export function useCanvasFiles(items: Item[], feedback: Feedback): ExtraFiles {
  const current = React.useRef({ shown: items, all: items })
  current.current = {
    shown: arrange(items, feedback),
    all: revised(items, feedback.revisions),
  }
  return React.useCallback(
    (includeResults) =>
      canvasFiles(current.current.shown, includeResults, current.current.all),
    [],
  )
}
