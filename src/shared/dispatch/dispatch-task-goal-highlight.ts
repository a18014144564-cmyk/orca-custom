export type TaskGoalSegment = {
  kind: 'goal' | 'text'
  text: string
}

const TASK_GOAL_LINE_RE =
  /^\s*(?:\*{1,2})?(【(?:任务目标|目标|[^】\r\n]{2,36})】.*|\d+[.、]\s*\*\*[^*\r\n]{2,60}\*\*[：:]?\s*)$/

/** Splits prompt text into highlighted goal/heading lines and normal markdown segments (skipping code fences). */
export function splitTaskGoalSegments(input: string): TaskGoalSegment[] {
  if (!input.includes('【') && !input.includes('**')) {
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
 * Trusted-Types-safe yellow+bold heading/goal highlighter for Gemini WebView (Desktop, iOS WKWebView, Android).
 * Only touches settled text nodes (never while streaming), preserves exact `textContent` for Copy / Dispatch.
 */
export function buildGeminiTaskGoalHighlightJsSnippet(): string {
  return `
  const GOAL_HL_CLASS = 'orca-goal-hl';
  const CODE_GOAL_RE = /(?:^|\\n)([\\t ]*(?:【[^】\\n]{2,36}】[^\\n]*|\\d+[.、]\\s*\\*\\*[^*\\n]{2,60}\\*\\*[^\\n]*|#{1,3}\\s+[^\\n]{2,80}))/g;
  const PROSE_GOAL_RE = /(【(?:任务目标|目标)】[^\\n]*)/g;

  function highlightTextNode(node, isCode) {
    const val = node.nodeValue;
    if (!val || (!val.includes('【') && !(isCode && (val.includes('**') || val.includes('#'))))) {
      return;
    }
    const re = isCode ? CODE_GOAL_RE : PROSE_GOAL_RE;
    re.lastIndex = 0;
    const ranges = [];
    let m;
    while ((m = re.exec(val)) !== null) {
      const full = m[0];
      const cap = m[1];
      if (!cap || !cap.trim()) continue;
      const start = m.index + full.indexOf(cap);
      const end = start + cap.length;
      if (end > start) ranges.push([start, end]);
    }
    if (ranges.length === 0) return;
    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (let i = 0; i < ranges.length; i++) {
      const start = ranges[i][0];
      const end = ranges[i][1];
      if (start > cursor) {
        frag.appendChild(document.createTextNode(val.slice(cursor, start)));
      }
      const span = document.createElement('span');
      span.className = GOAL_HL_CLASS;
      span.textContent = val.slice(start, end);
      frag.appendChild(span);
      cursor = end;
    }
    if (cursor < val.length) {
      frag.appendChild(document.createTextNode(val.slice(cursor)));
    }
    try {
      node.parentNode && node.parentNode.replaceChild(frag, node);
    } catch {}
  }

  function syncTaskGoalHighlights(isGenerating) {
    const models = document.querySelectorAll('model-response, [data-message-author-role="model"]');
    const users = document.querySelectorAll('user-query, [data-message-author-role="user"]');
    const roots = [];
    models.forEach((node, idx) => {
      if (!(isGenerating && idx === models.length - 1)) roots.push(node);
    });
    users.forEach((node) => roots.push(node));
    roots.forEach((root) => {
      const textNodes = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let cur;
      while ((cur = walker.nextNode())) {
        const parent = cur.parentElement;
        if (!parent || parent.closest('.' + GOAL_HL_CLASS + ', button, message-actions, script, style, textarea')) {
          continue;
        }
        const val = cur.nodeValue;
        if (!val) continue;
        const isCode = Boolean(parent.closest('code-block, pre, code'));
        if (val.includes('【') || (isCode && (val.includes('**') || val.includes('#')))) {
          textNodes.push([cur, isCode]);
        }
      }
      for (let i = 0; i < textNodes.length; i++) {
        highlightTextNode(textNodes[i][0], textNodes[i][1]);
      }
    });
  }`
}
