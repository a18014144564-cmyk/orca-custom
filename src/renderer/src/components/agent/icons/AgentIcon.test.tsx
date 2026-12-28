// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import type * as AgentIconGlyphs from './agent-icon-glyphs'
import { isManagedWebClient } from '@/app-shell/platform/managed-web-mode'
import { AgentIcon } from './AgentIcon'

vi.mock('@/app-shell/platform/managed-web-mode', () => ({
  isManagedWebClient: vi.fn()
}))

vi.mock('./agent-icon-glyphs', async (importOriginal) => {
  const actual = await importOriginal<typeof AgentIconGlyphs>()
  return {
    ...actual,
    OpenCodeIcon: ({ size }: { size?: number }) => (
      <svg data-testid="opencode-icon" width={size} height={size} />
    )
  }
})

const managedWebClientMock = vi.mocked(isManagedWebClient)

afterEach(() => {
  cleanup()
})

describe('managed web client', () => {
  beforeEach(() => {
    managedWebClientMock.mockReturnValue(true)
  })

  it.each(['opencode', 'opencode2'] as const)(
    'renders the guanlan seal instead of the OpenCode icon for %s',
    (agent) => {
      const { container, queryByTestId } = render(<AgentIcon agent={agent} />)
      expect(container.querySelector('svg[aria-label="观澜"]')).not.toBeNull()
      expect(queryByTestId('opencode-icon')).toBeNull()
    }
  )

  it('leaves other agents such as claude untouched', () => {
    const { container, queryByTestId } = render(<AgentIcon agent="claude" />)
    expect(container.querySelector('svg[aria-label="观澜"]')).toBeNull()
    expect(queryByTestId('opencode-icon')).toBeNull()
    expect(container.firstChild).not.toBeNull()
  })
})

describe('non-managed client', () => {
  beforeEach(() => {
    managedWebClientMock.mockReturnValue(false)
  })

  it('still renders the OpenCode icon for opencode', () => {
    const { container, getByTestId } = render(<AgentIcon agent="opencode" />)
    expect(getByTestId('opencode-icon')).toBeTruthy()
    expect(container.querySelector('svg[aria-label="观澜"]')).toBeNull()
  })
})
