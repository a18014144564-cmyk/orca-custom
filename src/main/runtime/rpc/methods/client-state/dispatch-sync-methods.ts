import { getAppEnvironment } from '../../../../../shared/app-lifecycle/app-environment'
import {
  DispatchGeminiLoginInteractParams,
  DispatchGeminiLoginSnapshotParams,
  DispatchGeminiReadParams,
  DispatchGeminiScanParams,
  DispatchGeminiSendParams,
  DispatchGeminiSetPartitionParams,
  DispatchGeminiStatusParams
} from '../../../../../shared/dispatch/dispatch-gemini-hub'
import { DispatchMergeParams } from '../../../../../shared/dispatch/dispatch-sync'
import {
  mergeDispatchSyncStore,
  readDispatchSyncStore
} from '../../../../dispatch/dispatch-sync-store'
import {
  getGeminiHubStatus,
  readGeminiHubConversation,
  scanGeminiHubNotebooks,
  sendGeminiHubMessage,
  setGeminiHubPartition
} from '../../../../dispatch/gemini-hub-driver'
import {
  getGeminiLoginSnapshot,
  interactGeminiLogin
} from '../../../../dispatch/gemini-hub-remote-login'
import {
  applyDesktopOtaUpdate,
  checkDesktopOtaUpdate,
  getDesktopOtaStatus
} from '../../../../ota/desktop-ota-service'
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
  }),
  defineMethod({
    name: 'dispatch.geminiStatus',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiStatusParams,
    handler: () => getGeminiHubStatus()
  }),
  defineMethod({
    name: 'dispatch.geminiScanNotebooks',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiScanParams,
    handler: (params) => scanGeminiHubNotebooks(params.forceOpenMenu ?? true)
  }),
  defineMethod({
    name: 'dispatch.geminiReadConversation',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiReadParams,
    handler: (params) => readGeminiHubConversation(params)
  }),
  defineMethod({
    name: 'dispatch.geminiSendMessage',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiSendParams,
    handler: (params) => sendGeminiHubMessage(params)
  }),
  defineMethod({
    name: 'dispatch.geminiSetPartition',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiSetPartitionParams,
    handler: (params) => setGeminiHubPartition(params.partition)
  }),
  defineMethod({
    name: 'dispatch.geminiLoginSnapshot',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiLoginSnapshotParams,
    handler: (params) => getGeminiLoginSnapshot(params.openSignIn ?? false)
  }),
  defineMethod({
    name: 'dispatch.geminiLoginInteract',
    permission: 'workspace',
    share: 'not-shared',
    params: DispatchGeminiLoginInteractParams,
    handler: (params) => interactGeminiLogin(params)
  }),
  defineMethod({
    name: 'ota.status',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: () => getDesktopOtaStatus()
  }),
  defineMethod({
    name: 'ota.check',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: () => checkDesktopOtaUpdate()
  }),
  defineMethod({
    name: 'ota.apply',
    permission: 'workspace',
    share: 'not-shared',
    params: null,
    handler: () => applyDesktopOtaUpdate()
  })
]
