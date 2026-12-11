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
  React.useEffect(() => {
    if (!el) return
    setError(null)
    const result = embed(el, spec as VisualizationSpec, OPTIONS)
    result.catch((e: Error) => setError(e.message))
    return () => {
      result.then((r) => r.finalize()).catch(() => {})
    }
  }, [el, spec])
  return (
    <>
      <div className={classes.root} ref={setEl} />
      {error && <div className={classes.error}>{error}</div>}
    </>
  )
}
