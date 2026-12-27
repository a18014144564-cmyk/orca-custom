import React, { useState } from 'react'
import { ArrowLeft, Check, MessageSquare, Share2, Sparkles, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { UiModuleItem, UiModuleTier } from './types'

export type ModuleDetailCreatePageProps = {
  mode: 'detail' | 'create' | 'edit'
  module?: UiModuleItem | null
  saving: boolean
  sharing: boolean
  error: string | null
  onBack: () => void
  onSavePrivate: (payload: {
    id?: string
    title: string
    description: string
    tier: UiModuleTier
    skillMd: string
  }) => Promise<void>
  onShareToCompany?: (module: UiModuleItem) => Promise<void>
  onBringToChat: (module: UiModuleItem) => void
  onStartEdit?: () => void
}

/**
 * M3: Dedicated page for viewing template/module details OR creating/editing a private template.
 */
export function ModuleDetailCreatePage({
  mode,
  module,
  saving,
  sharing,
  error,
  onBack,
  onSavePrivate,
  onShareToCompany,
  onBringToChat,
  onStartEdit
}: ModuleDetailCreatePageProps): React.JSX.Element {
  const isForm = mode === 'create' || mode === 'edit'
  const [title, setTitle] = useState(mode === 'edit' ? (module?.title ?? '') : '')
  const [description, setDescription] = useState(mode === 'edit' ? (module?.description ?? '') : '')
  const [skillMd, setSkillMd] = useState(mode === 'edit' ? (module?.skillMd ?? '') : '')
  const [localError, setLocalError] = useState<string | null>(null)

  const handleSubmit = async (event: React.FormEvent): Promise<void> => {
    event.preventDefault()
    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setLocalError('请填写模板名称。')
      return
    }
    if (!skillMd.trim()) {
      setLocalError('请填写分析步骤或关注指标说明。')
      return
    }
    setLocalError(null)
    await onSavePrivate({
      ...(mode === 'edit' && module?.id ? { id: module.id } : {}),
      title: cleanTitle,
      description: description.trim(),
      tier: 'skill',
      skillMd: skillMd.trim()
    })
  }

  const displayError = localError || error

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-white px-4 py-5 text-[#0D0D0D] sm:px-6">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 px-2.5 text-xs font-medium"
              onClick={onBack}
            >
              <ArrowLeft className="size-3.5" />
              <span>返回模板广场</span>
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <h1 className="truncate text-base font-bold tracking-tight">
              {mode === 'create'
                ? '新建私有模板'
                : mode === 'edit'
                  ? `编辑：${module?.title ?? '私有模板'}`
                  : (module?.title ?? '模板详情')}
            </h1>
            {!isForm && module ? (
              <span className="rounded bg-[#ea580c]/12 px-2 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
                {module.scope === 'official'
                  ? '观澜官方精选'
                  : module.scope === 'company'
                    ? '本公司共享'
                    : '我的私有'}
              </span>
            ) : null}
          </div>
        </header>

        {displayError ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {displayError}
          </div>
        ) : null}

        {isForm ? (
          <form
            onSubmit={(event) => void handleSubmit(event)}
            className="flex flex-col gap-4 rounded-xl border border-border bg-card p-5"
          >
            <div className="space-y-1.5">
              <Label htmlFor="mod-tpl-title" className="text-xs font-semibold">
                模板名称
              </Label>
              <Input
                id="mod-tpl-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="例如：骑手早高峰出勤预警模板"
                className="h-9 text-xs"
                disabled={saving}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mod-tpl-desc" className="text-xs font-semibold">
                适用场景说明
              </Label>
              <Input
                id="mod-tpl-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="简要说明什么时候打开这个模板使用"
                className="h-9 text-xs"
                disabled={saving}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="mod-tpl-body" className="text-xs font-semibold">
                分析步骤与关注口径
              </Label>
              <textarea
                id="mod-tpl-body"
                value={skillMd}
                onChange={(e) => setSkillMd(e.target.value)}
                rows={7}
                disabled={saving}
                placeholder={
                  '1. 汇总所辖商圈片近 7 日完单与准时率波动；\n2. 标出异常站队并拆解出勤缺口；\n3. 输出可执行的调配与跟进建议。'
                }
                className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-xs leading-6 outline-none focus-visible:ring-2 focus-visible:ring-[#ea580c]/30"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3.5">
              <span className="text-[11px] text-muted-foreground">
                保存后归入「我的私有」，仅本人可见，后续可随时脱敏分享至本公司共享。
              </span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  onClick={onBack}
                >
                  取消返回
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={saving}
                  className="h-8 gap-1.5 bg-[#18181b] text-xs text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
                >
                  <Check className="size-3.5" />
                  <span>{saving ? '保存中…' : '保存私有模板'}</span>
                </Button>
              </div>
            </div>
          </form>
        ) : module ? (
          <article className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border/70 pb-4">
              <div className="space-y-1.5">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#c2410c] dark:text-[#fb923c]">
                  {module.tier === 'zero_token' ? (
                    <>
                      <Zap className="size-3.5" />
                      <span>即时报表</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="size-3.5" />
                      <span>分析模板</span>
                    </>
                  )}
                </span>
                <h2 className="text-lg font-bold tracking-tight">{module.title}</h2>
                {module.description ? (
                  <p className="text-xs leading-5 text-muted-foreground">{module.description}</p>
                ) : null}
              </div>
              <span className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-muted-foreground">
                已使用 {module.runCount} 次
              </span>
            </div>

            <div className="space-y-2">
              <h3 className="text-xs font-semibold text-foreground">分析步骤与规则说明</h3>
              <div className="whitespace-pre-wrap rounded-lg border border-dashed border-border bg-muted/35 p-4 text-xs leading-6 text-foreground/90">
                {module.skillMd?.trim()
                  ? module.skillMd.trim()
                  : module.description?.trim() ||
                    '带入参谋对话后，将按您所辖商圈与站点范围自动展开分析。'}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-4">
              <div className="flex flex-wrap items-center gap-2">
                {module.scope === 'private' && onShareToCompany ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                    disabled={sharing}
                    onClick={() => void onShareToCompany(module)}
                  >
                    <Share2 className="size-3.5" />
                    <span>{sharing ? '脱敏分享中…' : '分享至本公司共享'}</span>
                  </Button>
                ) : null}
                {module.scope === 'private' && module.tier === 'skill' && onStartEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs"
                    onClick={onStartEdit}
                  >
                    编辑模板
                  </Button>
                ) : null}
              </div>

              <Button
                type="button"
                size="sm"
                className="h-8 gap-1.5 bg-[#ea580c] text-xs font-semibold text-white hover:bg-[#c2410c]"
                onClick={() => onBringToChat(module)}
              >
                <MessageSquare className="size-3.5" />
                <span>一键带入参谋对话</span>
              </Button>
            </div>
          </article>
        ) : null}
      </div>
    </div>
  )
}
