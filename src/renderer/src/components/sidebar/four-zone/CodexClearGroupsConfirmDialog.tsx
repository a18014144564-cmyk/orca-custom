import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'

export function CodexClearGroupsConfirmDialog({
  open,
  onCancel,
  onConfirm
}: {
  open: boolean
  onCancel: () => void
  onConfirm: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>
            {t('fourZone.ungroupAllProjectsTitle', 'Ungroup all projects?')}
          </DialogTitle>
          <DialogDescription>
            {t(
              'fourZone.ungroupAllProjectsOnThisHostProjectsAnd',
              'Ungroup all projects on this host? Projects and task windows will be kept at the top level.'
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onCancel}>
            {t('common.cancel', 'Cancel')}
          </Button>
          <Button variant="destructive" size="sm" onClick={onConfirm}>
            {t('fourZone.ungroup', 'Ungroup')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
