import * as React from 'react'
import * as M from '@material-ui/core'

import { DRAGGING } from './PanelReflow'

const STEP = 32

// Private windows and blocked site data make `localStorage` throw on access.
function load(key: string): number | null {
  try {
    const px = Number(localStorage.getItem(key))
    return Number.isFinite(px) && px > 0 ? px : null
  } catch {
    return null
  }
}

function save(key: string, px: number) {
  try {
    localStorage.setItem(key, String(px))
  } catch {
    // Unpersisted, the width still holds for this page load.
  }
}

/** The region's width, kept across page loads under `key`; `clamp` is the caller's bounds. */
export function usePersistedWidth(key: string, clamp: (px: number) => number) {
  const [width, setWidth] = React.useState<number | null>(() => load(key))
  const resize = React.useCallback(
    (px: number, persist = true) => {
      const clamped = clamp(px)
      setWidth(clamped)
      if (persist) save(key, clamped)
    },
    [key, clamp],
  )
  return [width, resize] as const
}

const useStyles = M.makeStyles((t) => ({
  root: {
    bottom: 0,
    cursor: 'col-resize',
    left: 0,
    position: 'absolute',
    top: 0,
    touchAction: 'none',
    width: t.spacing(1),
    zIndex: 2,
    // A grip at rest: the edge must not be an affordance only on hover.
    '&::after': {
      background: t.palette.text.disabled,
      borderRadius: 1,
      content: '""',
      height: t.spacing(4),
      left: 3,
      marginTop: t.spacing(-2),
      position: 'absolute',
      top: '50%',
      width: 2,
    },
    '&:hover::after, &:focus-visible::after': {
      background: t.palette.primary.main,
    },
    '&:focus-visible': {
      outline: `2px solid ${t.palette.primary.main}`,
      outlineOffset: -2,
    },
  },
}))

interface ResizerProps {
  width: number | null
  onResize: (px: number, persist?: boolean) => void
  /** The id of the region it resizes. */
  controls: string
  label: string
  min: number
  /** Bounds a width to what the viewport allows now. */
  clamp: (px: number) => number
  /** The region's width in pixels before any resize. */
  fallback: () => number
}

/**
 * The left edge of a region anchored right (the docked panel, Qurator mode's
 * canvas): dragging it, or the arrow keys, set the region's width.
 */
export default function Resizer({
  width,
  onResize,
  controls,
  label,
  min,
  clamp,
  fallback,
}: ResizerProps) {
  const classes = useStyles()
  // The pointer that started the drag: a second touch must not move or end it.
  const dragging = React.useRef<number | null>(null)
  const dragged = React.useRef<number | null>(null)
  const drag = (pointer: number | null) => {
    if (pointer == null && dragging.current != null && dragged.current != null)
      onResize(dragged.current)
    dragging.current = pointer
    dragged.current = null
    document.body.toggleAttribute(DRAGGING, pointer != null)
  }
  // Escape collapses the panel mid-drag and unmounts this; keep what was dragged.
  React.useEffect(() => () => drag(null), []) // eslint-disable-line react-hooks/exhaustive-deps
  // `now` and the max read the viewport, which the CSS clamp follows unprompted.
  const [, rerender] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    window.addEventListener('resize', rerender)
    return () => window.removeEventListener('resize', rerender)
  }, [])
  const now = clamp(width ?? fallback())
  // The region is anchored right, so its width is its right edge minus the pointer.
  const edge = (el: HTMLElement) => el.parentElement!.getBoundingClientRect().right
  return (
    <div
      className={classes.root}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-controls={controls}
      aria-valuemin={min}
      aria-valuemax={clamp(Infinity)}
      aria-valuenow={now}
      tabIndex={0}
      onPointerDown={(e) => {
        if (e.button !== 0 || dragging.current != null) return
        e.preventDefault()
        // Without capture a release outside the handle never arrives, so a
        // drag that cannot capture does not start.
        try {
          e.currentTarget.setPointerCapture?.(e.pointerId)
        } catch {
          return
        }
        drag(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (dragging.current !== e.pointerId) return
        dragged.current = edge(e.currentTarget) - e.clientX
        onResize(dragged.current, false)
      }}
      // A cancelled pointer never sends `pointerup`; without this the drag
      // would outlive the press and resize on plain hover.
      onLostPointerCapture={(e) => dragging.current === e.pointerId && drag(null)}
      onPointerUp={(e) => dragging.current === e.pointerId && drag(null)}
      onKeyDown={(e) => {
        const next = {
          ArrowLeft: now + STEP,
          ArrowRight: now - STEP,
          Home: min,
          End: Infinity,
        }[e.key]
        if (next == null) return
        e.preventDefault()
        onResize(next)
      }}
    />
  )
}
