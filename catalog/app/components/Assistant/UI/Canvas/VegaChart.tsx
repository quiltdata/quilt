import * as React from 'react'
import embed, { type VisualizationSpec } from 'vega-embed'
import * as M from '@material-ui/core'

// A model wrote the spec: it gets no network. `chart.sanitize` already strips
// every URL; this loader refuses whatever a spec still reaches for.
const refuse = () => Promise.reject(new Error('The canvas loads no URLs'))
const LOADER = {
  load: refuse,
  sanitize: refuse,
  http: refuse,
  file: refuse,
}

const OPTIONS = {
  actions: { compiled: false, editor: false, export: true, source: false },
  loader: LOADER as any,
  renderer: 'svg' as const,
  scaleFactor: 2,
}

const useStyles = M.makeStyles((t) => ({
  root: {
    width: '100%',
    '&.vega-embed': { display: 'block' },
    '&.vega-embed .vega-actions': { right: 0, top: 0 },
    '&.vega-embed .vega-actions::after, &.vega-embed .vega-actions::before': {
      display: 'none',
    },
    '& svg': { maxWidth: '100%' },
  },
  error: {
    color: t.palette.error.dark,
    ...t.typography.body2,
  },
}))

export default function VegaChart({ spec }: { spec: unknown }) {
  const classes = useStyles()
  const [el, setEl] = React.useState<HTMLElement | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  // The canvas re-derives its items on every conversation update; the chart is
  // drawn again only when what it draws changes.
  const json = React.useMemo(() => JSON.stringify(spec), [spec])
  React.useEffect(() => {
    if (!el) return
    let current = true
    setError(null)
    const result = embed(el, JSON.parse(json) as VisualizationSpec, OPTIONS)
    result.catch((e: Error) => current && setError(e.message))
    return () => {
      current = false
      result.then((r) => r.finalize()).catch(() => {})
    }
  }, [el, json])
  return (
    <>
      <div className={classes.root} ref={setEl} />
      {error && <div className={classes.error}>{error}</div>}
    </>
  )
}
