/** Trusted-Types-safe monochrome icon action bar CSS and DOM helpers for Gemini WebView injection. */
export function buildDispatchActionBarJsSnippet(): string {
  return `
  const STYLE_ATTR = 'data-orca-dispatch-style';
  const CODE_MARK = 'data-orca-dispatch-code-bar';
  const GENERATING_SELECTOR =
    'button[aria-label*="停止"], button[aria-label*="Stop" i], button[aria-label*="取消"], button[mattooltip*="停止"], button[mattooltip*="Stop" i], button.stop-button, button[data-test-id*="stop" i], mat-icon[fonticon="stop"], .stop-icon, [data-is-streaming="true"]';
  const IGNORE_MUTATION_SELECTOR =
    'rich-textarea, [contenteditable="true"], [' + MARK + '], [' + CODE_MARK + ']';
  const ACTIONS_SELECTOR =
    'message-actions .buttons-container-v2, message-actions .actions-container-v2, message-actions > div';
  const STRIP_SELECTOR =
    '[' + MARK + '], [' + CODE_MARK + '], message-actions, model-thoughts, .response-container-header, .code-block-decoration, .cdk-visually-hidden, .sr-only';
  const SVG_NS = 'http://www.w3.org/2000/svg';

  function ensureStyle() {
    if (document.querySelector('style[' + STYLE_ATTR + ']')) {
      return;
    }
    const style = document.createElement('style');
    style.setAttribute(STYLE_ATTR, '1');
    style.textContent = [
      '.orca-dispatch-bar{display:inline-flex;align-items:center;gap:2px;vertical-align:middle;}',
      '.orca-dispatch-bar[data-standalone="1"]{display:inline-flex;align-items:center;gap:4px;margin:4px 0 2px -4px;}',
      '.orca-dispatch-bar[data-code-block="1"]{display:inline-flex;align-items:center;gap:2px;margin-left:2px;flex-shrink:0;color:inherit;}',
      '.orca-dispatch-bar[data-code-block="1"] .orca-dispatch-icon-btn{opacity:0.86;width:26px;height:26px;}',
      '.orca-dispatch-sep{width:1px;height:14px;background:currentColor;opacity:0.18;margin:0 4px;pointer-events:none;}',
      '.orca-dispatch-icon-btn{position:relative;appearance:none;border:none;background:transparent;color:inherit;opacity:0.62;width:28px;height:28px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:opacity .15s ease,background-color .15s ease,transform .1s ease;}',
      '.orca-dispatch-icon-btn:hover,.orca-dispatch-icon-btn:focus-visible{opacity:1;background:rgba(128,128,128,0.14);outline:none;}',
      '.orca-dispatch-icon-btn:active{transform:scale(0.94);}',
      '@media (hover: hover){',
      '.orca-dispatch-icon-btn[data-orca-tip]::after{content:attr(data-orca-tip);position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);padding:3px 7px;border-radius:5px;background:rgba(24,24,27,0.92);color:#fafafa;font:500 11px/1.3 system-ui,-apple-system,"PingFang SC",sans-serif;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s ease;z-index:9999;}',
      '.orca-dispatch-icon-btn[data-orca-tip]:hover::after{opacity:1;}',
      '}',
      'body:not(.dark-theme){background:linear-gradient(165deg,#eaf2ff 0%,#f1ecff 56%,#faf0f4 100%);}',
      'body.dark-theme{background:linear-gradient(165deg,#151b2b 0%,#1b1829 58%,#211822 100%);}'
    ].join('');
    (document.head || document.documentElement).appendChild(style);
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
    const clone = target.cloneNode(true);
    clone.querySelectorAll('[' + MARK + '], [' + CODE_MARK + ']').forEach((el) => el.remove());
    return (clone.textContent || clone.innerText || '').trim();
  }

  function makeIconBtn(tip, action, shapes, fromCodeBlock) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'orca-dispatch-icon-btn';
    btn.setAttribute('data-orca-tip', tip);
    btn.setAttribute('aria-label', tip);
    btn.appendChild(makeSvg(shapes));
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const text = fromCodeBlock
        ? extractCodeBlockText(btn.closest('code-block, pre') || btn.parentElement)
        : extractText(
            btn.closest('model-response, [data-message-author-role="model"]') || btn.parentElement
          );
      if (text) {
        send({ token: TOKEN, action, text });
      }
    });
    return btn;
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

  function buildBar(inline) {
    const bar = document.createElement('span');
    bar.setAttribute(MARK, '1');
    bar.className = 'orca-dispatch-bar';
    if (inline) {
      const sep = document.createElement('span');
      sep.className = 'orca-dispatch-sep';
      sep.setAttribute('aria-hidden', 'true');
      bar.appendChild(sep);
    } else {
      bar.setAttribute('data-standalone', '1');
    }
    bar.appendChild(makeIconBtn('发给绑定窗口', 'send-bound', SEND_SHAPES, false));
    bar.appendChild(makeIconBtn('新开聊天窗口派发', 'new-tab', NEW_TAB_SHAPES, false));
    return bar;
  }

  function buildCodeBar() {
    const bar = document.createElement('span');
    bar.setAttribute(CODE_MARK, '1');
    bar.setAttribute('data-code-block', '1');
    bar.className = 'orca-dispatch-bar';
    bar.appendChild(makeIconBtn('发送代码块到绑定窗口', 'send-bound', SEND_SHAPES, true));
    bar.appendChild(makeIconBtn('新开聊天窗口发送代码块', 'new-tab', NEW_TAB_SHAPES, true));
    return bar;
  }

  function attachCodeBlockBars(modelNode) {
    const blocks = modelNode.querySelectorAll('code-block');
    blocks.forEach((block) => {
      if (block.querySelector('[' + CODE_MARK + ']')) {
        return;
      }
      if (extractCodeBlockText(block).length < 4) {
        return;
      }
      const header = block.querySelector('.code-block-decoration');
      if (!header) {
        return;
      }
      const buttonsRow = header.querySelector('.buttons, .action-buttons');
      if (buttonsRow) {
        buttonsRow.appendChild(buildCodeBar());
        return;
      }
      const firstBtn = header.querySelector('button');
      const btnGroup = firstBtn && firstBtn.parentElement ? firstBtn.parentElement : header;
      btnGroup.appendChild(buildCodeBar());
    });
  }`
}
