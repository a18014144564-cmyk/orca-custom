import type { UiCollectionTaskItem } from './fengshen-rpc-client'

export type LowFrequencyTaskMeta = { taskKey: string; name: string; keys: string[] }

type RecommendedSchedule = {
  taskKey: string
  name: string
  time: string
  defaultSelected: boolean
  note?: string
}

export const LOW_FREQUENCY_TASKS: LowFrequencyTaskMeta[] = [
  {
    taskKey: 'evaluation',
    name: '商站点评价',
    keys: ['evaluation', 'merchant_evaluation', 'station_evaluation']
  },
  { taskKey: 'hr', name: '人事与保险', keys: ['hr', 'hr_insurance', 'personnel_insurance'] },
  { taskKey: 'salary', name: '骑手薪资', keys: ['salary', 'rider_salary'] },
  { taskKey: 'timeouts', name: '骑手超时', keys: ['timeouts', 'rider_timeouts', 'timeout'] },
  { taskKey: 'risk', name: '申诉与安全', keys: ['risk', 'appeal_safety', 'risk_safety'] },
  {
    taskKey: 'compass',
    name: '罗盘与月度规则',
    keys: ['compass', 'monthly_rules', 'compass_rules']
  }
]

export const RECOMMENDED_STAGGERED_SCHEDULES: RecommendedSchedule[] = [
  { taskKey: 'evaluation', name: '商站点评价', time: '09:10', defaultSelected: true },
  { taskKey: 'risk', name: '申诉与安全', time: '09:45', defaultSelected: true },
  { taskKey: 'compass', name: '罗盘与月度规则', time: '10:15', defaultSelected: true },
  {
    taskKey: 'timeouts',
    name: '骑手超时',
    note: '含商户卡餐与异常运单',
    time: '10:50',
    defaultSelected: true
  },
  { taskKey: 'hr', name: '人事与保险', time: '14:30', defaultSelected: true },
  {
    taskKey: 'salary',
    name: '骑手薪资',
    note: '发薪周按需开启',
    time: '15:15',
    defaultSelected: false
  }
]

export const AI_SCHEDULE_QUICK_EXAMPLES = [
  '把骑手超时和申诉安全改成每天 09:30 和 16:00，薪资先关掉',
  '商站点评价和罗盘与月度规则改成每天 09:20 和 10:20 同步',
  '发薪周把骑手薪资打开，每天 15:15 同步一次'
]

export const WARM_SCHEDULE_BUTTON =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-full border border-[#FED7AA] bg-[#FFF8F4] px-3 text-xs font-medium text-[#C2410C] transition-colors hover:bg-[#FFEDE2] disabled:opacity-50'

export function matchLowFrequencyTask(
  tasks: UiCollectionTaskItem[],
  entry: LowFrequencyTaskMeta
): UiCollectionTaskItem | undefined {
  return tasks.find((task) => entry.keys.includes(task.taskKey) || task.name === entry.name)
}

export function isLowFrequencyTaskEnabled(task?: UiCollectionTaskItem): boolean {
  if (typeof task?.enabled === 'boolean') {
    return task.enabled
  }
  if (!task || task.status === 'disabled') {
    return false
  }
  if (Array.isArray(task.scheduledTimes) && task.scheduledTimes.length > 0) {
    return true
  }
  return task.status !== 'unknown'
}

export function formatLowFrequencySchedule(task?: UiCollectionTaskItem): string {
  if (!isLowFrequencyTaskEnabled(task)) {
    return '未启用'
  }
  const times = Array.isArray(task?.scheduledTimes)
    ? task.scheduledTimes.filter((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    : []
  return times.length ? `固定同步：每日 ${times.join('、')}` : '固定同步：按计划同步'
}

export function buildCollectionScheduleAiPrompt(instruction: string): string {
  const trimmed = instruction.trim()
  return `请作为数据采集总管，帮我按以下要求调整采集定时，并通过受控通道核验后告诉我最终结果：\n${trimmed}`
}
