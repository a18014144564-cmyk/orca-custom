import { getAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import { DispatchMergeParams } from '../../../../../shared/dispatch/dispatch-sync'
import {
  mergeDispatchSyncStore,
  readDispatchSyncStore
} from '../../../../dispatch/dispatch-sync-store'
import { defineMethod } from '../../core'

export const DISPATCH_SYNC_METHODS = [
  defineMethod({
    name: 'dispatch.get',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: () => readDispatchSyncStore(getAppEnvironment().getPath('userData'))
  }),
  defineMethod({
    name: 'dispatch.merge',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchMergeParams,
    handler: (params) =>
      mergeDispatchSyncStore(getAppEnvironment().getPath('userData'), params.state)
  })
]
