import { mkdir, readFile, rename } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { durableWriteTempPath, writeFileDurable } from '../filesystem/durable-file-write'
import {
  areDispatchSyncPayloadsEqual,
  DISPATCH_SYNC_FILENAME,
  EMPTY_DISPATCH_SYNC_PAYLOAD,
  mergeDispatchSyncPayloads,
  sanitizeDispatchSyncPayload,
  type DispatchSyncPayload
} from '../../shared/dispatch/dispatch-sync'

let writeChain: Promise<void> = Promise.resolve()

function stateFilePath(userDataPath: string): string {
  return join(userDataPath, DISPATCH_SYNC_FILENAME)
}

async function backupCorruptFile(file: string): Promise<void> {
  const backup = join(dirname(file), `dispatch-state.corrupt-${Date.now()}.json`)
  await rename(file, backup).catch(() => undefined)
}

async function loadExistingPayload(
  file: string,
  backupOnCorrupt: boolean
): Promise<{ payload: DispatchSyncPayload; hadFile: boolean }> {
  let raw: string
  try {
    raw = await readFile(file, 'utf-8')
  } catch {
    return { payload: { ...EMPTY_DISPATCH_SYNC_PAYLOAD }, hadFile: false }
  }
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || !('version' in parsed) || parsed.version !== 1) {
      if (backupOnCorrupt) {
        await backupCorruptFile(file)
      }
      return { payload: { ...EMPTY_DISPATCH_SYNC_PAYLOAD }, hadFile: false }
    }
    return { payload: sanitizeDispatchSyncPayload(parsed), hadFile: true }
  } catch {
    if (backupOnCorrupt) {
      await backupCorruptFile(file)
    }
    return { payload: { ...EMPTY_DISPATCH_SYNC_PAYLOAD }, hadFile: false }
  }
}

export async function readDispatchSyncStore(userDataPath: string): Promise<DispatchSyncPayload> {
  await writeChain
  const { payload } = await loadExistingPayload(stateFilePath(userDataPath), false)
  return payload
}

export async function mergeDispatchSyncStore(
  userDataPath: string,
  incoming: DispatchSyncPayload
): Promise<DispatchSyncPayload> {
  let result: DispatchSyncPayload = EMPTY_DISPATCH_SYNC_PAYLOAD
  const next = writeChain.then(async () => {
    const file = stateFilePath(userDataPath)
    const { payload: existing, hadFile } = await loadExistingPayload(file, true)
    const sanitizedIncoming = sanitizeDispatchSyncPayload(incoming)
    result = mergeDispatchSyncPayloads(existing, sanitizedIncoming)
    if (hadFile && areDispatchSyncPayloadsEqual(existing, result)) {
      return
    }
    await mkdir(dirname(file), { recursive: true })
    await writeFileDurable(durableWriteTempPath(file), file, JSON.stringify(result, null, 2))
  })
  writeChain = next.catch(() => undefined)
  await next
  return result
}
