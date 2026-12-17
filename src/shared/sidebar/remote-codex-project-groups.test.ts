import { expect, it } from 'vitest'
import { importRemoteCodexProjectGroups } from './remote-codex-project-groups'

it('imports only the connected host local assignments without overwriting client groups', () => {
  const remote = {
    byHost: {
      local: {
        groups: [{ id: 'operations', name: 'Operations' }],
        projectGroupMap: {
          'repo:project:local': 'operations',
          'folder:notes': 'operations',
          'repo:other:runtime:another-host': 'operations'
        }
      },
      'runtime:unrelated': {
        groups: [{ id: 'private', name: 'Unrelated' }],
        projectGroupMap: {}
      }
    }
  }
  const imported = importRemoteCodexProjectGroups({ byHost: {} }, 'runtime:win', remote)
  expect(imported).toEqual({
    byHost: {
      'runtime:win': {
        groups: [{ id: 'operations', name: 'Operations' }],
        projectGroupMap: {
          'repo:project:runtime:win': 'operations',
          'folder:notes': 'operations'
        }
      }
    }
  })
  expect(importRemoteCodexProjectGroups(imported, 'runtime:win', { byHost: {} })).toBe(imported)
  expect(importRemoteCodexProjectGroups(imported, 'local', remote)).toBe(imported)
  expect(importRemoteCodexProjectGroups(imported, 'runtime:offline', undefined)).toBe(imported)
})
