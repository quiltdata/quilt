import * as React from 'react'
import { MemoryRouter } from 'react-router-dom'
import * as M from '@material-ui/core'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import * as style from 'constants/style'

vi.mock('constants/config', () => ({ default: {}, registryUrl: '' }))

// jsdom has no matchMedia, so the shell's breakpoint is driven directly.
const { media, refs, conversation } = vi.hoisted(() => ({
  media: { single: false },
  refs: { list: [] as { kind: 'bucket'; bucket: string }[] },
  conversation: { events: [] as unknown[] },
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

vi.mock('components/Assistant/UI/Chat', () => ({
  default: ({ headerActions }: { headerActions?: React.ReactNode }) => (
    <div data-testid="chat">{headerActions}</div>
  ),
}))

vi.mock('components/Assistant/UI/InlinePresence', () => ({
  Provide: ({ children }: { children: React.ReactNode }) => <>{children}</>,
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
    useAssistantAPI: () => ({ state: { _tag: 'Idle', events: conversation.events } }),
  },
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
    expect(screen.getByText('Athena query')).toBeTruthy()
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
})
