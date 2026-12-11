import cx from 'classnames'
import * as React from 'react'
import { useHistory, useLocation } from 'react-router-dom'
import * as M from '@material-ui/core'

import * as Assistant from 'components/Assistant'
import * as SessionSave from 'components/Assistant/Model/SessionSave'
import Canvas, {
  useCanvasFiles,
  useFeedback,
  useItems,
  useSheet,
} from 'components/Assistant/UI/Canvas'
import Chat from 'components/Assistant/UI/Chat'
import * as InlinePresence from 'components/Assistant/UI/InlinePresence'
import Resizer from 'components/Assistant/UI/Resizer'
import Layout, { useCompactShell } from 'components/Layout'
import * as NamedRoutes from 'utils/NamedRoutes'

// The chat keeps at least this much beside the canvas; the canvas at least MIN_WIDTH.
const CHAT_MIN = 360
const MIN_WIDTH = 320
const CANVAS_ID = 'qurator-canvas'
const WIDTH_KEY = 'QURATOR_CANVAS_WIDTH'

// The CSS clamp re-applies the bounds as the workspace changes after a resize.
const widthCss = (px: number | null) =>
  `clamp(${MIN_WIDTH}px, ${px == null ? '50%' : `${px}px`}, calc(100% - ${CHAT_MIN}px))`

// Private windows and blocked site data make `localStorage` throw on access.
function loadWidth(): number | null {
  try {
    const px = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(px) && px > 0 ? px : null
  } catch {
    return null
  }
}

function saveWidth(px: number) {
  try {
    localStorage.setItem(WIDTH_KEY, String(px))
  } catch {
    // Unpersisted, the width still holds for this page load.
  }
}

const useStyles = M.makeStyles((t) => ({
  root: {
    display: 'flex',
    // Outgrows Layout's trailing flex spacer, so the chat owns the column's height.
    flex: '999 1 0',
    minHeight: 0,
  },
  chat: {
    display: 'flex',
    flexGrow: 1,
    minHeight: 0,
    minWidth: 0,
  },
  // The canvas's divider; in single column nothing sits beside the chat.
  chatBeside: {
    borderRight: `1px solid ${t.palette.divider}`,
  },
  canvas: {
    display: 'flex',
    flexShrink: 0,
    minHeight: 0,
    position: 'relative',
    '& > aside': { flexGrow: 1 },
  },
}))

function Workspace({
  api,
}: {
  api: NonNullable<ReturnType<typeof Assistant.Model.useAssistantAPI>>
}) {
  const classes = useStyles()
  const history = useHistory()
  const { urls } = NamedRoutes.use()
  // `history.length` counts the whole tab, other sites included; only a link
  // from the catalog's own rail says where to return.
  const from = (useLocation().state as { from?: string } | undefined)?.from
  const toCatalog = React.useCallback(
    () => history.push(from ?? urls.home()),
    [history, from, urls],
  )
  const items = useItems(api.state)
  const feedback = useFeedback(api.state, api.dispatch, items)
  const save = SessionSave.useSessionSave(api, useCanvasFiles(items, feedback))
  // Single column has no room for the canvas beside the chat.
  const single = useCompactShell()
  const sheet = useSheet({ state: api.state, save, feedback, enabled: single })
  const root = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(loadWidth)
  const room = () => root.current?.getBoundingClientRect().width ?? window.innerWidth
  const clamp = React.useCallback(
    (px: number) => Math.round(Math.max(MIN_WIDTH, Math.min(px, room() - CHAT_MIN))),
    [],
  )
  const resize = React.useCallback(
    (px: number, persist = true) => {
      const clamped = clamp(px)
      setWidth(clamped)
      if (persist) saveWidth(clamped)
    },
    [clamp],
  )
  const fallback = React.useCallback(() => room() / 2, [])
  return (
    <div className={classes.root} ref={root}>
      {/* Registered presence drops the docked panel: one conversation, one place. */}
      <InlinePresence.Provide value>
        <div className={cx(classes.chat, !single && classes.chatBeside)}>
          <Chat
            {...api}
            dispatch={feedback.dispatch}
            composer="compact"
            save={save}
            onClose={toCatalog}
            headerActions={sheet.button}
          />
        </div>
      </InlinePresence.Provide>
      {single ? (
        sheet.sheet
      ) : (
        <div className={classes.canvas} style={{ width: widthCss(width) }}>
          <Resizer
            width={width}
            onResize={resize}
            controls={CANVAS_ID}
            label="Resize canvas"
            min={MIN_WIDTH}
            clamp={clamp}
            fallback={fallback}
          />
          <Canvas
            id={CANVAS_ID}
            state={api.state}
            save={save}
            feedback={feedback}
            onCatalog={toCatalog}
          />
        </div>
      )}
    </div>
  )
}

export default function QuratorMode() {
  const api = Assistant.Model.useAssistantAPI()
  if (!api) {
    return (
      <Layout>
        <M.Typography>Qurator isn&apos;t enabled on this stack.</M.Typography>
      </Layout>
    )
  }
  return <Layout flush pre={<Workspace api={api} />} />
}
