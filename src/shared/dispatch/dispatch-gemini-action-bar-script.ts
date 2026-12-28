import { buildGeminiTaskGoalHighlightJsSnippet } from './dispatch-task-goal-highlight'

/**
 * Trusted-Types-safe monochrome icon action overlay for Gemini WebView injection.
 * Renders all buttons in a detached fixed overlay directly under documentElement (outside <body>)
 * so Angular's live DOM inside <chat-app>, <model-response>, <message-actions>, and <code-block>
 * is NEVER mutated.
 */
export function buildDispatchActionBarJsSnippet(): string {
  return `
  const STYLE_ATTR = 'data-orca-dispatch-style';
  const CODE_MARK = 'data-orca-dispatch-code-bar';
  const OVERLAY_ID = 'orca-dispatch-overlay-root';
  const GENERATING_SELECTOR =
    'button[aria-label*="停止"], button[aria-label*="中断"], button[aria-label*="Stop" i], button[aria-label*="取消"], button[mattooltip*="停止"], button[mattooltip*="Stop" i], button.stop-button, .stop-button, button[data-test-id*="stop" i], mat-icon[fonticon="stop"], mat-icon[data-mat-icon-name="stop"], .stop-icon, [data-is-streaming="true"], .response-streaming, bard-avatar.is-thinking';
  const ACTIONS_SELECTOR =
    'message-actions .buttons-container-v2, message-actions .actions-container-v2, message-actions > div';
  const STRIP_SELECTOR =
    '[' + MARK + '], [' + CODE_MARK + '], message-actions, model-thoughts, .response-container-header, .code-block-decoration, .cdk-visually-hidden, .sr-only';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function ensureStyle() {
    if (document.querySelector('style[' + STYLE_ATTR + ']')) return;
    const style = document.createElement('style');
    style.setAttribute(STYLE_ATTR, '1');
    style.textContent = [
      '#' + OVERLAY_ID + '{position:fixed;inset:0;pointer-events:none;z-index:40;overflow:hidden;}',
      '.orca-dispatch-bar{position:fixed;top:0;left:0;pointer-events:auto;display:inline-flex;align-items:center;gap:2px;will-change:transform;color:#3f3f46;}',
      'body.dark-theme ~ #' + OVERLAY_ID + ' .orca-dispatch-bar{color:#e4e4e7;}',
      '.orca-dispatch-bar[data-code-block="1"]{color:#f4f4f5;}',
      '.orca-dispatch-bar[data-code-block="1"] .orca-dispatch-icon-btn{opacity:0.86;width:26px;height:26px;}',
      '.orca-dispatch-sep{width:1px;height:14px;background:currentColor;opacity:0.22;margin:0 4px;pointer-events:none;}',
      '.orca-dispatch-icon-btn{position:relative;appearance:none;border:none;background:transparent;color:inherit;opacity:0.68;width:28px;height:28px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:opacity .15s ease,background-color .15s ease,transform .1s ease;}',
      '.orca-dispatch-icon-btn:hover,.orca-dispatch-icon-btn:focus-visible{opacity:1;background:rgba(128,128,128,0.18);outline:none;}',
      '.orca-dispatch-icon-btn:active{transform:scale(0.94);}',
      '@media (hover: hover){',
      '.orca-dispatch-icon-btn[data-orca-tip]::after{content:attr(data-orca-tip);position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);padding:3px 7px;border-radius:5px;background:rgba(24,24,27,0.92);color:#fafafa;font:500 11px/1.3 system-ui,-apple-system,"PingFang SC",sans-serif;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s ease;z-index:9999;}',
      '.orca-dispatch-icon-btn[data-orca-tip]:hover::after{opacity:1;}',
      '}',
      '.orca-goal-hl{color:#b45309!important;font-weight:700!important;}',
      'body.dark-theme .orca-goal-hl,[data-theme="dark"] .orca-goal-hl{color:#fbbf24!important;font-weight:700!important;}',
      '@media (prefers-color-scheme: dark){.orca-goal-hl{color:#fbbf24!important;font-weight:700!important;}}',
      'code-block .orca-goal-hl,pre .orca-goal-hl,code .orca-goal-hl{color:#fbbf24!important;font-weight:700!important;background:rgba(251,191,36,0.14);border-radius:3px;padding:0 2px;}',
      '.orca-sent-pill{position:fixed;top:0;left:0;pointer-events:auto;cursor:pointer;user-select:none;white-space:nowrap;display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font:500 10px/1.35 system-ui,-apple-system,"PingFang SC",sans-serif;background:#ecfdf5;color:#059669;border:1px solid rgba(16,185,129,0.36);will-change:transform;transition:background-color .15s ease;}',
      '.orca-sent-pill:hover{background:#d1fae5;}',
      'body.dark-theme ~ #' + OVERLAY_ID + ' .orca-sent-pill{background:#0c261d;color:#34d399;border-color:rgba(52,211,153,0.42);}',
      '@media (prefers-color-scheme: dark){#' + OVERLAY_ID + ' .orca-sent-pill{background:#0c261d;color:#34d399;border-color:rgba(52,211,153,0.42);}}',
      '.orca-sent-pill[data-code-block="1"]{background:#0c261d;color:#34d399;border-color:rgba(52,211,153,0.42);}',
      'code-block.orca-code-collapsed,.orca-code-collapsed{display:block!important;min-height:40px!important;max-height:48px!important;overflow:hidden!important;border-radius:10px!important;border:1px solid rgba(52,211,153,0.34)!important;background:rgba(16,185,129,0.08)!important;cursor:pointer!important;}',
      '.orca-code-collapsed .code-block-decoration{padding-right:138px!important;box-sizing:border-box!important;background:transparent!important;}',
      '.orca-code-collapsed pre,.orca-code-collapsed .code-container{display:none!important;}',
      '.orca-code-collapsed .code-block-decoration .buttons,.orca-code-collapsed .code-block-decoration button{opacity:0!important;pointer-events:none!important;}',
      '.orca-reply-collapsed{display:block!important;box-sizing:border-box!important;height:42px!important;max-height:42px!important;overflow:hidden!important;padding:8px 138px 8px 12px!important;border-radius:10px!important;border:1px solid rgba(16,185,129,0.28)!important;background:rgba(16,185,129,0.08)!important;cursor:pointer!important;}',
      '.orca-reply-collapsed *{max-width:100%!important;overflow:hidden!important;text-overflow:ellipsis!important;}',
      '.orca-reply-collapsed message-actions,.orca-reply-collapsed .response-container-header{display:none!important;}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
  }

  function ensureOverlayRoot() {
    let root = document.getElementById(OVERLAY_ID);
    if (!root) {
      root = document.createElement('div');
      root.id = OVERLAY_ID;
      document.documentElement.appendChild(root);
    }
    return root;
  }

  function makeSvg(shapes) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', '15');
    svg.setAttribute('height', '15');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    shapes.forEach((shape) => {
      const el = document.createElementNS(SVG_NS, shape[0]);
      Object.keys(shape[1]).forEach((key) => el.setAttribute(key, shape[1][key]));
      svg.appendChild(el);
    });
    return svg;
  }

  function extractText(container) {
    const target =
      container.querySelector('message-content .markdown, .markdown, message-content') || container;
    const clone = target.cloneNode(true);
    clone.querySelectorAll(STRIP_SELECTOR).forEach((el) => el.remove());
    return (clone.innerText || clone.textContent || '').trim();
  }

  function extractCodeBlockText(block) {
    const target = block.querySelector('pre code, code, pre') || block;
    return (target.textContent || target.innerText || '').trim();
  }

  const SEND_SHAPES = [
    ['polyline', { points: '15 17 20 12 15 7' }],
    ['path', { d: 'M4 18v-2a4 4 0 0 1 4-4h12' }]
  ];
  const NEW_TAB_SHAPES = [
    ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
    ['path', { d: 'M12 7v6' }],
    ['path', { d: 'M9 10h6' }]
  ];

  function makeIconBtn(tip, action, shapes, getText) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'orca-dispatch-icon-btn';
    btn.setAttribute('data-orca-tip', tip);
    btn.setAttribute('aria-label', tip);
    btn.appendChild(makeSvg(shapes));
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = getText();
      if (text) send({ token: TOKEN, action, text });
    });
    return btn;
  }

  const responseBars = new WeakMap();
  const codeBars = new WeakMap();
  const sentPills = new WeakMap();
  const activeBarEls = new Set();
  const barTargets = new WeakMap();
  const SENT_STORAGE_KEY = '__orca_dispatch_sent_v1';
  const sentSigs = new Set();
  const userExpandedSigs = new Set();

  function toggleSentCollapse(sig) {
    if (!sig) return;
    if (userExpandedSigs.has(sig)) userExpandedSigs.delete(sig);
    else userExpandedSigs.add(sig);
    if (typeof syncOverlay === 'function') syncOverlay();
  }

  function bindCollapsedClick(node, cls, getSig) {
    if (node.__orcaCollapseBound) return;
    node.__orcaCollapseBound = true;
    node.addEventListener('click', (e) => {
      if (!node.classList.contains(cls)) return;
      e.preventDefault();
      e.stopPropagation();
      toggleSentCollapse(getSig());
    }, true);
  }

  function orcaFp(raw) {
    const normalized = String(raw || '').replace(/\\s+/g, ' ').trim();
    if (!normalized) return '';
    let hash = 0x811c9dc5;
    for (let i = 0; i < normalized.length; i++) {
      hash ^= normalized.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193);
    }
    return (hash >>> 0).toString(36);
  }

  try {
    const saved = JSON.parse(localStorage.getItem(SENT_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) saved.forEach((s) => typeof s === 'string' && s && sentSigs.add(s));
  } catch {}

  window.__orcaDispatchMarkSent = function(sig) {
    if (!sig) return;
    sentSigs.add(sig);
    userExpandedSigs.delete(sig);
    while (sentSigs.size > 120) {
      const first = sentSigs.values().next().value;
      if (first) sentSigs.delete(first); else break;
    }
    try { localStorage.setItem(SENT_STORAGE_KEY, JSON.stringify(Array.from(sentSigs))); } catch {}
    if (typeof syncOverlay === 'function') syncOverlay();
  };

  function getOrCreateSentPill(targetNode, isCode, sig, isCollapsed) {
    let pill = sentPills.get(targetNode);
    if (!pill) {
      pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'orca-sent-pill';
      if (isCode) pill.setAttribute('data-code-block', '1');
      pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        toggleSentCollapse(pill.getAttribute('data-sig') || '');
      });
      sentPills.set(targetNode, pill);
      barTargets.set(pill, targetNode);
      ensureOverlayRoot().appendChild(pill);
    }
    pill.setAttribute('data-sig', sig || '');
    pill.textContent = isCollapsed ? '✓ 已发 Orca · 展开 ▾' : '✓ 已发 Orca · 收起 ▴';
    return pill;
  }

  function getOrCreateResponseBar(modelNode) {
    let bar = responseBars.get(modelNode);
    if (!bar) {
      bar = document.createElement('span');
      bar.setAttribute(MARK, '1');
      bar.className = 'orca-dispatch-bar';
      const sep = document.createElement('span');
      sep.className = 'orca-dispatch-sep';
      sep.setAttribute('aria-hidden', 'true');
      bar.appendChild(sep);
      bar.appendChild(makeIconBtn('发给绑定窗口', 'send-bound', SEND_SHAPES, () => extractText(modelNode)));
      bar.appendChild(makeIconBtn('新开聊天窗口派发', 'new-tab', NEW_TAB_SHAPES, () => extractText(modelNode)));
      responseBars.set(modelNode, bar);
      barTargets.set(bar, modelNode);
      ensureOverlayRoot().appendChild(bar);
    }
    return bar;
  }

  function getOrCreateCodeBar(block) {
    let bar = codeBars.get(block);
    if (!bar) {
      bar = document.createElement('span');
      bar.setAttribute(CODE_MARK, '1');
      bar.setAttribute('data-code-block', '1');
      bar.className = 'orca-dispatch-bar';
      bar.appendChild(makeIconBtn('发送代码块到绑定窗口', 'send-bound', SEND_SHAPES, () => extractCodeBlockText(block)));
      bar.appendChild(makeIconBtn('新开聊天窗口发送代码块', 'new-tab', NEW_TAB_SHAPES, () => extractCodeBlockText(block)));
      codeBars.set(block, bar);
      barTargets.set(bar, block);
      ensureOverlayRoot().appendChild(bar);
    }
    return bar;
  }

  function placeBar(bar, left, top, minTop, maxBottom) {
    if (top < minTop || top + 28 > maxBottom) {
      bar.style.display = 'none';
      return;
    }
    bar.style.display = 'inline-flex';
    bar.style.transform = 'translate3d(' + Math.round(left) + 'px,' + Math.round(top) + 'px,0)';
    activeBarEls.add(bar);
  }

  function placeSentPill(pill, boxRect, minTop, maxBottom, vCenter, minLeft) {
    const pw = pill.offsetWidth || 118;
    const ph = pill.offsetHeight || 22;
    const maxRight = Math.min(window.innerWidth - 8, boxRect.right - 8);
    const left = Math.max(minLeft || 8, maxRight - pw);
    const top = vCenter ? boxRect.top + (boxRect.height - ph) / 2 : boxRect.bottom - ph - 6;
    placeBar(pill, left, top, minTop, maxBottom);
  }

  function attachCodeBlockBars(modelNode, minTop, maxBottom) {
    const blocks = modelNode.querySelectorAll('code-block');
    blocks.forEach((block) => {
      const header = block.querySelector('.code-block-decoration');
      if (!header) return;
      const codeSig = sentSigs.size > 0 ? orcaFp(extractCodeBlockText(block)) : '';
      const isSent = Boolean(codeSig && sentSigs.has(codeSig));
      const isCollapsed = isSent && !userExpandedSigs.has(codeSig);
      block.classList.toggle('orca-code-collapsed', isCollapsed);
      if (isSent) bindCollapsedClick(block, 'orca-code-collapsed', () => orcaFp(extractCodeBlockText(block)));
      if (isCollapsed) {
        const hRect = header.getBoundingClientRect();
        const pillRect = hRect.width > 80 && hRect.height > 14 ? hRect : (block.querySelector('.code-block') || block).getBoundingClientRect();
        if (pillRect.width > 80 && pillRect.height > 14) placeSentPill(getOrCreateSentPill(block, true, codeSig, true), pillRect, minTop, maxBottom, true, 8);
        return;
      }
      const firstBtn = header.querySelector('button');
      const rect = (firstBtn || header).getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const left = firstBtn ? Math.max(8, rect.left - 58) : Math.max(8, rect.right - 64);
      const top = rect.top + (rect.height - 26) / 2;
      placeBar(getOrCreateCodeBar(block), left, top, minTop, maxBottom);
      if (isSent) {
        const bRect = (block.querySelector('.code-block') || block).getBoundingClientRect();
        if (bRect.width > 120 && bRect.height > 44) placeSentPill(getOrCreateSentPill(block, true, codeSig, false), bRect, minTop, maxBottom, false, 8);
      }
    });
  }
${buildGeminiTaskGoalHighlightJsSnippet()}`
}
