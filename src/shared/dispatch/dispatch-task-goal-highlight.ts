export type TaskGoalSegment = {
  kind: 'goal' | 'text'
  text: string
}

const TASK_GOAL_LINE_RE = /^\s*(?:\*{1,2})?(【(?:任务目标|目标)】.*)$/

/** Splits prompt text into highlighted `【任务目标】` lines and normal markdown segments (skipping code fences). */
export function splitTaskGoalSegments(input: string): TaskGoalSegment[] {
  if (!input.includes('【任务目标】') && !input.includes('【目标】')) {
    return [{ kind: 'text', text: input }]
  }
  const lines = input.split(/\r?\n/)
  const segments: TaskGoalSegment[] = []
  let buffer: string[] = []
  let inFence = false

  const flushBuffer = () => {
    if (buffer.length > 0) {
      segments.push({ kind: 'text', text: buffer.join('\n') })
      buffer = []
    }
  }

  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      buffer.push(line)
      continue
    }
    if (!inFence) {
      const match = TASK_GOAL_LINE_RE.exec(line)
      if (match) {
        flushBuffer()
        const cleaned = match[1]!.replace(/\*{1,2}$/, '').trim()
        segments.push({ kind: 'goal', text: cleaned })
        continue
      }
    }
    buffer.push(line)
  }
  flushBuffer()
  return segments.length > 0 ? segments : [{ kind: 'text', text: input }]
}

/**
 * DOM-safe CSS Custom Highlight API snippet for Gemini WebView.
 * Highlights every `【任务目标】...` / `【目标】...` line inside both normal bubbles and black code blocks
 * without mutating Angular's live DOM tree.
 */
export function buildGeminiTaskGoalHighlightJsSnippet(): string {
  return `
  let lastGoalHighlightSig = '';
  function syncTaskGoalHighlights() {
    if (typeof CSS === 'undefined' || !CSS.highlights || typeof Highlight === 'undefined') return;
    const roots = document.querySelectorAll('model-response, [data-message-author-role="model"], user-query, [data-message-author-role="user"]');
    let sig = String(roots.length);
    for (let i = 0; i < roots.length; i++) {
      sig += ':' + (roots[i].textContent || '').length;
    }
    if (sig === lastGoalHighlightSig) return;
    lastGoalHighlightSig = sig;
    const proseRanges = [];
    const codeRanges = [];
    const MARKERS = ['【任务目标】', '【目标】'];
    roots.forEach((root) => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const val = node.nodeValue;
        if (!val) continue;
        let idx = -1;
        for (let m = 0; m < MARKERS.length; m++) {
          const found = val.indexOf(MARKERS[m]);
          if (found !== -1 && (idx === -1 || found < idx)) idx = found;
        }
        if (idx === -1) continue;
        const nl = val.indexOf('\\n', idx);
        const range = document.createRange();
        try {
          range.setStart(node, idx);
          range.setEnd(node, nl === -1 ? val.length : nl);
        } catch {
          continue;
        }
        const parent = node.parentElement;
        if (parent && parent.closest('code-block, pre, code')) {
          codeRanges.push(range);
        } else {
          proseRanges.push(range);
        }
      }
    });
    if (proseRanges.length > 0) {
      CSS.highlights.set('orca-task-goal', new Highlight(...proseRanges));
    } else {
      CSS.highlights.delete('orca-task-goal');
    }
    if (codeRanges.length > 0) {
      CSS.highlights.set('orca-task-goal-code', new Highlight(...codeRanges));
    } else {
      CSS.highlights.delete('orca-task-goal-code');
    }
  }`
}
