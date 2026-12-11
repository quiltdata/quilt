import cx from 'classnames'
import * as React from 'react'
import { Link } from 'react-router-dom'
import * as M from '@material-ui/core'

import Markdown from 'components/Markdown'
import * as Preview from 'components/Preview'
import Results from 'containers/Queries/Athena/Results'
import type { QueryExecution } from 'containers/Queries/Athena/model/requests'
import {
  useResults,
  useWaitForQueryExecution,
} from 'containers/Queries/Athena/model/requests'
import { doQueryResultsContainManifestEntries } from 'containers/Queries/Athena/model/createPackage'
import * as AthenaModel from 'containers/Queries/Athena/model/utils'
import * as AWS from 'utils/AWS'
import * as NamedRoutes from 'utils/NamedRoutes'

import type * as Conversation from '../../Model/Conversation'
import * as SessionPackage from '../../Model/SessionPackage'
import type * as SessionSave from '../../Model/SessionSave'
import { title as toolTitle } from '../../Model/Tool'

import * as Feedback from './feedback'
import * as Chart from './chart'
import {
  canvasItems,
  type AthenaItem,
  type ChartItem,
  type Item,
  type PreviewItem,
} from './items'

export const useItems = (state: Conversation.State) =>
  React.useMemo(() => canvasItems(state), [state])

const useStyles = M.makeStyles((t) => ({
  root: {
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    minWidth: 0,
  },
  head: {
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    gap: `${t.spacing(1)}px`,
    padding: t.spacing(2, 2, 0),
  },
  sheetHeader: {
    alignItems: 'center',
    display: 'flex',
    justifyContent: 'space-between',
  },
  tabs: {
    borderBottom: `1px solid ${t.palette.divider}`,
    minHeight: 0,
  },
  tab: {
    minHeight: 40,
    minWidth: 0,
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    flexGrow: 1,
    gap: `${t.spacing(2)}px`,
    minHeight: 0,
    overflowY: 'auto',
    padding: t.spacing(2),
  },
  count: { color: t.palette.text.secondary },
  mono: {
    fontFamily: t.typography.monospace?.fontFamily ?? 'monospace',
    overflowWrap: 'anywhere',
  },
  refs: {
    margin: 0,
    paddingLeft: t.spacing(2),
    '& li': { overflowWrap: 'anywhere', marginBottom: t.spacing(0.5) },
  },
}))

function RefLink({ r }: { r: SessionPackage.Reference }) {
  const { urls } = NamedRoutes.use()
  const [to, label] =
    r.kind === 'package'
      ? [urls.bucketPackageDetail(r.bucket, r.name), r.name]
      : r.kind === 'object'
        ? [urls.bucketFile(r.bucket, r.key), `${r.bucket}/${r.key}`]
        : [urls.bucketOverview(r.bucket), r.bucket]
  return (
    <M.Link component={Link} to={to}>
      {label}
    </M.Link>
  )
}

interface SessionViewProps {
  events: Conversation.Event[]
  save?: SessionSave.SessionSave
}

/** What the session touched, the tools it ran, and where it was saved. */
function SessionView({ events, save }: SessionViewProps) {
  const classes = useStyles()
  const { urls } = NamedRoutes.use()
  const refs = React.useMemo(() => SessionPackage.references(events), [events])
  const used = React.useMemo(() => {
    const counts = new Map<string, { ok: number; failed: number }>()
    events.forEach((e) => {
      if (e._tag !== 'ToolUse' || e.discarded || !SessionPackage.ran(e)) return
      const c = counts.get(e.name) ?? { ok: 0, failed: 0 }
      if (e.result.status === 'success') c.ok += 1
      else c.failed += 1
      counts.set(e.name, c)
    })
    return Array.from(counts)
  }, [events])
  const saved = save?.status._tag === 'saved' ? save.status : null
  return (
    <>
      <div>
        <M.Typography variant="subtitle2" gutterBottom>
          Touched in this session
        </M.Typography>
        {refs.length ? (
          <ul className={classes.refs}>
            {refs.map((r) => (
              <li key={SessionPackage.referenceId(r)}>
                <RefLink r={r} />
              </li>
            ))}
          </ul>
        ) : (
          <M.Typography variant="body2" color="textSecondary">
            Packages, files and buckets Qurator reads or writes show up here.
          </M.Typography>
        )}
      </div>
      <div>
        <M.Typography variant="subtitle2" gutterBottom>
          Tools used
        </M.Typography>
        {used.length ? (
          <ul className={classes.refs}>
            {used.map(([name, c]) => (
              <li key={name}>
                {toolTitle(name)}
                <span className={classes.count}>
                  {c.ok ? ` ×${c.ok}` : ''}
                  {c.failed ? ` · ${c.failed} failed` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <M.Typography variant="body2" color="textSecondary">
            Each tool Qurator runs is listed here.
          </M.Typography>
        )}
      </div>
      {save && (
        <div>
          <M.Typography variant="subtitle2" gutterBottom>
            Saved
          </M.Typography>
          {saved ? (
            <M.Link
              component={Link}
              className={classes.mono}
              to={urls.bucketPackageTree(saved.bucket, saved.name, saved.hash)}
            >
              {saved.name}@{saved.hash.slice(0, 8)}
            </M.Link>
          ) : (
            <M.Typography variant="body2" color="textSecondary">
              Save the session as a package from the + menu.
            </M.Typography>
          )}
        </div>
      )}
    </>
  )
}

const useCardStyles = M.makeStyles((t) => ({
  root: {
    background: t.palette.background.paper,
    border: `1px solid ${t.palette.divider}`,
    borderRadius: t.shape.borderRadius,
    flexShrink: 0,
  },
  header: {
    alignItems: 'center',
    display: 'flex',
    gap: `${t.spacing(1)}px`,
    padding: t.spacing(1, 1, 1, 2),
  },
  icon: {
    color: t.palette.text.secondary,
    fontSize: t.typography.body1.fontSize,
  },
  title: {
    flexGrow: 1,
    fontWeight: t.typography.fontWeightMedium,
    justifyContent: 'flex-start',
    textAlign: 'left',
  },
  status: {
    alignItems: 'center',
    color: t.palette.text.secondary,
    display: 'flex',
    gap: `${t.spacing(0.5)}px`,
    ...t.typography.body2,
  },
  failed: { color: t.palette.error.dark },
  // The Indicator Rule: the selected item wears the amber bracket.
  selected: {
    boxShadow: `inset 3px 0 0 ${t.palette.secondary.main}`,
  },
  form: {
    display: 'flex',
    flexDirection: 'column',
    gap: `${t.spacing(1)}px`,
  },
  code: {
    fontFamily: t.typography.monospace?.fontFamily ?? 'monospace',
    ...t.typography.body2,
  },
  // The Focus Ring Rule, as the chat header's buttons wear it.
  toggle: {
    '&&:focus-visible': {
      outline: `2px solid ${t.palette.primary.main}`,
      outlineOffset: -2,
    },
  },
  body: {
    borderTop: `1px solid ${t.palette.divider}`,
    display: 'flex',
    flexDirection: 'column',
    gap: `${t.spacing(1)}px`,
    padding: t.spacing(1, 2, 2),
  },
  sql: {
    maxHeight: t.spacing(30),
    overflow: 'auto',
    '& pre': { margin: 0 },
  },
  where: {
    color: t.palette.text.secondary,
    fontFamily: t.typography.monospace?.fontFamily ?? 'monospace',
    overflowWrap: 'anywhere',
    ...t.typography.caption,
  },
  text: {
    fontFamily: t.typography.monospace?.fontFamily ?? 'monospace',
    margin: 0,
    maxHeight: t.spacing(40),
    overflow: 'auto',
    whiteSpace: 'pre',
    ...t.typography.body2,
  },
  results: {
    // The console's grid pads itself for a page; on a card the card does.
    '& > .MuiPaper-root': { boxShadow: 'none', padding: 0 },
  },
  preview: {
    maxHeight: t.spacing(50),
    overflow: 'auto',
  },
  actions: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: `${t.spacing(1)}px`,
  },
}))

function useElapsed(since: Date, running: boolean) {
  const [now, setNow] = React.useState(() => Date.now())
  React.useEffect(() => {
    if (!running) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [running])
  return Math.max(0, Math.round((now - since.getTime()) / 1000))
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString()} ${n === 1 ? one : many}`

function AthenaStatusLine({ item }: { item: AthenaItem }) {
  const classes = useCardStyles()
  const elapsed = useElapsed(item.timestamp, item.status === 'running')
  if (item.status === 'running') {
    return (
      <span className={classes.status}>
        <M.CircularProgress size={12} thickness={5} aria-hidden />
        Running · {elapsed}s
      </span>
    )
  }
  if (item.status === 'failed') {
    return <span className={cx(classes.status, classes.failed)}>Failed</span>
  }
  if (!item.rows) return null
  return (
    <span className={classes.status}>
      {item.truncated
        ? `First ${plural(item.rows.length, 'row')}`
        : plural(item.rows.length, 'row')}
    </span>
  )
}

// Athena hands every cell over as a string; the console shows a null as empty.
const toConsoleRows = (rows: AthenaItem['rows']) =>
  (rows ?? []).map((r) => r.map((c) => c ?? ''))

/** Every row, read from Athena with the catalog's own client, a page at a time. */
function AllRows({ executionId }: { executionId: string }) {
  const execution = React.useMemo<QueryExecution>(
    () => ({ id: executionId }),
    [executionId],
  )
  const { data, loadMore } = useResults(execution)
  if (AthenaModel.isError(data)) {
    return (
      <M.Typography variant="body2" color="error">
        Couldn't load more rows: {data.message}
      </M.Typography>
    )
  }
  if (!AthenaModel.hasData(data)) return <M.LinearProgress />
  return (
    <Results
      columns={data.columns}
      rows={data.rows}
      onLoadMore={data.next ? loadMore : undefined}
    />
  )
}

function AthenaRows({ item }: { item: AthenaItem }) {
  const classes = useCardStyles()
  const [all, setAll] = React.useState(false)
  const columns = React.useMemo(
    () => (item.columns ?? []).map(({ name, type }) => ({ name, type })),
    [item.columns],
  )
  const rows = React.useMemo(() => toConsoleRows(item.rows), [item.rows])
  // The rows the tool returned stand until the user asks for the rest.
  React.useEffect(() => setAll(false), [item.rows])
  if (!item.rows) return null
  if (!item.rows.length) {
    return (
      <M.Typography variant="body2" color="textSecondary">
        No rows.
      </M.Typography>
    )
  }
  const paging = item.truncated && item.executionId
  return (
    <div className={classes.results}>
      {all && item.executionId ? (
        <React.Suspense fallback={<M.LinearProgress />}>
          <AllRows executionId={item.executionId} />
        </React.Suspense>
      ) : (
        <Results
          columns={columns}
          rows={rows}
          onLoadMore={paging ? () => setAll(true) : undefined}
        />
      )}
    </div>
  )
}

interface RerunProps {
  item: AthenaItem
  sql: string
  onDone: (revision: Partial<AthenaItem>) => void
  onError: (message: string) => void
}

/** Runs an edited query as the user, through the catalog's own Athena client, once. */
function Rerun({ item, sql, onDone, onError }: RerunProps) {
  const athena = AWS.Athena.use()
  const [id, setId] = React.useState<string>()
  const started = React.useRef(false)
  React.useEffect(() => {
    if (started.current || !athena) return
    started.current = true
    athena
      .startQueryExecution({
        QueryString: sql,
        WorkGroup: item.workgroup,
        ...(item.database && {
          QueryExecutionContext: { Catalog: item.catalog, Database: item.database },
        }),
        ResultConfiguration: { EncryptionConfiguration: { EncryptionOption: 'SSE_S3' } },
      })
      .promise()
      .then(({ QueryExecutionId }) =>
        QueryExecutionId
          ? setId(QueryExecutionId)
          : onError('Athena returned no execution id'),
      )
      .catch((e: Error) => onError(e.message))
  }, [athena, item, sql, onError])
  const execution = useWaitForQueryExecution(id)
  const { data } = useResults(id ? execution : null)
  // Settles once: the callbacks change with every render of the card above.
  const settled = React.useRef(false)
  React.useEffect(() => {
    if (settled.current) return
    const error = AthenaModel.isError(execution)
      ? execution
      : AthenaModel.isError(data)
        ? data
        : null
    if (error) {
      settled.current = true
      onError(error.message)
    } else if (id && AthenaModel.hasData(data)) {
      settled.current = true
      onDone({
        status: 'succeeded',
        sql,
        executionId: id,
        columns: data.columns.map(({ name, type }) => ({ name, type: type ?? '' })),
        rows: data.rows,
        truncated: !!data.next,
        text: undefined,
      })
    }
  }, [execution, data, id, sql, onDone, onError])
  return (
    <span className={useCardStyles().status}>
      <M.CircularProgress size={12} thickness={5} aria-hidden />
      Running your edit
    </span>
  )
}

interface EditorProps {
  item: AthenaItem
  feedback: Feedback.Feedback
  onClose: () => void
}

function Editor({ item, feedback, onClose }: EditorProps) {
  const classes = useCardStyles()
  const [draft, setDraft] = React.useState(item.sql ?? '')
  const [running, setRunning] = React.useState<string | null>(null)
  const [error, setError] = React.useState<string | null>(null)
  const run = () => {
    if (!Feedback.isReadOnly(draft)) {
      setError(
        'Only read-only SQL runs here (SELECT, WITH, VALUES, TABLE, SHOW, DESCRIBE, EXPLAIN).',
      )
      return
    }
    setError(null)
    setRunning(draft)
  }
  const done = React.useCallback(
    (revision: Partial<AthenaItem>) => {
      feedback.revise(item, revision)
      onClose()
    },
    [feedback, item, onClose],
  )
  const failed = React.useCallback((message: string) => {
    setRunning(null)
    setError(message)
  }, [])
  return (
    <div className={classes.form}>
      <M.TextField
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        multiline
        rows={3}
        rowsMax={12}
        variant="outlined"
        size="small"
        fullWidth
        disabled={!!running}
        inputProps={{ 'aria-label': 'Query', className: classes.code }}
        error={!!error}
        helperText={error}
      />
      <div className={classes.actions}>
        {running ? (
          <React.Suspense fallback={<M.CircularProgress size={12} />}>
            <Rerun item={item} sql={running} onDone={done} onError={failed} />
          </React.Suspense>
        ) : (
          <>
            <M.Button
              size="small"
              variant="contained"
              color="primary"
              onClick={run}
              disabled={!draft.trim() || !item.workgroup}
            >
              Run
            </M.Button>
            <M.Button size="small" onClick={onClose}>
              Cancel
            </M.Button>
            {!item.workgroup && (
              <span className={classes.status}>The workgroup it ran in is unknown.</span>
            )}
          </>
        )}
      </div>
    </div>
  )
}

interface SendProps {
  item: Item
  feedback: Feedback.Feedback
  onClose: () => void
}

function Send({ item, feedback, onClose }: SendProps) {
  const classes = useCardStyles()
  const [comment, setComment] = React.useState('')
  const send = (e: React.FormEvent) => {
    e.preventDefault()
    if (!comment.trim() || !feedback.idle) return
    feedback.send(item, comment)
    onClose()
  }
  return (
    <form className={classes.form} onSubmit={send}>
      <M.TextField
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="What should Qurator do with this?"
        variant="outlined"
        size="small"
        fullWidth
        autoFocus
        inputProps={{ 'aria-label': 'Comment for Qurator' }}
        helperText={feedback.idle ? undefined : 'Qurator is busy; send when it is done.'}
      />
      <div className={classes.actions}>
        <M.Button
          size="small"
          variant="contained"
          color="primary"
          type="submit"
          disabled={!comment.trim() || !feedback.idle}
        >
          Send
        </M.Button>
        <M.Button size="small" onClick={onClose}>
          Cancel
        </M.Button>
      </div>
    </form>
  )
}

interface CardProps {
  item: Item
  feedback?: Feedback.Feedback
  icon: string
  /** What the header calls the item in its buttons' labels: "query", "chart". */
  noun: string
  status?: React.ReactNode
  children: React.ReactNode
}

/** An item's frame: its title (which selects it), pin, dismiss and collapse. */
function Card({ item, feedback, icon, noun, status, children }: CardProps) {
  const classes = useCardStyles()
  const [open, setOpen] = React.useState(true)
  const id = `canvas-${item.key}`
  const selected = feedback?.selected === item.key
  const pinned = !!feedback?.pinned.has(item.key)
  return (
    <section
      className={cx(classes.root, selected && classes.selected)}
      aria-labelledby={`${id}-title`}
    >
      <div className={classes.header}>
        <M.Icon className={classes.icon} aria-hidden>
          {icon}
        </M.Icon>
        {feedback ? (
          <M.ButtonBase
            className={cx(classes.title, classes.toggle)}
            id={`${id}-title`}
            onClick={() => feedback.select(selected ? null : item.key)}
            aria-pressed={selected}
            title={selected ? `Selected: Qurator reads "this" as this ${noun}` : 'Select'}
          >
            {Feedback.itemTitle(item)}
          </M.ButtonBase>
        ) : (
          <span className={classes.title} id={`${id}-title`}>
            {Feedback.itemTitle(item)}
          </span>
        )}
        {status}
        {feedback && (
          <>
            <M.IconButton
              className={classes.toggle}
              size="small"
              onClick={() => feedback.togglePin(item)}
              aria-pressed={pinned}
              aria-label={pinned ? `Unpin ${noun}` : `Pin ${noun}`}
            >
              <M.Icon
                fontSize="small"
                className={pinned ? undefined : 'material-icons-outlined'}
              >
                push_pin
              </M.Icon>
            </M.IconButton>
            <M.IconButton
              className={classes.toggle}
              size="small"
              onClick={() => feedback.dismiss(item)}
              aria-label={`Dismiss ${noun}`}
            >
              <M.Icon fontSize="small">close</M.Icon>
            </M.IconButton>
          </>
        )}
        <M.IconButton
          className={classes.toggle}
          size="small"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={`${id}-body`}
          aria-label={open ? `Collapse ${noun}` : `Expand ${noun}`}
        >
          <M.Icon fontSize="small">{open ? 'expand_less' : 'expand_more'}</M.Icon>
        </M.IconButton>
      </div>
      {open && (
        <div className={classes.body} id={`${id}-body`}>
          {children}
        </div>
      )}
    </section>
  )
}

interface AthenaCardProps {
  item: AthenaItem
  feedback?: Feedback.Feedback
}

function AthenaCard({ item, feedback }: AthenaCardProps) {
  const classes = useCardStyles()
  const { urls } = NamedRoutes.use()
  const [form, setForm] = React.useState<'edit' | 'send' | null>(null)
  const closeForm = React.useCallback(() => setForm(null), [])
  const where = [item.database, item.catalog, item.workgroup].filter(Boolean).join(' / ')
  const edited = !!feedback?.revisions[item.key]
  const entries = React.useMemo(() => {
    const results = {
      columns: (item.columns ?? []).map(({ name, type }) => ({ name, type })),
      rows: toConsoleRows(item.rows),
    }
    return doQueryResultsContainManifestEntries(results) ? results : null
  }, [item.columns, item.rows])
  const console =
    item.executionId && item.workgroup
      ? urls.queriesAthenaExecution(item.workgroup, item.executionId)
      : urls.queriesAthena()
  return (
    <Card
      item={item}
      feedback={feedback}
      icon="storage"
      noun="query"
      status={
        <>
          {edited && <span className={classes.status}>Edited</span>}
          <AthenaStatusLine item={item} />
        </>
      }
    >
      {form === 'edit' && feedback ? (
        <Editor item={item} feedback={feedback} onClose={closeForm} />
      ) : (
        item.sql && (
          <div className={classes.sql}>
            <Markdown data={`\`\`\`sql\n${item.sql}\n\`\`\``} />
          </div>
        )
      )}
      {where && <div className={classes.where}>{where}</div>}
      <AthenaRows item={item} />
      {item.text && (
        <pre className={cx(classes.text, item.status === 'failed' && classes.failed)}>
          {item.text}
        </pre>
      )}
      {form === 'send' && feedback && (
        <Send item={item} feedback={feedback} onClose={closeForm} />
      )}
      {!form && (
        <div className={classes.actions}>
          <M.Button size="small" variant="outlined" component={Link} to={console}>
            Open in Athena
          </M.Button>
          {entries && (
            <React.Suspense fallback={<M.CircularProgress size={16} />}>
              <CreatePackage queryResults={entries} />
            </React.Suspense>
          )}
          {feedback && item.status !== 'running' && (
            <M.Button size="small" variant="outlined" onClick={() => setForm('edit')}>
              Edit &amp; re-run
            </M.Button>
          )}
          {feedback && item.status === 'succeeded' && !!item.rows?.length && (
            <M.Button
              size="small"
              variant="outlined"
              onClick={() => feedback.send(item, 'Chart this on the canvas.')}
              disabled={!feedback.idle}
            >
              Chart this
            </M.Button>
          )}
          {feedback && (
            <M.Button size="small" variant="outlined" onClick={() => setForm('send')}>
              Send to Qurator
            </M.Button>
          )}
        </div>
      )}
    </Card>
  )
}

// Vega loads with the first chart, not with Qurator.
const VegaChart = React.lazy(() => import('./VegaChart'))

// The console's own flow, offered where the console offers it: on rows that
// are package entries (logical key, physical key, size).
const CreatePackage = React.lazy(() => import('containers/Queries/Athena/CreatePackage'))

interface ChartCardProps {
  item: ChartItem
  items: Item[]
  feedback?: Feedback.Feedback
}

function ChartCard({ item, items, feedback }: ChartCardProps) {
  const classes = useCardStyles()
  const [sending, setSending] = React.useState(false)
  const rows = React.useMemo(
    () => Chart.resolveData(item.data as Chart.ChartData | undefined, items),
    [item.data, items],
  )
  const spec = React.useMemo(
    () => (rows instanceof Error ? null : Chart.vegaSpec(item.spec, rows)),
    [item.spec, rows],
  )
  const body = (() => {
    if (rows instanceof Error) {
      return <pre className={cx(classes.text, classes.failed)}>{rows.message}</pre>
    }
    switch (item.kind) {
      case 'vega-lite':
        return (
          <React.Suspense fallback={<M.LinearProgress />}>
            <VegaChart spec={spec} />
          </React.Suspense>
        )
      case 'mermaid':
        return <Markdown data={`\`\`\`mermaid\n${String(item.spec ?? '')}\n\`\`\``} />
      case 'fact':
        return <Markdown data={String(item.spec ?? '')} />
      case 'table':
        return <RowsTable rows={rows ?? []} />
      default:
        return null
    }
  })()
  const bound =
    item.data && !Array.isArray(item.data)
      ? items.find((i) => i.key === (item.data as { from: string }).from)
      : undefined
  return (
    <Card
      item={item}
      feedback={feedback}
      icon={
        item.kind === 'fact'
          ? 'lightbulb'
          : item.kind === 'table'
            ? 'table_chart'
            : 'insert_chart'
      }
      noun={item.kind === 'fact' ? 'fact' : item.kind === 'table' ? 'table' : 'chart'}
    >
      {body}
      {bound && <div className={classes.where}>From {Feedback.itemTitle(bound)}</div>}
      {sending && feedback ? (
        <Send item={item} feedback={feedback} onClose={() => setSending(false)} />
      ) : (
        feedback && (
          <div className={classes.actions}>
            <M.Button size="small" variant="outlined" onClick={() => setSending(true)}>
              Send to Qurator
            </M.Button>
          </div>
        )
      )}
    </Card>
  )
}

function RowsTable({ rows }: { rows: Chart.Rows }) {
  const columns = React.useMemo(
    () => Array.from(new Set(rows.flatMap((r) => Object.keys(r)))),
    [rows],
  )
  const cells = React.useMemo(
    () => rows.map((r) => columns.map((c) => (r[c] == null ? '' : String(r[c])))),
    [rows, columns],
  )
  return (
    <Results columns={columns.map((name) => ({ name, type: 'varchar' }))} rows={cells} />
  )
}

const renderPreviewMessage = ({
  heading,
  body,
  action,
}: {
  heading?: React.ReactNode
  body?: React.ReactNode
  action?: React.ReactNode
}) => (
  <div>
    {!!heading && <M.Typography variant="body2">{heading}</M.Typography>}
    {!!body && (
      <M.Typography variant="body2" color="textSecondary">
        {body}
      </M.Typography>
    )}
    {action}
  </div>
)

const renderPreviewAction = ({ label, ...rest }: { label: React.ReactNode }) => (
  <M.Button variant="outlined" size="small" {...rest}>
    {label}
  </M.Button>
)

/** The catalog's own preview of a file, as a listing shows it. */
function FilePreview({ bucket, objectKey }: { bucket: string; objectKey: string }) {
  const classes = useCardStyles()
  const handle = React.useMemo(() => ({ bucket, key: objectKey }), [bucket, objectKey])
  return (
    <div className={classes.preview}>
      <Preview.Load handle={handle} options={{ context: Preview.CONTEXT.LISTING }}>
        {(data: unknown) => (
          <Preview.Display
            data={data}
            noDownload={undefined}
            renderContents={(children: any) => (<>{children}</>) as $TSFixMe}
            renderProgress={() => <M.LinearProgress />}
            renderMessage={renderPreviewMessage}
            renderAction={renderPreviewAction}
            onData={undefined}
            props={undefined}
          />
        )}
      </Preview.Load>
    </div>
  )
}

interface PreviewCardProps {
  item: PreviewItem
  feedback?: Feedback.Feedback
}

function PreviewCard({ item, feedback }: PreviewCardProps) {
  const classes = useCardStyles()
  const { urls } = NamedRoutes.use()
  const [sending, setSending] = React.useState(false)
  const { ref } = item
  const [to, where] =
    ref.kind === 'package'
      ? [urls.bucketPackageDetail(ref.bucket, ref.name), `${ref.bucket} / ${ref.name}`]
      : [urls.bucketFile(ref.bucket, ref.key), `${ref.bucket}/${ref.key}`]
  return (
    <Card
      item={item}
      feedback={feedback}
      icon={ref.kind === 'package' ? 'inventory_2' : 'insert_drive_file'}
      noun={ref.kind === 'package' ? 'package' : 'file'}
    >
      <div className={classes.where}>{where}</div>
      {ref.kind === 'object' && <FilePreview bucket={ref.bucket} objectKey={ref.key} />}
      {sending && feedback ? (
        <Send item={item} feedback={feedback} onClose={() => setSending(false)} />
      ) : (
        <div className={classes.actions}>
          <M.Button size="small" variant="outlined" component={Link} to={to}>
            {ref.kind === 'package' ? 'Open package' : 'Open file'}
          </M.Button>
          {feedback && (
            <M.Button size="small" variant="outlined" onClick={() => setSending(true)}>
              Send to Qurator
            </M.Button>
          )}
        </div>
      )}
    </Card>
  )
}

interface ItemCardProps {
  item: Item
  items: Item[]
  feedback?: Feedback.Feedback
}

function ItemCard({ item, items, feedback }: ItemCardProps) {
  switch (item._tag) {
    case 'Athena':
      return <AthenaCard item={item} feedback={feedback} />
    case 'Chart':
      return <ChartCard item={item} items={items} feedback={feedback} />
    case 'Preview':
      return <PreviewCard item={item} feedback={feedback} />
  }
}

type View = 'canvas' | 'session'

/**
 * The view opens on the session until the first item appears, then on the
 * items; a cleared conversation puts it back on the session.
 */
function useView(hasItems: boolean) {
  const [view, setView] = React.useState<View>(hasItems ? 'canvas' : 'session')
  const first = React.useRef(true)
  React.useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setView(hasItems ? 'canvas' : 'session')
  }, [hasItems])
  return [view, setView] as const
}

interface CanvasProps {
  state: Conversation.State
  save?: SessionSave.SessionSave
  /** Where the user's actions on items go; without it the items are read-only. */
  feedback?: Feedback.Feedback
  /** Wide layout only; in the sheet the chat's own close does this. */
  onCatalog?: () => void
  /** The sheet's close. */
  onClose?: () => void
  className?: string
  id?: string
}

/**
 * What a Qurator session produces, live, beside the chat: each query and its
 * results as they run, and the session's own context.
 */
export default function Canvas({
  state,
  save,
  feedback,
  onCatalog,
  onClose,
  className,
  id,
}: CanvasProps) {
  const classes = useStyles()
  const raw = useItems(state)
  const items = React.useMemo(() => Feedback.arrange(raw, feedback), [raw, feedback])
  // Charts bind against every query, dismissed ones too.
  const all = React.useMemo(
    () => Feedback.revised(raw, feedback?.revisions),
    [raw, feedback?.revisions],
  )
  const [view, setView] = useView(items.length > 0)
  // Newest first: a new item lands at the top, which is where the user looks.
  const body = React.useRef<HTMLDivElement>(null)
  const newest = items[0]?.key
  React.useEffect(() => {
    if (newest) body.current?.scrollTo?.({ top: 0 })
  }, [newest])
  return (
    <aside className={cx(classes.root, className)} aria-label="Qurator canvas" id={id}>
      <div className={classes.head}>
        {onCatalog && (
          <M.Button variant="outlined" size="small" onClick={onCatalog}>
            Back to catalog view
          </M.Button>
        )}
        {onClose && (
          <div className={classes.sheetHeader}>
            <M.Typography variant="subtitle1">Canvas</M.Typography>
            <M.IconButton size="small" onClick={onClose} aria-label="Close canvas">
              <M.Icon>close</M.Icon>
            </M.IconButton>
          </div>
        )}
        <M.Tabs
          className={classes.tabs}
          value={view}
          onChange={(_e, v: View) => setView(v)}
          variant="fullWidth"
        >
          <M.Tab
            className={classes.tab}
            value="canvas"
            label={items.length ? `Canvas (${items.length})` : 'Canvas'}
          />
          <M.Tab className={classes.tab} value="session" label="Session" />
        </M.Tabs>
      </div>
      <div className={classes.body} ref={body}>
        {view === 'session' ? (
          <SessionView events={state.events} save={save} />
        ) : items.length ? (
          items.map((item) => (
            <ItemCard key={item.key} item={item} items={all} feedback={feedback} />
          ))
        ) : (
          <M.Typography variant="body2" color="textSecondary">
            Queries, charts and files Qurator works on show up here as it works.
          </M.Typography>
        )}
      </div>
    </aside>
  )
}

const useSheetStyles = M.makeStyles((t) => ({
  // Single column: the canvas is a bottom sheet, so it spans the width and its
  // own header carries the close.
  sheet: {
    borderTopLeftRadius: t.shape.borderRadius * 2,
    borderTopRightRadius: t.shape.borderRadius * 2,
    height: '80%',
  },
  // Portaled past the page's safe-area padding, so the sheet owes its own.
  pane: {
    flexGrow: 1,
    paddingBottom: 'env(safe-area-inset-bottom)',
    paddingLeft: 'env(safe-area-inset-left)',
    paddingRight: 'env(safe-area-inset-right)',
  },
  button: {
    color: t.palette.text.secondary,
    // The Focus Ring Rule, as the chat header's other buttons wear it.
    '&&:focus-visible': {
      outline: `2px solid ${t.palette.primary.main}`,
      outlineOffset: -2,
    },
  },
}))

interface SheetProps {
  state: Conversation.State
  save?: SessionSave.SessionSave
  feedback?: Feedback.Feedback
  /** Off where the canvas sits beside the chat instead. */
  enabled?: boolean
}

/**
 * The canvas in single column: a chat-header button that counts the items,
 * and the bottom sheet it opens.
 */
export function useSheet({ state, save, feedback, enabled = true }: SheetProps) {
  const classes = useSheetStyles()
  const items = Feedback.arrange(useItems(state), feedback)
  const [open, setOpen] = React.useState(false)
  // A sheet left open in single column must not reappear on the way back to it.
  React.useEffect(() => {
    if (!enabled) setOpen(false)
  }, [enabled])
  const show = React.useCallback(() => setOpen(true), [])
  const hide = React.useCallback(() => setOpen(false), [])
  if (!enabled) return { button: undefined, sheet: null }
  const button = (
    <M.Tooltip title="Canvas">
      <M.IconButton
        className={classes.button}
        onClick={show}
        size="small"
        aria-label={`Canvas, ${plural(items.length, 'item')}`}
      >
        {/* Midnight, not amber: the Indicator Rule keeps amber off fills. */}
        <M.Badge badgeContent={items.length} color="primary">
          <M.Icon className="material-icons-outlined">dashboard</M.Icon>
        </M.Badge>
      </M.IconButton>
    </M.Tooltip>
  )
  const sheet = (
    <M.SwipeableDrawer
      anchor="bottom"
      open={open}
      onOpen={show}
      onClose={hide}
      disableSwipeToOpen
      classes={{ paper: classes.sheet }}
    >
      <Canvas
        state={state}
        save={save}
        feedback={feedback}
        onClose={hide}
        className={classes.pane}
      />
    </M.SwipeableDrawer>
  )
  return { button, sheet }
}
