import React, { Suspense } from 'react'
import { lazyWithRetry } from '@/app-shell/startup/lazy-with-retry'

const LazyCommentMermaidBlock = lazyWithRetry(() => import('./CommentMermaidBlock'), {
  reloadKey: 'comment-mermaid-block'
})

export function isMermaidFence(className: string | undefined): boolean {
  return /\blanguage-mermaid\b/.test(className ?? '')
}

export function renderMermaidFence(
  children: React.ReactNode,
  className?: string,
  pendingContent?: React.ReactNode,
  renderEnabled = true,
  drawnSource?: React.ReactNode
): React.JSX.Element {
  const content = String(children).trimEnd()
  return (
    <Suspense fallback={<pre className={className}>{content}</pre>}>
      <LazyCommentMermaidBlock
        content={content}
        className={className}
        pendingContent={pendingContent}
        renderEnabled={renderEnabled}
        drawnSource={drawnSource}
      />
    </Suspense>
  )
}

// Diagrams render divs, invalid inside pre; detect the unrendered code child’s fence class and unwrap.
export function isMermaidPre(children: React.ReactNode): boolean {
  const child = React.Children.toArray(children)[0]
  if (!React.isValidElement(child)) {
    return false
  }
  const className = (child.props as { className?: string } | null)?.className
  return isMermaidFence(className)
}
