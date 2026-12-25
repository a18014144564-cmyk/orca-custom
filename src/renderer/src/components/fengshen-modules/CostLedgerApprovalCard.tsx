import React, { useState } from 'react'
import { CheckCircle2, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { sanitizeUiErrorMessage } from './types'

export type CostLedgerDraftItem = {
  category: string
  amount: number
}

export type CostLedgerApprovalProps = {
  billMonth: string
  scopeKey: string
  expectedVersion: number
  items: CostLedgerDraftItem[]
  onCommit: (payload: {
    userConfirmed: true
    billMonth: string
    scopeKey: string
    entryStatus: 'official' | 'provisional'
    expectedVersion: number
    auditNote: string
    items: CostLedgerDraftItem[]
  }) => Promise<void>
}

/**
 * Explicit user-confirmation card for controlled read/write separation of offline cost ledger.
 * AI never writes directly to PG; commit only executes after clicking 「批准入账」.
 */
export function CostLedgerApprovalCard({
  billMonth,
  scopeKey,
  expectedVersion,
  items,
  onCommit
}: CostLedgerApprovalProps): React.JSX.Element {
  const [entryStatus, setEntryStatus] = useState<'official' | 'provisional'>('provisional')
  const [auditNote, setAuditNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const totalAmount = items.reduce((acc, item) => acc + item.amount, 0)

  const handleApprove = async (): Promise<void> => {
    if (!auditNote.trim()) {
      setError('请填写简短的入账或改口留痕说明。')
      return
    }
    setError(null)
    setSubmitting(true)
    try {
      await onCommit({
        userConfirmed: true,
        billMonth,
        scopeKey,
        entryStatus,
        expectedVersion,
        auditNote: auditNote.trim(),
        items
      })
      setDone(true)
    } catch (err) {
      setError(sanitizeUiErrorMessage(err, '入账暂未成功，请刷新最新版本号后重试。'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="rounded-xl border border-border bg-card p-4 shadow-xs space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-foreground" />
          <h3 className="text-sm font-semibold text-foreground">线下成本确认卡</h3>
        </div>
        <span className="text-xs text-muted-foreground">
          {billMonth} · 版本 v{expectedVersion}
        </span>
      </div>

      <div className="divide-y divide-border/70 rounded-lg border border-border/80 bg-background text-xs">
        {items.map((item, idx) => (
          <div key={idx} className="flex items-center justify-between px-3 py-2">
            <span className="text-muted-foreground">{item.category}</span>
            <span className="font-medium tabular-nums">¥{item.amount.toLocaleString('zh-CN')}</span>
          </div>
        ))}
        <div className="flex items-center justify-between bg-muted/30 px-3 py-2 font-semibold">
          <span>合计</span>
          <span className="tabular-nums">¥{totalAmount.toLocaleString('zh-CN')}</span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label className="text-xs">入账标记</Label>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={entryStatus === 'provisional' ? 'default' : 'outline'}
              onClick={() => setEntryStatus('provisional')}
              disabled={submitting || done}
              className="flex-1 text-xs"
            >
              暂定
            </Button>
            <Button
              type="button"
              size="sm"
              variant={entryStatus === 'official' ? 'default' : 'outline'}
              onClick={() => setEntryStatus('official')}
              disabled={submitting || done}
              className="flex-1 text-xs"
            >
              正式
            </Button>
          </div>
        </div>

        <div className="space-y-1">
          <Label htmlFor="cost-audit-note" className="text-xs">
            改口 / 入账留痕说明
          </Label>
          <Input
            id="cost-audit-note"
            value={auditNote}
            onChange={(e) => setAuditNote(e.target.value)}
            placeholder="例如：核对12月房租发票后正式入账"
            disabled={submitting || done}
            className="h-8 text-xs"
          />
        </div>
      </div>

      {error ? (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-1.5 text-xs text-destructive">
          {error}
        </div>
      ) : null}

      {done ? (
        <div className="flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="size-4" />
          <span>已通过受控写库桥接完成留痕入账。</span>
        </div>
      ) : (
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={() => void handleApprove()} disabled={submitting}>
            {submitting ? '正在校验入账…' : '批准入账'}
          </Button>
        </div>
      )}
    </div>
  )
}
