import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Download, Trash2, Upload, X } from 'lucide-react'
import { cn } from '@/lib/class-names'
import type { UiProjectFile, UiProjectRecord } from './fengshen-rpc-client'
import {
  ALLOWED_PROJECT_UPLOAD_EXTENSIONS,
  deleteProjectFileAction,
  downloadProjectFileAsBlob,
  formatProjectActionError,
  listProjectFiles,
  updateProjectAction,
  uploadProjectFileInChunks
} from './managed-projects-store'

const actionClass = 'rounded-lg border border-black/10 px-3 py-1.5 text-sm hover:bg-[#F9F9F9] disabled:opacity-50'
const dateFormat = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'short' })

function formatSize(size: number): string {
  if (size < 1024) {
    return `${size} B`
  }
  return size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(date: string): string {
  const timestamp = Date.parse(date)
  return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : '时间未知'
}

export default function ManagedProjectDrawer({ project, onClose }: {
  project: UiProjectRecord
  onClose: () => void
}): React.JSX.Element {
  const { projectId } = project
  const titleId = useId()
  const instructionsId = useId()
  const panel = useRef<HTMLElement>(null)
  const closeButton = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [section, setSection] = useState<'files' | 'instructions'>('files')
  const [files, setFiles] = useState<UiProjectFile[]>([])
  const [loading, setLoading] = useState(true)
  const [fileError, setFileError] = useState<string | null>(null)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [progress, setProgress] = useState<{ name: string; percent: number } | null>(null)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const fileOperation = useRef(false)
  const [instructions, setInstructions] = useState(project.instructions)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [instructionsError, setInstructionsError] = useState<string | null>(null)
  const activeFileRequest = useRef(0)

  useEffect(() => {
    const previous = document.activeElement
    closeButton.current?.focus()
    return () => {
      if (previous instanceof HTMLElement) {
        previous.focus()
      }
    }
  }, [])

  useEffect(() => {
    function handleKey(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onClose()
      } else if (event.key === 'Tab' && panel.current) {
        const focusable = Array.from(panel.current.querySelectorAll<HTMLElement>('button:not(:disabled), textarea:not(:disabled)'))
        const first = focusable[0]
        const last = focusable[focusable.length - 1]
        const current = document.activeElement
        if (!panel.current.contains(current) || current === (event.shiftKey ? first : last)) {
          event.preventDefault()
          const target = event.shiftKey ? last : first
          target?.focus()
        }
      }
    }
    document.addEventListener('keydown', handleKey, true)
    return () => document.removeEventListener('keydown', handleKey, true)
  }, [onClose])

  const refreshFiles = useCallback(async (): Promise<void> => {
    const request = ++activeFileRequest.current
    setLoading(true)
    setRefreshError(null)
    try {
      const result = await listProjectFiles(projectId)
      if (activeFileRequest.current === request) {
        setFiles(result)
      }
    } catch (error) {
      if (activeFileRequest.current === request) {
        setRefreshError(formatProjectActionError(error, '暂时无法打开资料列表，请重试。'))
      }
    } finally {
      if (activeFileRequest.current === request) {
        setLoading(false)
      }
    }
  }, [projectId])

  useEffect(() => {
    void refreshFiles()
    return () => {
      activeFileRequest.current += 1
    }
  }, [refreshFiles])

  async function runFileAction(action: () => Promise<void>, fallback: string): Promise<void> {
    if (fileOperation.current || loading) {
      return
    }
    fileOperation.current = true
    setBusy(true)
    setFileError(null)
    try {
      await action()
    } catch (error) {
      setFileError(formatProjectActionError(error, fallback))
    } finally {
      fileOperation.current = false
      setBusy(false)
    }
  }

  function upload(selected: File[]): void {
    if (!selected.length) {
      return
    }
    void runFileAction(async () => {
      const failed: string[] = []
      for (const file of selected) {
        setProgress({ name: file.name, percent: 0 })
        try {
          await uploadProjectFileInChunks(projectId, file, (percent) => setProgress({ name: file.name, percent }))
        } catch (error) {
          failed.push(`${file.name}：${formatProjectActionError(error, '上传失败，请稍后重试。')}`)
        }
      }
      setProgress(null)
      setFileError(failed.length ? failed.join('\n') : null)
      await refreshFiles()
    }, '上传失败，请稍后重试。')
  }

  async function download(file: UiProjectFile): Promise<void> {
    const { blob, fileName } = await downloadProjectFileAsBlob(projectId, file.relativePath)
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    try {
      link.href = url
      link.download = fileName || file.name
      document.body.append(link)
      link.click()
    } finally {
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(url), 0)
    }
  }

  async function saveInstructions(): Promise<void> {
    setSaving(true)
    setInstructionsError(null)
    setSaved(false)
    try {
      await updateProjectAction({ projectId, instructions })
      setSaved(true)
    } catch (error) {
      setInstructionsError(formatProjectActionError(error, '未能保存项目要求，请稍后重试。'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex justify-end">
      <button type="button" aria-label="关闭项目资料与要求" tabIndex={-1} onClick={onClose} className="absolute inset-0 bg-black/25" />
      <aside ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="relative flex h-full w-full max-w-lg flex-col bg-white shadow-xl starting:translate-x-full transition-transform duration-200 motion-reduce:transition-none">
        <header className="flex items-start justify-between gap-3 border-b border-black/10 px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base font-semibold">项目资料与要求</h2>
            <p className="truncate text-sm text-[#666666]">{project.name}</p>
          </div>
          <button type="button" ref={closeButton} onClick={onClose} title="关闭抽屉" aria-label="关闭抽屉"
            className="grid size-8 shrink-0 place-items-center rounded-lg text-[#444444] hover:bg-black/5">
            <X aria-hidden="true" className="size-4" />
          </button>
        </header>
        <div role="group" aria-label="选择查看内容" className="flex gap-2 border-b border-black/10 px-4 py-2 sm:px-6">
          <button type="button" aria-pressed={section === 'files'} className={cn(actionClass, section === 'files' && 'bg-[#F9F9F9] font-medium')}
            onClick={() => setSection('files')}>项目资料</button>
          <button type="button" aria-pressed={section === 'instructions'} className={cn(actionClass, section === 'instructions' && 'bg-[#F9F9F9] font-medium')}
            onClick={() => setSection('instructions')}>项目要求</button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {section === 'files' ? (
            <section aria-label="项目资料" className="space-y-3">
              <input ref={input} type="file" hidden multiple aria-label="选择项目资料" accept={[...ALLOWED_PROJECT_UPLOAD_EXTENSIONS].join(',')}
                onChange={(event) => {
                  upload(Array.from(event.currentTarget.files ?? []))
                  event.currentTarget.value = ''
                }} />
              <button type="button" disabled={busy || loading} onClick={() => input.current?.click()}
                onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
                  event.preventDefault()
                  upload(Array.from(event.dataTransfer.files))
                }} className="flex w-full flex-col items-center gap-1 rounded-xl border border-dashed border-black/20 bg-[#F9F9F9] p-4 text-sm hover:border-[#EA580C] disabled:opacity-60">
                <Upload aria-hidden="true" className="size-4 text-[#EA580C]" />
                选择文件或拖到这里上传
                <span className="text-xs text-[#666666]">支持表格、文档、文本与图片，单个不超过 30 MB</span>
              </button>
              {progress && (
                <div className="text-sm" role="status">
                  <p className="break-all">{progress.name} · {progress.percent}%</p>
                  <progress aria-label="上传进度" value={progress.percent} max={100} className="w-full accent-[#EA580C]" />
                </div>
              )}
              {fileError && <p role="alert" className="whitespace-pre-line break-all rounded-lg bg-red-50 p-2 text-sm text-[#B91C1C]">{fileError}</p>}
              {refreshError && (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <p role="alert" className="text-[#B91C1C]">{refreshError}</p>
                  <button type="button" disabled={busy} className={actionClass} onClick={() => void refreshFiles()}>重新打开列表</button>
                </div>
              )}
              {loading && <p role="status" className="text-sm text-[#666666]">正在打开资料列表…</p>}
              {!loading && !refreshError && !files.length && <p className="text-sm text-[#666666]">暂无项目资料</p>}
              <ul className="divide-y divide-black/10">
                {files.map((file) => (
                  <li key={file.relativePath} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="min-w-0 flex-1">
                      <p title={file.name} className="truncate text-sm font-medium">{file.name}</p>
                      <p className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#666666]">
                        <span className="rounded bg-[#F9F9F9] px-1.5 py-0.5">{file.source === 'uploaded' ? '上传资料' : '参谋产出'}</span>
                        <span>{formatSize(file.size)}</span><time>{formatDate(file.updatedAt)}</time>
                      </p>
                    </div>
                    <button type="button" aria-label={`下载 ${file.name}`} title="下载资料" className={actionClass} disabled={busy || loading}
                      onClick={() => void runFileAction(() => download(file), '下载失败，请稍后重试。')}><Download aria-hidden="true" className="size-4" /></button>
                    <button type="button" aria-label={`删除 ${file.name}`} title="删除资料" className={actionClass} disabled={busy || loading}
                      onClick={() => setConfirming(file.relativePath)}><Trash2 aria-hidden="true" className="size-4" /></button>
                    {confirming === file.relativePath && (
                      <div className="flex w-full flex-wrap items-center gap-2 text-sm">
                        <span className="text-[#444444]">确定删除这份资料？</span>
                        <button type="button" disabled={busy || loading} className={cn(actionClass, 'text-[#B91C1C]')}
                          onClick={() => void runFileAction(async () => {
                            await deleteProjectFileAction(projectId, file.relativePath)
                            setConfirming(null)
                            await refreshFiles()
                          }, '删除资料失败，请稍后重试。')}>确认删除</button>
                        <button type="button" disabled={busy} className={actionClass} onClick={() => setConfirming(null)}>取消</button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : (
            <section aria-label="项目要求" className="space-y-3">
              <label htmlFor={instructionsId} className="block text-sm font-medium">项目要求</label>
              <p id={`${instructionsId}-help`} className="text-sm text-[#666666]">填写该项目的固定分析口径、常用格式或注意事项，保存后在该项目的新对话中自动生效。</p>
              <textarea id={instructionsId} aria-describedby={`${instructionsId}-help`} maxLength={2000} rows={8} value={instructions} disabled={saving}
                onChange={(event) => {
                  setInstructions(event.target.value.slice(0, 2000))
                  setSaved(false)
                  setInstructionsError(null)
                }}
                className="w-full resize-y rounded-lg border border-black/15 px-3 py-2 text-sm" />
              <div className="flex items-center gap-2">
                <button type="button" disabled={saving} className={actionClass} onClick={() => void saveInstructions()}>保存项目要求</button>
                {saved && <span role="status" className="text-sm text-emerald-700">已保存</span>}
                <span className="ml-auto text-xs text-[#666666]">{instructions.length}/2000</span>
              </div>
              {instructionsError && <p role="alert" className="text-sm text-[#B91C1C]">{instructionsError}</p>}
            </section>
          )}
        </div>
      </aside>
    </div>
  )
}
