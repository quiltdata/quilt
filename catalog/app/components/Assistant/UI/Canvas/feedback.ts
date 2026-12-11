import * as Eff from 'effect'
import * as React from 'react'

import * as Content from '../../Model/Content'
import * as Context from '../../Model/Context'
import * as Conversation from '../../Model/Conversation'
import type * as Assistant from '../../Model/Assistant'
import * as Tool from '../../Model/Tool'

import * as Chart from './chart'
import {
  CANVAS_SHOW,
  type AthenaItem,
  type ChartItem,
  type Item,
  type PreviewItem,
} from './items'

// An excerpt, not the result: the model already has the rows it fetched, and
// an item it hasn't seen must not flood the prompt.
const MAX_ROWS = 20
const MAX_CHARS = 4096

const escape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// An XML attribute value: nothing in it can end the attribute or the tag.
const attr = (s: string) =>
  `"${s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}"`

const unattr = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

export function itemTitle(item: Item) {
  switch (item._tag) {
    case 'Chart':
      return item.title
    case 'Preview':
      return item.ref.kind === 'package'
        ? item.ref.name
        : item.ref.key.split('/').pop() || item.ref.key
    case 'Athena':
      return `Athena query ${item.key.slice(-6)}`
  }
}

const kindOf = (item: Item) =>
  item._tag === 'Preview'
    ? item.ref.kind
    : item._tag === 'Chart'
      ? 'chart'
      : 'athena-query'

const previewUri = ({ ref }: PreviewItem) =>
  ref.kind === 'package'
    ? `quilt+s3://${ref.bucket}#package=${ref.name}`
    : `s3://${ref.bucket}/${ref.key}`

function rowsExcerpt(
  columns: readonly string[],
  rows: readonly (readonly unknown[])[],
  truncated?: boolean,
) {
  const lines = [columns.join(' | ')]
  for (const row of rows.slice(0, MAX_ROWS)) {
    const line = row.map((c) => (c == null ? 'NULL' : String(c))).join(' | ')
    if (lines.join('\n').length + line.length > MAX_CHARS) break
    lines.push(line)
  }
  const shown = lines.length - 1
  const more = rows.length - shown
  return [
    `<rows shown=${attr(String(shown))} of=${attr(String(rows.length))}${
      truncated || more > 0 ? ' truncated' : ''
    }>`,
    escape(lines.join('\n')),
    '</rows>',
  ].join('\n')
}

function chartBody(item: ChartItem) {
  const data = item.data
  const rows = Array.isArray(data) ? data : null
  const columns = rows?.length ? Object.keys(rows[0]) : []
  const spec =
    typeof item.spec === 'string' ? item.spec : JSON.stringify(item.spec ?? null)
  return [
    `<spec kind=${attr(item.kind)}>\n${escape(spec.slice(0, MAX_CHARS))}\n</spec>`,
    data && !Array.isArray(data) && `<data from=${attr(data.from)} />`,
    rows &&
      rowsExcerpt(
        columns,
        rows.map((r) => columns.map((c) => r[c])),
      ),
  ]
    .filter(Boolean)
    .join('\n')
}

function itemBody(item: Item) {
  if (item._tag === 'Chart') return chartBody(item)
  if (item._tag === 'Preview') return `<ref uri=${attr(previewUri(item))} />`
  const where = (
    [
      ['execution_id', item.executionId],
      ['workgroup', item.workgroup],
      ['catalog', item.catalog],
      ['database', item.database],
    ] as const
  )
    .filter(([, v]) => v)
    .map(([k, v]) => ` ${k}=${attr(v!)}`)
    .join('')
  return [
    item.sql && `<sql>\n${escape(item.sql)}\n</sql>`,
    where && `<where${where} />`,
    `<status>${item.status}</status>`,
    item.rows &&
      item.columns &&
      rowsExcerpt(
        item.columns.map((c) => c.name),
        item.rows,
        item.truncated,
      ),
    item.text && `<text>\n${escape(item.text.slice(0, MAX_CHARS))}\n</text>`,
  ]
    .filter(Boolean)
    .join('\n')
}

const open = (item: Item) =>
  `<canvas-item id=${attr(item.key)} kind=${attr(kindOf(item))} title=${attr(itemTitle(item))}>`

/** An item the user sends to Qurator, as it is on the canvas now. */
export const itemMessage = (item: Item) =>
  [open(item), itemBody(item), '</canvas-item>'].join('\n')

export type NoteAction = 'rerun' | 'dismiss' | 'pin' | 'unpin'

const NOTE_TEXT: Record<NoteAction, string> = {
  rerun:
    'The user edited this query on the canvas and ran it; this is its new SQL and result.',
  dismiss: 'The user dismissed this item from the canvas.',
  pin: 'The user pinned this item to the top of the canvas.',
  unpin: 'The user unpinned this item.',
}

/** Something the user did on the canvas that Qurator should know, but didn't ask about. */
export function note(action: NoteAction, item: Item) {
  return [
    `<canvas-note action=${attr(action)} item=${attr(item.key)} title=${attr(itemTitle(item))}>`,
    NOTE_TEXT[action],
    action === 'rerun' ? itemBody(item) : null,
    '</canvas-note>',
  ]
    .filter(Boolean)
    .join('\n')
}

const LEADING = /^\s*<canvas-(note|item)\b([^>]*)>[\s\S]*?<\/canvas-\1>\s*/

/**
 * A user message as the transcript shows it: the canvas items it sends, by
 * title, and the user's own words. Canvas notes are Qurator's, not the
 * transcript's, so they are dropped.
 */
export function splitUserMessage(text: string) {
  const items: string[] = []
  let rest = text
  for (let m = LEADING.exec(rest); m; m = LEADING.exec(rest)) {
    if (m[1] === 'item') {
      const title = /title="([^"]*)"/.exec(m[2])?.[1]
      items.push(title ? unattr(title) : 'Canvas item')
    }
    rest = rest.slice(m[0].length)
  }
  return { items, text: rest }
}

// Whitespace and comments, as the MCP server delimits them: a line comment
// ends at a newline, a block comment at its first `*/`.
const SKIP = String.raw`(?:\s|--[^\r\n]*(?=[\r\n]|$)|/\*(?:(?!\*/)[\s\S])*\*/)*`
const READ_ONLY = new RegExp(
  `^${SKIP}(?:\\(${SKIP})*(?:SELECT|WITH|VALUES|TABLE|SHOW|DESCRIBE|DESC|EXPLAIN(?!${SKIP}ANALYZE\\b))\\b`,
  'i',
)

/**
 * The read-only check `athena_query` applies, so a query the user edits on
 * the canvas runs nothing Qurator's own tool would refuse.
 */
export const isReadOnly = (sql: string) => READ_ONLY.test(sql)

export const CANVAS_GUIDE = [
  '<qurator-canvas>',
  'The user sees a canvas beside this chat, showing each Athena query you run and its results as they run, and a preview of each file or package you read.',
  "Use canvas_show to put a chart, diagram, table or short fact on the canvas when one makes a result clearer than prose; bind a query's rows with data: { from: <its tool use id> } rather than copying them. Pass replaces to revise an item instead of adding another.",
  'A user message may start with <canvas-item> elements: items the user sent you from the canvas, with an excerpt of their current state, followed by their comment about them.',
  'It may also start with <canvas-note> elements: things the user did on the canvas since their last message (edited and re-ran a query, dismissed or pinned an item). Take them into account; do not repeat them back.',
  'A <canvas-selection> element names the item the user has selected; "this" or "it" in their message may mean that item.',
  '</qurator-canvas>',
].join('\n')

type Dispatch = Assistant.API['dispatch']

export interface Feedback {
  /** Whether the conversation takes a message now. */
  idle: boolean
  /** The chat's dispatch, with the queued notes riding on the next message. */
  dispatch: Dispatch
  /** Sends an item to Qurator with the user's comment, as a message of its own. */
  send: (item: Item, comment: string) => void
  note: (action: NoteAction, item: Item) => void
  selected: string | null
  select: (key: string | null) => void
  pinned: ReadonlySet<string>
  dismissed: ReadonlySet<string>
  togglePin: (item: Item) => void
  dismiss: (item: Item) => void
  /** What the user changed on an item (an edited re-run), over what the tools made. */
  revisions: Readonly<Record<string, Partial<AthenaItem>>>
  revise: (item: Item, revision: Partial<AthenaItem>) => void
}

const toggle = (set: ReadonlySet<string>, key: string) => {
  const next = new Set(set)
  if (!next.delete(key)) next.add(key)
  return next
}

/**
 * The canvas's side of the conversation: what the user does on it reaches
 * Qurator, a send as a message and anything else as a note on the next one.
 * Lives with the page, not the canvas, so a closed sheet keeps its notes.
 */
export function useFeedback(
  state: Conversation.State,
  dispatch: Dispatch,
  items: Item[],
): Feedback {
  const idle = state._tag === 'Idle'
  const queue = React.useRef<string[]>([])
  const [selected, select] = React.useState<string | null>(null)
  const [pinned, setPinned] = React.useState<ReadonlySet<string>>(() => new Set())
  const [dismissed, setDismissed] = React.useState<ReadonlySet<string>>(() => new Set())
  const [revisions, setRevisions] = React.useState<Record<string, Partial<AthenaItem>>>(
    {},
  )

  // Only an idle conversation takes a message; one it would drop must not take the notes with it.
  const wrapped: Dispatch = React.useCallback(
    (action) => {
      if (action._tag !== 'Ask' || !idle || !queue.current.length) return dispatch(action)
      const notes = queue.current.splice(0)
      return dispatch(
        Conversation.Action.Ask({ content: [...notes, action.content].join('\n\n') }),
      )
    },
    [dispatch, idle],
  )

  // Another conversation, or a cleared one, starts a clean canvas: nothing left
  // to note or arrange. A conversation is known by its first event.
  const conversation = state.events[0]?.id ?? ''
  React.useEffect(() => {
    queue.current = []
    select(null)
    setPinned(new Set())
    setDismissed(new Set())
    setRevisions({})
  }, [conversation])

  const addNote = React.useCallback((action: NoteAction, item: Item) => {
    queue.current.push(note(action, item))
  }, [])

  const send = React.useCallback(
    (item: Item, comment: string) => {
      wrapped(
        Conversation.Action.Ask({ content: `${itemMessage(item)}\n\n${comment.trim()}` }),
      )
    },
    [wrapped],
  )

  // Read at the click, not the render: a double click must note pin, then unpin.
  const pinnedNow = React.useRef(pinned)
  pinnedNow.current = pinned
  const togglePin = React.useCallback(
    (item: Item) => {
      const next = toggle(pinnedNow.current, item.key)
      addNote(next.has(item.key) ? 'pin' : 'unpin', item)
      pinnedNow.current = next
      setPinned(next)
    },
    [addNote],
  )

  const dismiss = React.useCallback(
    (item: Item) => {
      addNote('dismiss', item)
      setDismissed((prev) => new Set(prev).add(item.key))
      select((s) => (s === item.key ? null : s))
    },
    [addNote],
  )

  const revise = React.useCallback(
    (item: Item, revision: Partial<AthenaItem>) => {
      setRevisions((prev) => ({
        ...prev,
        [item.key]: { ...prev[item.key], ...revision },
      }))
      if (item._tag === 'Athena') addNote('rerun', { ...item, ...revision })
    },
    [addNote],
  )

  // What `canvas_show` binds data against: every item, as the user edited it.
  const shown = React.useRef(items)
  shown.current = revised(items, revisions)
  const canvasShow = Tool.useMakeTool(
    Chart.CanvasShowSchema,
    (input) =>
      Eff.Effect.promise(() => Chart.validate(input, shown.current)).pipe(
        Eff.Effect.map((error) =>
          Eff.Option.some(
            error
              ? Tool.fail(Content.ToolResultContentBlock.Text({ text: error }))
              : Tool.succeed(
                  Content.ToolResultContentBlock.Text({
                    text: `Shown on the canvas as "${input.title}".`,
                  }),
                ),
          ),
        ),
      ),
    [],
    'read',
  )

  // Selection is context, not content: Qurator learns which item "this" is, and
  // reads its rows only when the user sends it.
  const current = selected ? items.find((i) => i.key === selected) : undefined
  Context.usePushContext({
    tools: { [CANVAS_SHOW]: canvasShow },
    messages: [
      CANVAS_GUIDE,
      ...(current
        ? [
            `<canvas-selection id=${attr(current.key)} title=${attr(itemTitle(current))} />`,
          ]
        : []),
    ],
  })

  const selectedNow = current ? selected : null
  return React.useMemo(
    () => ({
      idle,
      dispatch: wrapped,
      send,
      note: addNote,
      selected: selectedNow,
      select,
      pinned,
      dismissed,
      togglePin,
      dismiss,
      revisions,
      revise,
    }),
    [
      idle,
      wrapped,
      send,
      addNote,
      selectedNow,
      pinned,
      dismissed,
      togglePin,
      dismiss,
      revisions,
      revise,
    ],
  )
}

/** The items as the user has arranged them: dismissed ones gone, pinned ones first, edits applied. */
/**
 * Every item with the user's edits applied, dismissed ones included: what a
 * chart's rows are bound against, so dismissing a query keeps its charts.
 */
export function revised(
  items: Item[],
  revisions: Feedback['revisions'] | undefined,
): Item[] {
  if (!revisions) return items
  return items.map((i) => {
    const revision = revisions[i.key]
    return revision && i._tag === 'Athena' ? { ...i, ...revision } : i
  })
}

export function arrange(
  items: Item[],
  feedback: Pick<Feedback, 'pinned' | 'dismissed' | 'revisions'> | undefined,
): Item[] {
  if (!feedback) return items
  const shown = revised(items, feedback.revisions).filter(
    (i) => !feedback.dismissed.has(i.key),
  )
  return [
    ...shown.filter((i) => feedback.pinned.has(i.key)),
    ...shown.filter((i) => !feedback.pinned.has(i.key)),
  ]
}
