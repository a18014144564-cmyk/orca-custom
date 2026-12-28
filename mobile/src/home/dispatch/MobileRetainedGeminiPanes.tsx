import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import {
  DEFAULT_GEMINI_URL,
  isGeminiSpecificUrl,
  type DispatchTask
} from '../../../../src/shared/dispatch/dispatch-model'
import { hasDuplicateDispatchGeminiUrl } from '../../../../src/shared/dispatch/dispatch-session-binding'
import { MobileDispatchBindingBar } from './MobileDispatchBindingBar'
import {
  MobileDispatchGeminiPane,
  type MobileDispatchGeminiHandle
} from './MobileDispatchGeminiPane'

const MAX_RETAINED_MOBILE_GEMINI = 4

type Props = {
  tasks: readonly DispatchTask[]
  activeTask: DispatchTask | null
  visible: boolean
  onActionFromGemini: (action: 'send-bound' | 'new-tab', text: string) => void
  onConversationUrlChange: (taskId: string, url: string, title: string) => void
  onBindCurrentToTask: (taskId: string, url: string, title: string) => void
  onSelectTask: (taskId: string) => void
}

/** Keeps an isolated, retained Gemini WebView per visited task on mobile so switching tasks or tabs is instant. */
export const MobileRetainedGeminiPanes = React.forwardRef<MobileDispatchGeminiHandle, Props>(
  function MobileRetainedGeminiPanes(
    {
      tasks,
      activeTask,
      visible,
      onActionFromGemini,
      onConversationUrlChange,
      onBindCurrentToTask,
      onSelectTask
    },
    ref
  ) {
    const activeId = activeTask?.id ?? '__default__'
    const [retainedIds, setRetainedIds] = useState<string[]>(() => [activeId])
    const [liveUrlByTaskId, setLiveUrlByTaskId] = useState<Record<string, string>>({})
    const handlesRef = useRef(new Map<string, MobileDispatchGeminiHandle>())

    useEffect(() => {
      const validIds = new Set(tasks.map((t) => t.id))
      setRetainedIds((prev) => {
        const filtered = prev.filter((id) => id === '__default__' || validIds.has(id))
        const withoutActive = filtered.filter((id) => id !== activeId)
        const next = [activeId, ...withoutActive].slice(0, MAX_RETAINED_MOBILE_GEMINI)
        if (next.length === prev.length && next.every((id, i) => id === prev[i])) {
          return prev
        }
        return next
      })
    }, [activeId, tasks])

    // Stagger pre-warming other open tasks so switching tasks on phone is instant without cold-loading Gemini.
    useEffect(() => {
      const candidates = tasks
        .filter((t) => t.id !== activeId && !retainedIds.includes(t.id))
        .sort(
          (a, b) =>
            Number(isGeminiSpecificUrl(b.geminiUrl)) - Number(isGeminiSpecificUrl(a.geminiUrl))
        )
        .slice(0, Math.max(0, MAX_RETAINED_MOBILE_GEMINI - retainedIds.length))
      if (candidates.length === 0) {
        return undefined
      }
      const timers = candidates.map((task, idx) =>
        setTimeout(
          () => {
            setRetainedIds((prev) => {
              if (prev.includes(task.id) || prev.length >= MAX_RETAINED_MOBILE_GEMINI) {
                return prev
              }
              return [...prev, task.id]
            })
          },
          (idx + 1) * 700
        )
      )
      return () => timers.forEach(clearTimeout)
    }, [activeId, retainedIds, tasks])

    useImperativeHandle(ref, () => {
      const getActive = (taskId?: string) =>
        (taskId ? handlesRef.current.get(taskId) : undefined) ??
        handlesRef.current.get(activeId) ??
        null
      return {
        fillInput: async (text, options) =>
          (await getActive(options?.taskId)?.fillInput(text, options)) ?? {
            ok: false,
            usedClipboard: false
          },
        markSent: (text) => getActive()?.markSent?.(text),
        rescanNotebooks: async () => (await getActive()?.rescanNotebooks()) ?? { count: 0 },
        activateNotebook: (name) => getActive()?.activateNotebook(name),
        navigate: (url) => getActive()?.navigate?.(url),
        goBack: () => getActive()?.goBack(),
        reload: () => getActive()?.reload(),
        openLoginModal: () => getActive()?.openLoginModal(),
        getCurrent: () =>
          getActive()?.getCurrent() ?? {
            url: activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL,
            title: activeTask?.geminiTitle ?? 'Google Gemini'
          }
      }
    }, [activeId, activeTask])

    const liveUrl = liveUrlByTaskId[activeId] ?? activeTask?.geminiUrl ?? DEFAULT_GEMINI_URL
    const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks])

    return (
      <View style={styles.root}>
        <MobileDispatchBindingBar
          tasks={tasks}
          activeTask={activeTask}
          liveUrl={liveUrl}
          onBindCurrent={() => {
            const cur = handlesRef.current.get(activeId)?.getCurrent()
            if (activeTask && (cur?.url || liveUrl)) {
              onBindCurrentToTask(
                activeTask.id,
                cur?.url || liveUrl,
                cur?.title || activeTask.geminiTitle
              )
            }
          }}
          onReturnToBound={() =>
            activeTask && handlesRef.current.get(activeId)?.navigate?.(activeTask.geminiUrl)
          }
          onSelectTask={onSelectTask}
        />
        <View style={styles.stage}>
          {retainedIds.map((id) => {
            const task = id === '__default__' ? null : (taskById.get(id) ?? null)
            if (id !== '__default__' && !task) {
              return null
            }
            const isActive = id === activeId
            const paneVisible = visible && isActive
            const hasDuplicate = task ? hasDuplicateDispatchGeminiUrl(tasks, task) : false
            return (
              <View
                key={id}
                style={isActive ? styles.activePane : styles.hiddenPane}
                pointerEvents={paneVisible ? 'auto' : 'none'}
              >
                <MobileDispatchGeminiPane
                  ref={(handle) => {
                    if (handle) {
                      handlesRef.current.set(id, handle)
                    } else {
                      handlesRef.current.delete(id)
                    }
                  }}
                  visible={paneVisible}
                  taskId={task?.id ?? null}
                  targetUrl={task?.geminiUrl ?? DEFAULT_GEMINI_URL}
                  notebookName={task?.notebookName ?? null}
                  hasDuplicateUrl={hasDuplicate}
                  onActionFromGemini={onActionFromGemini}
                  onConversationUrlChange={onConversationUrlChange}
                  onLiveUrlChange={(url) =>
                    setLiveUrlByTaskId((prev) => (prev[id] === url ? prev : { ...prev, [id]: url }))
                  }
                />
              </View>
            )
          })}
        </View>
      </View>
    )
  }
)

const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0, minWidth: 0 },
  stage: { flex: 1, minHeight: 0, minWidth: 0, position: 'relative', overflow: 'hidden' },
  activePane: { flex: 1, minHeight: 0, minWidth: 0, zIndex: 2 },
  hiddenPane:
    Platform.OS === 'android'
      ? {
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: -10000,
          width: '100%',
          opacity: 0,
          zIndex: 0
        }
      : {
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          opacity: 0,
          zIndex: 0
        }
})
