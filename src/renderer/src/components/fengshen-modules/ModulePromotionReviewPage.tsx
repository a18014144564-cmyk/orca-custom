import React from 'react'
import { ArrowLeft, CheckCircle2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { UiBossPromotionPreview, UiEmployeePrivateShell } from './types'

export type ModulePromotionReviewPageProps = {
  item?: UiEmployeePrivateShell | null
  preview: UiBossPromotionPreview | null
  loading: boolean
  promoting: boolean
  error: string | null
  onBack: () => void
  onConfirmPromote: () => Promise<void>
}

/**
 * M4: Formal document-style desensitized review page before promoting an employee module
 * into 「本公司共享」 with server-verified `previewDigest` and `reviewConfirmed: true`.
 */
export function ModulePromotionReviewPage({
  item,
  preview,
  loading,
  promoting,
  error,
  onBack,
  onConfirmPromote
}: ModulePromotionReviewPageProps): React.JSX.Element {
  const displayTitle = preview?.title ?? item?.title ?? '提拔审阅'

  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto bg-background px-4 py-5 text-foreground sm:px-6">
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
              <span>返回全员私有巡检</span>
            </Button>
            <span className="text-muted-foreground/50">|</span>
            <h1 className="truncate text-base font-bold tracking-tight">提拔审阅：{displayTitle}</h1>
          </div>
          <span className="rounded bg-[#ea580c]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[#c2410c] dark:bg-[#ea580c]/20 dark:text-[#fb923c]">
            老板专属审阅
          </span>
        </header>

        {error ? (
          <div className="rounded-lg border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {error}
          </div>
        ) : null}

        {loading || !preview ? (
          <div className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-14 text-center text-xs text-muted-foreground">
            {loading ? '正在生成脱敏预览并计算校验摘要…' : '暂无可审阅内容，请返回重试。'}
          </div>
        ) : (
          <section className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5">
            <div className="grid gap-3 border-b border-border/70 pb-4 text-xs sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground">来源成员：</span>
                <strong className="text-foreground">
                  {item?.creatorUsername || `成员 #${preview.targetUserId}`}
                  {typeof item?.runCount === 'number' ? `（自用 ${item.runCount} 次）` : ''}
                </strong>
              </div>
              <div>
                <span className="text-muted-foreground">目标位置：</span>
                <strong className="text-foreground">本公司共享（全员可用）</strong>
              </div>
              <div className="inline-flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  已自动剥离个人站点名与敏感字面量
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-muted-foreground">校验摘要：</span>
                <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-foreground">
                  {preview.previewDigest.slice(0, 12)}…
                </code>
              </div>
            </div>

            <div className="space-y-4 text-xs">
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-muted-foreground">【脱敏后标题】</p>
                <p className="text-sm font-bold text-foreground">{preview.title}</p>
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-muted-foreground">【脱敏后说明】</p>
                <p className="leading-5 text-foreground/90">
                  {preview.description?.trim() || '按当前账号所辖站点范围自动执行。'}
                </p>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-muted-foreground">
                  【脱敏后规则全文预览】（只读审阅区，请确认无私人信息残留）
                </p>
                <div className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg border border-dashed border-border bg-muted/35 p-4 font-sans text-xs leading-6 text-foreground/90">
                  {preview.skillMd?.trim() || preview.sql?.trim() || '（标准声明式模板，无额外敏感字面量）'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
              <span className="text-[11px] text-muted-foreground">
                确认时将附带预览摘要校验锁，防止审阅期间内容被变更。
              </span>
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" className="h-8 text-xs" onClick={onBack}>
                  取消返回
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={promoting}
                  className="h-8 gap-1.5 bg-[#18181b] text-xs font-semibold text-[#faf8f5] hover:bg-[#272523] dark:bg-[#ea580c] dark:text-white dark:hover:bg-[#c2410c]"
                  onClick={() => void onConfirmPromote()}
                >
                  <CheckCircle2 className="size-3.5" />
                  <span>{promoting ? '提交审阅中…' : '确认并提拔'}</span>
                </Button>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  )
}
