import { useState } from 'react'
import { teamButtonClass, teamPrimaryClass, teamWarningClass } from './TeamMembersConfirmModal'
import { stationKey } from './team-members-model'
import type { UiTeamMembersOverview, UiTeamStationItem } from './types'

export type PasswordDeliveryInfo = {
  displayName: string
  username: string
  tempPassword: string
  reason: 'create' | 'reset'
}

type StationPickerProps = {
  tree: UiTeamMembersOverview['stationTree']
  selected: UiTeamStationItem[]
  onChange: (next: UiTeamStationItem[]) => void
}

function StationPicker({ tree, selected, onChange }: StationPickerProps): React.JSX.Element {
  const keys = new Set(selected.map(stationKey))
  function selectStations(stations: UiTeamStationItem[], checked: boolean): void {
    const next = new Map(selected.map((station) => [stationKey(station), station]))
    for (const station of stations) {
      if (checked) {
        next.set(stationKey(station), station)
      } else {
        next.delete(stationKey(station))
      }
    }
    onChange([...next.values()])
  }
  const lines = tree.filter(({ cities }) => cities.some(({ stations }) => stations.length > 0))
  return (
    <section aria-label="选择管辖站点" className="space-y-2">
      <p className="text-sm font-medium">已选 {keys.size} 个站点</p>
      {lines.length === 0 && (
        <p className="rounded-lg bg-stone-100 p-3 text-sm text-stone-700">
          当前暂无已同步的站点清单，可先创建账号，待数据同步后再来分配管辖站点
        </p>
      )}
      {lines.map((line) => (
        <section
          key={line.deliveryLine}
          className="space-y-2 rounded-xl border border-stone-200 p-3"
        >
          <h3 className="break-words text-sm font-semibold">
            {line.deliveryLine || '未分组配送线'}
          </h3>
          {line.cities
            .filter(({ stations }) => stations.length > 0)
            .map(({ city, stations }) => {
              const all = stations.every((station) => keys.has(stationKey(station)))
              return (
                <div key={city} className="space-y-2 border-t border-stone-100 pt-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="break-words text-sm">{city || '未分组城市'}</h4>
                    <button
                      type="button"
                      className={teamButtonClass}
                      onClick={() => selectStations(stations, !all)}
                    >
                      {all ? '取消全选' : '全选'}
                    </button>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {stations.map((station) => (
                      <label key={stationKey(station)} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="accent-[#C2410C]"
                          checked={keys.has(stationKey(station))}
                          onChange={(event) => selectStations([station], event.target.checked)}
                        />
                        <span className="break-all">
                          {station.stationName || `站点 ${station.stationId}`}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )
            })}
        </section>
      ))}
    </section>
  )
}

const scopeOptions = [
  ['company', '全公司数据', '可查看公司全部经营数据'],
  ['stations', '仅指定站点', '按所选配送线、城市与站点隔离数据']
] as const

type ScopeMode = (typeof scopeOptions)[number][0]

export function StationScopePicker({
  name,
  mode,
  needsStations,
  optionClassName,
  onModeChange,
  ...stationProps
}: StationPickerProps & {
  name: string
  mode: ScopeMode
  needsStations: boolean
  optionClassName: (checked: boolean) => string
  onModeChange: (mode: ScopeMode) => void
}): React.JSX.Element {
  return (
    <>
      <fieldset className="min-w-0">
        <legend className="mb-2 font-semibold">管辖范围</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {scopeOptions.map(([value, label, description]) => (
            <label key={value} className={optionClassName(mode === value)}>
              <input
                type="radio"
                name={name}
                className="mt-1 accent-[#C2410C]"
                aria-label={label}
                checked={mode === value}
                disabled={needsStations}
                onChange={() => onModeChange(value)}
              />
              <span>
                <span className="block font-semibold">{label}</span>
                <span className="text-xs text-stone-600">{description}</span>
              </span>
            </label>
          ))}
        </div>
        {needsStations && (
          <p className="mt-2 text-xs text-stone-600">站长岗位默认仅可查看所管辖站点的数据</p>
        )}
      </fieldset>
      {mode === 'stations' && <StationPicker {...stationProps} />}
    </>
  )
}

export function PasswordDelivery({
  delivery,
  onClose
}: {
  delivery: PasswordDeliveryInfo
  onClose: () => void
}): React.JSX.Element {
  const [copyStatus, setCopyStatus] = useState('')
  const loginUrl = `${window.location.origin}/orca/`
  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(
        [
          `员工姓名：${delivery.displayName}`,
          `登录网址：${loginUrl}`,
          `登录账号：${delivery.username}`,
          `初始密码：${delivery.tempPassword}`,
          '请在首次登录后更改密码。'
        ].join('\n')
      )
      setCopyStatus('已复制，可直接发送给员工')
    } catch {
      setCopyStatus('未能自动复制，请选中上方文字手动复制。')
    }
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
      <div className="rounded-2xl border border-[#FED7AA] bg-[#FFF8F4] p-4 sm:p-5">
        <p className={teamWarningClass}>
          初始密码仅显示这一次，关闭后无法再次查看，请立即复制发给员工
        </p>
        <dl className="my-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
          <dt>员工姓名</dt>
          <dd className="break-all">{delivery.displayName}</dd>
          <dt>登录网址</dt>
          <dd className="break-all">{loginUrl}</dd>
          <dt>登录账号</dt>
          <dd className="break-all">{delivery.username}</dd>
          <dt>初始密码</dt>
          <dd className="select-all break-all font-mono text-lg font-bold text-[#9A3412]">
            {delivery.tempPassword}
          </dd>
        </dl>
        <p role="status" className="text-sm text-stone-700">
          {copyStatus}
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className={teamPrimaryClass} onClick={() => void copy()}>
            一键复制登录信息发给员工
          </button>
          <button type="button" className={teamButtonClass} onClick={onClose}>
            我已保存并关闭
          </button>
        </div>
      </div>
    </div>
  )
}
