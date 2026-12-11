import * as React from 'react'
import { MemoryRouter } from 'react-router-dom'
import * as M from '@material-ui/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as style from 'constants/style'

vi.mock('constants/config', () => ({ default: {}, registryUrl: '' }))

// jsdom has no matchMedia, so the shell's breakpoint is driven directly.
const { media, refs, conversation, sent } = vi.hoisted(() => ({
  media: { single: false },
  refs: { list: [] as { kind: 'bucket'; bucket: string }[] },
  conversation: { events: [] as unknown[] },
  sent: { calls: [] as { _tag: string; content?: string }[] },
}))

// The page's own claim is where the session pane goes; the chat and the shell
// have their own specs, so they stand in and only surface the header slot.
vi.mock('components/Layout', () => ({
  useCompactShell: () => media.single,
  default: ({ pre, children }: { pre?: React.ReactNode; children?: React.ReactNode }) => (
    <>
      {pre}
      {children}
    </>
  ),
}))

const chat = vi.hoisted(() => ({ dispatch: null as null | ((a: unknown) => unknown) }))
vi.mock('components/Assistant/UI/Chat', () => ({
  default: ({
    headerActions,
    dispatch,
  }: {
    headerActions?: React.ReactNode
    dispatch: (a: unknown) => unknown
  }) => {
    chat.dispatch = dispatch
    return <div data-testid="chat">{headerActions}</div>
  },
}))

vi.mock('components/Assistant/UI/InlinePresence', () => ({
  Provide: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}))

// The page pushes the canvas's context to Qurator; the aggregator is the provider's.
const pushed = vi.hoisted(() => ({ messages: [] as string[] }))
vi.mock('components/Assistant/Model/Context', () => ({
  usePushContext: ({ messages }: { messages?: string[] }) => {
    pushed.messages = messages ?? []
  },
}))

vi.mock('components/Assistant/Model/SessionSave', () => ({
  useSessionSave: () => ({ status: { _tag: 'idle' } }),
}))

vi.mock('components/Assistant/Model/SessionPackage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('components/Assistant/Model/SessionPackage')>()),
  references: () => refs.list,
}))

vi.mock('components/Assistant', () => ({
  Model: {
    useAssistantAPI: () => ({
      state: { _tag: 'Idle', events: conversation.events },
      dispatch: (a: { _tag: string; content?: string }) => sent.calls.push(a),
    }),
  },
}))

// The catalog's Athena client and the console's hooks run the edited query.
const athena = vi.hoisted(() => ({ started: [] as unknown[] }))
vi.mock('utils/AWS', () => ({
  Athena: {
    use: () => ({
      startQueryExecution: (params: unknown) => {
        athena.started.push(params)
        return { promise: () => Promise.resolve({ QueryExecutionId: 'x2' }) }
      },
    }),
  },
}))
vi.mock('containers/Queries/Athena/model/requests', () => ({
  useWaitForQueryExecution: (id?: string) => (id ? { id } : null),
  useResults: (execution: unknown) => ({
    data: execution
      ? { columns: [{ name: 'b', type: 'varchar' }], rows: [['x'], ['y']] }
      : undefined,
    loadMore: () => {},
  }),
}))

vi.mock('containers/Queries/Athena/CreatePackage', () => ({
  default: () => <button type="button">Create package</button>,
}))

vi.mock('components/Preview', () => ({
  CONTEXT: { LISTING: 'listing' },
  Load: ({ handle }: { handle: { bucket: string; key: string } }) => (
    <div data-testid="preview">{`${handle.bucket}/${handle.key}`}</div>
  ),
  Display: () => null,
}))

vi.mock('components/Assistant/UI/Canvas/VegaChart', () => ({
  default: ({ spec }: { spec: { data?: { values: unknown[] } } }) => (
    <div data-testid="vega">{spec.data?.values.length}</div>
  ),
}))

// The console's grid is the console spec's; here it only shows it got the rows.
vi.mock('containers/Queries/Athena/Results', () => ({
  default: ({ rows }: { rows: unknown[] }) => (
    <div data-testid="results">{rows.length}</div>
  ),
}))

vi.mock('utils/NamedRoutes', () => ({
  use: () => ({
    urls: {
      home: () => '/',
      bucketOverview: (b: string) => `/b/${b}`,
      bucketFile: (b: string, k: string) => `/b/${b}/tree/${k}`,
      bucketPackageDetail: (b: string, n: string) => `/b/${b}/packages/${n}`,
      bucketPackageTree: (b: string, n: string) => `/b/${b}/packages/${n}/tree`,
      queriesAthena: () => '/queries/athena',
      queriesAthenaExecution: (wg: string, id: string) => `/queries/athena/${wg}/${id}`,
    },
  }),
}))

import QuratorMode from './index'

// A fresh element each call: rerendering the same one would let React skip it.
const page = () => (
  <M.MuiThemeProvider theme={style.appTheme}>
    <MemoryRouter>
      <QuratorMode />
    </MemoryRouter>
  </M.MuiThemeProvider>
)

const renderPage = () => render(page())

const athenaEvent = {
  _tag: 'ToolUse',
  id: 'e1',
  timestamp: new Date(),
  toolUseId: 't1',
  name: 'platform__athena_query',
  input: { sql: 'SELECT 1' },
  result: {
    status: 'success',
    content: [],
    structured: {
      state: 'succeeded',
      execution_id: 'x1',
      workgroup: 'wg',
      columns: [{ name: 'a', type: 'integer' }],
      rows: [['1']],
      truncated: false,
    },
  },
}

describe('containers/QuratorMode', () => {
  afterEach(() => {
    cleanup()
    media.single = false
    refs.list = []
    conversation.events = []
    sent.calls = []
    athena.started = []
  })

  it('shows the canvas beside the chat on wide screens, on the session first', () => {
    renderPage()
    expect(screen.getByLabelText('Qurator canvas')).toBeTruthy()
    expect(screen.getByText('Back to catalog view')).toBeTruthy()
    expect(screen.getByRole('separator', { name: 'Resize canvas' })).toBeTruthy()
    expect(screen.getByText('Touched in this session')).toBeTruthy()
    expect(screen.queryByLabelText(/^Canvas, /)).toBeNull()
  })

  it('opens on the items once there are some', () => {
    conversation.events = [athenaEvent]
    renderPage()
    expect(screen.getByRole('tab', { name: 'Canvas (1)', selected: true })).toBeTruthy()
    expect(screen.getByText(/^Athena query/)).toBeTruthy()
    expect(screen.getByTestId('results').textContent).toBe('1')
    expect(screen.getByText('Open in Athena').closest('a')?.getAttribute('href')).toBe(
      '/queries/athena/wg/x1',
    )
  })

  it('switches from the session to the items when the first one appears', () => {
    const { rerender } = renderPage()
    expect(screen.getByRole('tab', { name: 'Session', selected: true })).toBeTruthy()
    conversation.events = [athenaEvent]
    rerender(page())
    expect(screen.getByRole('tab', { name: 'Canvas (1)', selected: true })).toBeTruthy()
  })

  it('keeps the canvas behind a header button in single column', () => {
    media.single = true
    conversation.events = [athenaEvent]
    renderPage()
    expect(screen.queryByLabelText('Qurator canvas')).toBeNull()
    const button = screen.getByLabelText('Canvas, 1 item')
    expect(screen.getByTestId('chat').contains(button)).toBe(true)
    expect(button.textContent).toContain('1')
  })

  it('opens the canvas as a sheet, without the redundant back button', async () => {
    media.single = true
    renderPage()
    fireEvent.click(screen.getByLabelText(/^Canvas, /))
    expect(screen.getByLabelText('Qurator canvas')).toBeTruthy()
    expect(screen.getByText('Touched in this session')).toBeTruthy()
    expect(screen.queryByText('Back to catalog view')).toBeNull()
    fireEvent.click(screen.getByLabelText('Close canvas'))
    await waitFor(() => expect(screen.queryByLabelText('Qurator canvas')).toBeNull())
  })

  // A tablet rotated to wide and back must not find the sheet open by itself.
  it('does not reopen the sheet on a return to single column', async () => {
    media.single = true
    const { rerender } = renderPage()
    fireEvent.click(screen.getByLabelText(/^Canvas, /))
    const again = () => rerender(page())
    media.single = false
    again()
    media.single = true
    again()
    await waitFor(() => expect(screen.queryByRole('presentation')).toBeNull())
  })

  it('sends an item to Qurator with the comment, as a message of its own', () => {
    conversation.events = [athenaEvent]
    renderPage()
    fireEvent.click(screen.getByText('Send to Qurator'))
    fireEvent.change(screen.getByLabelText('Comment for Qurator'), {
      target: { value: 'chart this by month' },
    })
    fireEvent.click(screen.getByText('Send'))
    expect(sent.calls).toHaveLength(1)
    const { content } = sent.calls[0]
    expect(content).toMatch(/^<canvas-item id="t1" kind="athena-query"/)
    expect(content).toContain('<sql>\nSELECT 1\n</sql>')
    expect(content).toMatch(/\n\nchart this by month$/)
  })

  it('tells Qurator about a dismissal on the next message, not before', () => {
    conversation.events = [athenaEvent]
    renderPage()
    fireEvent.click(screen.getByLabelText('Dismiss query'))
    expect(screen.queryByText(/^Athena query/)).toBeNull()
    expect(sent.calls).toHaveLength(0)
    chat.dispatch!({ _tag: 'Ask', content: 'what next?' })
    expect(sent.calls[0].content).toMatch(
      /^<canvas-note action="dismiss" item="t1"[\s\S]*<\/canvas-note>\n\nwhat next\?$/,
    )
    chat.dispatch!({ _tag: 'Ask', content: 'and then?' })
    expect(sent.calls[1].content).toBe('and then?')
  })

  it('names the selected item to Qurator as context', () => {
    conversation.events = [athenaEvent]
    renderPage()
    expect(pushed.messages.some((m) => m.startsWith('<canvas-selection'))).toBe(false)
    fireEvent.click(screen.getByText(/^Athena query/))
    expect(pushed.messages).toContain(
      '<canvas-selection id="t1" title="Athena query t1" />',
    )
  })

  it('refuses to re-run an edit that would write', () => {
    conversation.events = [athenaEvent]
    renderPage()
    fireEvent.click(screen.getByText('Edit & re-run'))
    fireEvent.change(screen.getByLabelText('Query'), {
      target: { value: 'DROP TABLE t' },
    })
    fireEvent.click(screen.getByText('Run'))
    expect(screen.getByText(/^Only read-only SQL runs here/)).toBeTruthy()
    expect(athena.started).toHaveLength(0)
  })

  it('re-runs an edit as the user and tells Qurator on the next message', async () => {
    conversation.events = [athenaEvent]
    renderPage()
    fireEvent.click(screen.getByText('Edit & re-run'))
    fireEvent.change(screen.getByLabelText('Query'), {
      target: { value: 'SELECT b FROM t' },
    })
    fireEvent.click(screen.getByText('Run'))
    await waitFor(() => expect(screen.getByText('Edited')).toBeTruthy())
    expect(athena.started).toEqual([
      expect.objectContaining({ QueryString: 'SELECT b FROM t', WorkGroup: 'wg' }),
    ])
    expect(screen.getByTestId('results').textContent).toBe('2')
    expect(sent.calls).toHaveLength(0)
    chat.dispatch!({ _tag: 'Ask', content: 'ok' })
    expect(sent.calls[0].content).toMatch(/^<canvas-note action="rerun" item="t1"/)
    expect(sent.calls[0].content).toContain('<sql>\nSELECT b FROM t\n</sql>')
    expect(sent.calls[0].content?.match(/<canvas-note/g)).toHaveLength(1)
  })

  it("draws a chart bound to a query's rows", async () => {
    conversation.events = [
      athenaEvent,
      {
        _tag: 'ToolUse',
        id: 'e2',
        timestamp: new Date(),
        toolUseId: 'c1',
        name: 'canvas_show',
        input: {
          title: 'By a',
          kind: 'vega-lite',
          spec: { mark: 'bar' },
          data: { from: 't1' },
        },
        result: { status: 'success', content: [] },
      },
    ]
    renderPage()
    expect(screen.getByRole('tab', { name: 'Canvas (2)', selected: true })).toBeTruthy()
    expect(screen.getByText('By a')).toBeTruthy()
    expect((await screen.findByTestId('vega')).textContent).toBe('1')
    expect(screen.getByText('From Athena query t1')).toBeTruthy()
  })

  it('previews a file Qurator read, with a way to open it', () => {
    conversation.events = [
      {
        _tag: 'ToolUse',
        id: 'e3',
        timestamp: new Date(),
        toolUseId: 'r1',
        name: 'platform__object_read',
        input: { uri: 's3://b/data/a.csv' },
        result: { status: 'success', content: [] },
      },
    ]
    renderPage()
    expect(screen.getByText('a.csv')).toBeTruthy()
    expect(screen.getByTestId('preview').textContent).toBe('b/data/a.csv')
    expect(screen.getByText('Open file').closest('a')?.getAttribute('href')).toBe(
      '/b/b/tree/data/a.csv',
    )
  })

  it("offers the console's Create package only on rows that are package entries", async () => {
    conversation.events = [athenaEvent]
    const { rerender } = renderPage()
    expect(screen.queryByText('Create package')).toBeNull()
    conversation.events = [
      {
        ...athenaEvent,
        result: {
          ...athenaEvent.result,
          structured: {
            ...athenaEvent.result.structured,
            columns: [
              { name: 'logical_key', type: 'varchar' },
              { name: 'physical_key', type: 'varchar' },
              { name: 'size', type: 'bigint' },
            ],
            rows: [['a.csv', 's3://b/a.csv', '3']],
          },
        },
      },
    ]
    rerender(page())
    expect(await screen.findByText('Create package')).toBeTruthy()
  })
})
