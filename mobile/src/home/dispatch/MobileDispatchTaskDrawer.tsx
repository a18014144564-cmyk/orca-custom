import { BottomDrawer } from '../../components/bottom-drawer/BottomDrawer'
import { SheetHeader } from '../../components/nav-bar/SheetHeader'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import type {
  DispatchTask,
  DispatchTaskFilter,
  DispatchWindowRef
} from '../../../../src/shared/dispatch/dispatch-model'
import { MobileDispatchTaskList } from './MobileDispatchTaskList'

export function MobileDispatchTaskDrawer(props: {
  visible: boolean
  tasks: DispatchTask[]
  activeTaskId: string | null
  filter: DispatchTaskFilter
  syncError: string | null
  resolveWindowLabel: (task: DispatchTask) => string
  onFilterChange: (next: DispatchTaskFilter) => void
  onNewTask: () => void
  onSelectTask: (taskId: string) => void
  onSelectWindow: (taskId: string, windowIndex: number) => void
  onOpenWindow?: (taskId: string, windowIndex: number, win: DispatchWindowRef) => void
  onRemoveWindow?: (taskId: string, windowId: string) => void
  onRemoveTask: (taskId: string) => void
  onClearClosedTasks?: () => void
  onClose: () => void
}) {
  const t = useMobileTranslation()
  return (
    <BottomDrawer visible={props.visible} onClose={props.onClose}>
      <SheetHeader
        title={t('dispatch.taskListTitle', 'Tasks ({{count}})', { count: props.tasks.length })}
      />
      <MobileDispatchTaskList
        tasks={props.tasks}
        activeTaskId={props.activeTaskId}
        filter={props.filter}
        bottomInset={20}
        syncError={props.syncError}
        resolveWindowLabel={props.resolveWindowLabel}
        onFilterChange={props.onFilterChange}
        onNewTask={() => {
          props.onClose()
          props.onNewTask()
        }}
        onSelectTask={(taskId) => {
          props.onClose()
          props.onSelectTask(taskId)
        }}
        onSelectWindow={(taskId, idx) => {
          props.onClose()
          props.onSelectWindow(taskId, idx)
        }}
        onOpenWindow={
          props.onOpenWindow
            ? (taskId, idx, win) => {
                props.onClose()
                props.onOpenWindow!(taskId, idx, win)
              }
            : undefined
        }
        onRemoveWindow={props.onRemoveWindow}
        onRemoveTask={props.onRemoveTask}
        onClearClosedTasks={props.onClearClosedTasks}
      />
    </BottomDrawer>
  )
}
