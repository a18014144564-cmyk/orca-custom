import { useEffect, useRef } from 'react'
import { Check, ChevronDown, Compass, Sparkles, Zap } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/class-names'
import { GuanlanSealLogo } from './GuanlanBrand'
import type { GuanlanModelTierValue } from './managed-chat-store'

export const tiers = [
  {
    value: 'tenant/guanlan-simple',
    name: '简单',
    tag: '响应最快',
    description: '日常查数、快速汇总与简单问答',
    Icon: Zap
  },
  {
    value: 'tenant/guanlan-pro',
    name: '高级',
    tag: '均衡推荐',
    description: '盈亏归因、多表对比与常规经营分析',
    Icon: Compass
  },
  {
    value: 'tenant/guanlan-ultra',
    name: '旗舰',
    tag: '深度推理',
    description: '复杂经营诊断、策略推演与深度方案',
    Icon: Sparkles
  }
] as const

type Tier = (typeof tiers)[number]
export type Choice = { value: string; label?: unknown }
export const noChoices: readonly Choice[] = []
const pickerTitle = '选择参谋模式'

export function matchTier(input: unknown): Tier | undefined {
  const value = typeof input === 'string' ? input.normalize('NFKC').trim().toLowerCase() : undefined
  return tiers.find(
    (tier) =>
      value === tier.value ||
      value === tier.value.slice('tenant/'.length) ||
      value === tier.name ||
      value === `观澜/${tier.name}` ||
      value === `观澜 · ${tier.name}` ||
      (tier.value === 'tenant/guanlan-ultra' &&
        (value === '超级' || value === '观澜/超级' || value === '观澜 · 超级'))
  )
}

export function choiceTier(choice: Choice): Tier | undefined {
  return matchTier(choice.value) ?? matchTier(choice.label)
}

export function resolveGuanlanTierFromOption(
  currentValue: string | null | undefined,
  choices: readonly Choice[]
): GuanlanModelTierValue {
  const currentChoice = choices.find((choice) => choice.value === currentValue)
  return (matchTier(currentValue) ?? (currentChoice && choiceTier(currentChoice)) ?? tiers[0]).value
}

export type GuanlanModelTierFocusReturn = {
  triggerRef: React.RefObject<HTMLButtonElement | null>
  onInteractOutside?: (event: Event) => void
  onCloseAutoFocus?: (event: Event) => void
}

type PickerProps = {
  value: GuanlanModelTierValue
  open: boolean
  disabled?: boolean
  onOpenChange: (open: boolean) => void
  onSelect: (value: GuanlanModelTierValue) => void
}

export function GuanlanModelTierPicker({
  focusReturn,
  ...props
}: PickerProps & {
  focusReturn?: GuanlanModelTierFocusReturn
}): React.JSX.Element {
  const { value, open, disabled, onOpenChange, onSelect } = props
  const active = tiers.find((tier) => tier.value === value) ?? tiers[0]
  const localTriggerRef = useRef<HTMLButtonElement>(null)
  const triggerRef = focusReturn?.triggerRef ?? localTriggerRef
  const contentRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    const dismissOnOutsidePointerDown = (event: PointerEvent): void => {
      const { target } = event
      if (
        target instanceof Node &&
        !triggerRef.current?.contains(target) &&
        !contentRef.current?.contains(target)
      ) {
        onOpenChange(false)
      }
    }
    document.addEventListener('pointerdown', dismissOnOutsidePointerDown, true)
    return () => document.removeEventListener('pointerdown', dismissOnOutsidePointerDown, true)
  }, [open, onOpenChange, triggerRef])

  return (
    <Popover open={open} onOpenChange={(next) => onOpenChange(next && !disabled)}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          disabled={disabled}
          aria-label={pickerTitle}
          title={pickerTitle}
          aria-haspopup="menu"
          className="inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-black/[0.1] bg-white px-2.5 text-xs font-medium text-[#0D0D0D] transition-colors hover:bg-black/[0.04] disabled:cursor-not-allowed disabled:opacity-50"
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' && !disabled) {
              event.preventDefault()
              onOpenChange(true)
            }
          }}
        >
          <GuanlanSealLogo size={16} />
          观澜 · {active.name}
          <ChevronDown className="size-3.5 text-[#666666]" aria-hidden />
        </button>
      </PopoverTrigger>
      <PopoverContent
        ref={contentRef}
        role="menu"
        aria-label={pickerTitle}
        align="end"
        side="top"
        collisionPadding={8}
        className="w-[276px] max-w-[calc(100vw-2rem)] rounded-2xl border border-black/[0.08] bg-white p-2 shadow-[0_8px_28px_rgba(0,0,0,0.08)]"
        onInteractOutside={focusReturn?.onInteractOutside}
        onCloseAutoFocus={focusReturn?.onCloseAutoFocus}
        onKeyDown={(event) => {
          const { key, currentTarget } = event
          if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') {
            return
          }
          const items = [
            ...currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
          ]
          const current = items.indexOf(document.activeElement as HTMLButtonElement)
          const last = items.length - 1
          const next =
            key === 'Home'
              ? 0
              : key === 'End'
                ? last
                : key === 'ArrowDown'
                  ? current >= last
                    ? 0
                    : current + 1
                  : current <= 0
                    ? last
                    : current - 1
          event.preventDefault()
          items[next]?.focus()
        }}
      >
        <p className="px-2.5 pt-1 pb-1.5 text-[11px] font-medium text-[#8E8E8E]">{pickerTitle}</p>
        {tiers.map(({ value: tierValue, name, tag, description, Icon }) => {
          const selected = value === tierValue
          const warm = tierValue !== 'tenant/guanlan-pro'
          return (
            <button
              key={tierValue}
              type="button"
              role="menuitemradio"
              aria-checked={selected}
              className={cn(
                'flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors',
                selected ? 'bg-[#FFF8F4]' : 'hover:bg-black/[0.035]'
              )}
              onClick={() => {
                onSelect(tierValue)
                onOpenChange(false)
              }}
            >
              <span className="flex size-7 shrink-0 items-center justify-center">
                <Icon
                  className={cn('size-4', warm ? 'text-[#EA580C]' : 'text-[#555555]')}
                  aria-hidden
                />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span className="text-[13px] font-semibold text-[#0D0D0D]">{name}</span>
                  <span
                    className={cn(
                      'rounded-full px-1.5 py-0.5 text-[10.5px]',
                      warm ? 'bg-[#FFF0E8] text-[#B7440B]' : 'bg-[#F4F4F4] text-[#555555]'
                    )}
                  >
                    {tag}
                  </span>
                </span>
                <span className="block text-[11.5px] leading-4 text-[#666666]">{description}</span>
              </span>
              {selected && <Check className="size-4 shrink-0 text-[#EA580C]" aria-hidden />}
            </button>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}
