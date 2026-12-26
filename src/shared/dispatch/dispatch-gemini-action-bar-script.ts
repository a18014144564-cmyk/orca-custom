/** Trusted-Types-safe monochrome icon action bar CSS and DOM helpers for Gemini WebView injection. */
export function buildDispatchActionBarJsSnippet(): string {
  return `
  const STYLE_ATTR = 'data-orca-dispatch-style';
  const ACTIONS_SELECTOR =
    'message-actions .buttons-container-v2, message-actions .actions-container-v2, message-actions > div';
  const STRIP_SELECTOR =
    '[' + MARK + '], message-actions, model-thoughts, .response-container-header, .code-block-decoration, .cdk-visually-hidden, .sr-only';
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
      '.orca-dispatch-sep{width:1px;height:14px;background:currentColor;opacity:0.18;margin:0 4px;pointer-events:none;}',
      '.orca-dispatch-icon-btn{position:relative;appearance:none;border:none;background:transparent;color:inherit;opacity:0.62;width:28px;height:28px;padding:0;border-radius:6px;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;transition:opacity .15s ease,background-color .15s ease,transform .1s ease;}',
      '.orca-dispatch-icon-btn:hover,.orca-dispatch-icon-btn:focus-visible{opacity:1;background:rgba(128,128,128,0.14);outline:none;}',
      '.orca-dispatch-icon-btn:active{transform:scale(0.94);}',
      '@media (hover: hover){',
      '.orca-dispatch-icon-btn[data-orca-tip]::after{content:attr(data-orca-tip);position:absolute;bottom:calc(100% + 5px);left:50%;transform:translateX(-50%);padding:3px 7px;border-radius:5px;background:rgba(24,24,27,0.92);color:#fafafa;font:500 11px/1.3 system-ui,-apple-system,"PingFang SC",sans-serif;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s ease;z-index:9999;}',
      '.orca-dispatch-icon-btn[data-orca-tip]:hover::after{opacity:1;}',
      '}',
      'body:not(.dark-theme),body:not(.dark-theme) chat-window,body:not(.dark-theme) infinite-scroller{background:linear-gradient(165deg,#eaf2ff 0%,#f1ecff 56%,#faf0f4 100%)!important;}',
      'body:not(.dark-theme) .user-query-bubble-with-background,body:not(.dark-theme) user-query .query-content{background:#dce8ff!important;border:1px solid rgba(66,133,244,0.24)!important;border-radius:12px!important;}',
      'body:not(.dark-theme) model-response{background:rgba(255,255,255,0.92)!important;border:1px solid rgba(15,23,42,0.08)!important;border-radius:12px!important;padding:10px 14px!important;margin-bottom:10px!important;box-shadow:0 2px 6px rgba(15,23,42,0.04)!important;}',
      'body.dark-theme,body.dark-theme chat-window,body.dark-theme infinite-scroller{background:linear-gradient(165deg,#151b2b 0%,#1b1829 58%,#211822 100%)!important;}',
      'body.dark-theme .user-query-bubble-with-background,body.dark-theme user-query .query-content{background:rgba(66,133,244,0.22)!important;border:1px solid rgba(96,155,255,0.3)!important;border-radius:12px!important;}',
      'body.dark-theme model-response{background:rgba(30,32,40,0.92)!important;border:1px solid rgba(255,255,255,0.1)!important;border-radius:12px!important;padding:10px 14px!important;margin-bottom:10px!important;}'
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

  function makeIconBtn(tip, action, shapes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'orca-dispatch-icon-btn';
    btn.setAttribute('data-orca-tip', tip);
    btn.setAttribute('aria-label', tip);
    btn.appendChild(makeSvg(shapes));
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const modelNode =
        btn.closest('model-response, [data-message-author-role="model"]') || btn.parentElement;
      const text = extractText(modelNode);
      send({ token: TOKEN, action, text });
    });
    return btn;
  }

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
    bar.appendChild(
      makeIconBtn('发给绑定窗口', 'send-bound', [
        ['polyline', { points: '15 17 20 12 15 7' }],
        ['path', { d: 'M4 18v-2a4 4 0 0 1 4-4h12' }]
      ])
    );
    bar.appendChild(
      makeIconBtn('新开聊天窗口派发', 'new-tab', [
        ['path', { d: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z' }],
        ['path', { d: 'M12 7v6' }],
        ['path', { d: 'M9 10h6' }]
      ])
    );
    return bar;
  }`
}
