import cx from 'classnames'
import * as React from 'react'
import * as M from '@material-ui/core'

import * as HubSpot from 'components/HubSpot'
import * as style from 'constants/style'

import * as Model from '../Model'
import Chat from './Chat'
import Help from './Help'
import * as InlinePresence from './InlinePresence'
import {
  MOTION,
  PANEL_WIDTH,
  RAIL_WIDTH,
  STILL,
  Context as ReflowContext,
} from './PanelReflow'
import Resizer from './Resizer'

// The rail button names the region it expands, so both need one id. The paper
// carries it, not the chat: the chat unmounts in the very state where the
// button names it, and `aria-controls` must resolve to something on screen.
const PANEL_ID = 'qurator-panel'

const MIN_WIDTH = 320
const MAX_VW = 70
// The expanded left rail (256px) plus the content column the default panel
// leaves at the docking breakpoint: a wider panel squeezes the page to nothing.
const RESERVE = 480
const WIDTH_KEY = 'QURATOR_PANEL_WIDTH'

const clampWidth = (px: number, viewport: number) =>
  Math.round(
    Math.max(MIN_WIDTH, Math.min(px, (viewport * MAX_VW) / 100, viewport - RESERVE)),
  )

const clampViewport = (px: number) => clampWidth(px, window.innerWidth)

// The CSS clamp re-applies the bounds as the viewport changes after a resize.
const widthCss = (px: number | null) =>
  px == null
    ? PANEL_WIDTH
    : `clamp(${MIN_WIDTH}px, ${px}px, min(${MAX_VW}vw, 100vw - ${RESERVE}px))`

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

// `PANEL_WIDTH` in pixels, for the separator's value before any resize.
function defaultWidth() {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
  return Math.round(Math.min(40 * rem, window.innerWidth / 2))
}

function usePanelWidth() {
  const [width, setWidth] = React.useState(loadWidth)
  const resize = React.useCallback((px: number, persist = true) => {
    const clamped = clampWidth(px, window.innerWidth)
    setWidth(clamped)
    if (persist) saveWidth(clamped)
  }, [])
  return [width, resize] as const
}

// The left rail drops to an overlay at the same threshold: under 960px a
// 40rem panel would leave no content column to reflow.
// `noSsr`, as the shell's: both must agree from the first render.
const useCompact = () => {
  const t = M.useTheme()
  return M.useMediaQuery(t.breakpoints.down('sm'), { noSsr: true })
}

// The overlay's Slide gets its transition inline from JS, which no media query
// reaches; the docked paper's width is CSS and honours `MOTION` on its own.
const useInstant = () => M.useMediaQuery('(prefers-reduced-motion: reduce)')

// MUI hands `onClose` to a Modal, which only the `temporary` variant renders:
// the docked panel would otherwise lose the Escape the overlay gave for free.
// Not a focus trap -- the point of a panel that reflows is that the content
// beside it stays usable.
function useEscapeToCollapse(active: boolean, hide: () => void) {
  React.useEffect(() => {
    if (!active) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [active, hide])
}

// Collapsing unmounts the chat, and the browser drops focus to `<body>` when the
// focused node goes with it -- so the rail button has to claim it back. Armed
// only by a docked chat that was open: widening past the breakpoint also ends
// `compact`, and focusing there would pull the caret out of whatever has it.
function useFocusRail(docked: boolean, open: boolean, ref: React.RefObject<HTMLElement>) {
  const showedChat = React.useRef(false)
  React.useEffect(() => {
    const showing = docked && open
    if (!showing && showedChat.current) ref.current?.focus()
    showedChat.current = showing
  }, [docked, open, ref])
}

const usePanelStyles = M.makeStyles((t) => ({
  paper: {
    background: t.palette.background.default,
    width: PANEL_WIDTH,
    // Width, never transform: the rail has to stay flush against the viewport
    // edge while it narrows, exactly as the left rail does.
    [MOTION]: {
      transition: t.transitions.create('width', {
        duration: t.transitions.duration.enteringScreen,
        easing: t.transitions.easing.easeOut,
      }),
    },
    [STILL]: { transition: 'none' },
  },
  paperRail: {
    width: RAIL_WIDTH,
  },
  // The overlay is the whole panel on a phone; the docked paper stops at the
  // gutter. `&&` (0,2,0) is what beats `paper`'s own width -- at equal
  // specificity the winner would be JSS injection order, so reordering these
  // keys would put a phone back on the docked `min(40rem, 50vw)`.
  paperCompact: {
    '&&': {
      paddingBottom: 'env(safe-area-inset-bottom)',
      paddingRight: 'env(safe-area-inset-right)',
      width: 'min(40rem, 100vw)',
    },
  },
  rail: {
    alignItems: 'center',
    display: 'flex',
    flexDirection: 'column',
    paddingTop: t.spacing(1),
  },
}))

type HelpChat = NonNullable<ReturnType<typeof HubSpot.useChat>>

interface PanelProps {
  api: ReturnType<typeof Model.useAssistantAPI> | null
  help: HelpChat | null
  // Which face the panel shows; `null` is the collapsed rail.
  mode: 'qurator' | 'help' | null
  compact: boolean
  width: number | null
  onResize: (px: number, persist?: boolean) => void
}

// A drag re-renders the panel on every move; the conversation needn't follow.
const MemoChat = React.memo(Chat)

const noop = () => {}

function Panel({ api, help, mode, compact, width, onResize }: PanelProps) {
  const classes = usePanelStyles()
  const instant = useInstant()
  const quratorRef = React.useRef<HTMLButtonElement>(null)
  const helpRef = React.useRef<HTMLButtonElement>(null)
  // Collapsing hands focus back to the rail button of the face that was open.
  const lastMode = React.useRef(mode)
  if (mode) lastMode.current = mode
  // The compact overlay stays expanded while it slides shut: keep the face that
  // was open, or closing Help would flash Qurator (and focus its input).
  const face = mode ?? (compact ? lastMode.current : null)
  const open = mode != null
  const hide = (mode === 'help' ? help?.hide : api?.hide) ?? noop
  useEscapeToCollapse(open && !compact, hide)
  // Above the breakpoint Qurator is furniture like the left rail: `permanent`
  // renders no Slide and ignores `open`, so the panel narrows to a rail
  // instead of leaving. Below it, a rail plus a 40rem panel both lose, so the
  // old overlay stands.
  const expanded = compact || open
  useFocusRail(!compact, open, lastMode.current === 'help' ? helpRef : quratorRef)
  return (
    <M.MuiThemeProvider theme={style.appTheme}>
      <M.Drawer
        anchor="right"
        variant={compact ? 'temporary' : 'permanent'}
        open={open}
        onClose={hide}
        PaperProps={{
          id: PANEL_ID,
          style: open && !compact ? { width: widthCss(width) } : undefined,
        }}
        classes={{
          paper: cx(
            classes.paper,
            !expanded && classes.paperRail,
            compact && classes.paperCompact,
          ),
        }}
        // `timeout` overrides the Drawer's own Slide duration -- it spreads
        // SlideProps last.
        SlideProps={{ timeout: instant ? 0 : undefined }}
      >
        {open && !compact && (
          <Resizer
            width={width}
            onResize={onResize}
            controls={PANEL_ID}
            label="Resize Qurator"
            min={MIN_WIDTH}
            clamp={clampViewport}
            fallback={defaultWidth}
          />
        )}
        {expanded && face === 'help' && help ? (
          <Help onClose={help.hide} />
        ) : expanded && api ? (
          <MemoChat
            state={api.state}
            dispatch={api.dispatch}
            devTools={api.devTools}
            connectors={api.connectors}
            instructions={api.instructions}
            model={api.model}
            skills={api.skills}
            busy={api.busy}
            onClose={api.hide}
          />
        ) : (
          <div className={classes.rail}>
            {/* One string for both, as the rail's own rows do: the tooltip is
                the sighted user's copy of the accessible name. */}
            {api && (
              <M.Tooltip title="Ask Qurator" placement="left">
                <M.IconButton
                  ref={quratorRef}
                  onClick={api.show}
                  aria-label="Ask Qurator"
                  aria-expanded={false}
                  aria-controls={PANEL_ID}
                >
                  <M.Icon>auto_awesome</M.Icon>
                </M.IconButton>
              </M.Tooltip>
            )}
            {help && (
              <M.Tooltip title="Help" placement="left">
                <M.IconButton
                  ref={helpRef}
                  onClick={help.show}
                  aria-label="Help"
                  aria-expanded={false}
                  aria-controls={PANEL_ID}
                >
                  <M.Icon>support_agent</M.Icon>
                </M.IconButton>
              </M.Tooltip>
            )}
          </div>
        )}
      </M.Drawer>
    </M.MuiThemeProvider>
  )
}

// `children` is passed straight through: React bails out on an identical
// element reference, so chat state churn here doesn't re-render the app.
function Host({ children }: React.PropsWithChildren<{}>) {
  const api = Model.useAssistantAPI()
  const inlined = InlinePresence.useInlined()
  const compact = useCompact()
  // Help (HubSpot chat) is the panel's second face: one dock, one width, one
  // face at a time -- opening either closes the other.
  const help = HubSpot.useChat()
  const helpOpen = !!help?.open
  const visible = !!api?.visible
  // An inlined chat replaces docked Qurator -- a docked rail would take a gutter
  // for a second copy of the same conversation. Help still docks beside it.
  const qurator = !!api && !inlined
  // Layout effects, so the face being closed never paints for a frame. Only the
  // docked Qurator competes for the panel: an inline chat leaves Help alone.
  React.useLayoutEffect(() => {
    if (helpOpen && visible && qurator) api?.hide()
  }, [helpOpen]) // eslint-disable-line react-hooks/exhaustive-deps
  React.useLayoutEffect(() => {
    if (visible && qurator) help?.hide()
  }, [visible, qurator]) // eslint-disable-line react-hooks/exhaustive-deps
  // A full-page chat takes over the conversation, so the dock stays closed when
  // the user leaves it by any route (close, Back, a link).
  React.useLayoutEffect(() => {
    if (inlined && visible) api?.hide()
  }, [inlined, visible]) // eslint-disable-line react-hooks/exhaustive-deps
  const present = qurator || !!help
  const mode = helpOpen ? 'help' : qurator && visible ? 'qurator' : null
  const [width, resize] = usePanelWidth()
  return (
    <ReflowContext.Provider
      value={present && !compact ? (mode ? widthCss(width) : RAIL_WIDTH) : null}
    >
      {children}
      {present && (
        <Panel
          api={qurator ? api : null}
          help={help}
          mode={mode}
          compact={compact}
          width={width}
          onResize={resize}
        />
      )}
    </ReflowContext.Provider>
  )
}

/**
 * Opens the docked chat. Absent where a page renders the chat inline, since the
 * dock refuses to open over it; kept while the dock is open, so a modal dock
 * returns focus here on close.
 */
export function Trigger({ className }: { className?: string }) {
  const api = Model.useAssistantAPI()
  const inlined = InlinePresence.useInlined()
  if (!api || inlined) return null
  return (
    <M.Tooltip arrow title="Ask Qurator">
      <M.IconButton
        className={className}
        color="inherit"
        onClick={api.show}
        aria-label="Ask Qurator"
      >
        <M.Icon className="material-icons-outlined">assistant</M.Icon>
      </M.IconButton>
    </M.Tooltip>
  )
}

export function WithAssistantUI({ children }: React.PropsWithChildren<{}>) {
  return (
    <InlinePresence.Provider>
      <Host>{children}</Host>
    </InlinePresence.Provider>
  )
}
