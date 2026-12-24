// ============================================================================
//  界面文案：中英两套，键必须一一对应（test/i18n.test.mjs 守着）
//  面板用 L（当前语言，useLang 切换）；worker 只画状态栏，直接取 WORDS[语言]
//
//  语言 = 用户在设置里选的 zh / en；选 auto 时跟随 Orca 的界面语言，中文以外都用英文
// ============================================================================
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const pad = (n) => String(n).padStart(2, '0')
const s = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`

// 等价物：顺序和 panel/core/insight.js 的 GOODS_PRICE 一致
const GOODS_ZH = ['杯咖啡', '张电影票', '束鲜花', '顿火锅', '双跑鞋', '副降噪耳机', '辆自行车', '次周末短途旅行', '部手机', '台笔记本电脑', '台相机', '次长途旅行', '辆摩托车', '架钢琴', '辆小汽车', '次环球旅行', '辆房车', '艘帆船', '次太空旅行', '栋海边小屋', '座小岛']
const GOODS_EN = [['cup of coffee', 'cups of coffee'], ['movie ticket'], ['bouquet of flowers', 'bouquets of flowers'], ['hot pot dinner'], ['pair of running shoes', 'pairs of running shoes'], ['pair of noise-canceling headphones', 'pairs of noise-canceling headphones'], ['bike'], ['weekend trip'], ['phone'], ['laptop'], ['camera'], ['long-haul trip'], ['motorcycle'], ['piano'], ['car'], ['trip around the world', 'trips around the world'], ['camper van'], ['sailboat'], ['trip to space', 'trips to space'], ['beach house'], ['small island']]
// 一段时间的叫法，结论句和标题共用：who = today / day / span / all
// 分享文案里的那一天：今天，或者选中的日期
const dayZh = (p) => (p.day ? `${p.day} ` : '今天')
const dayEn = (p) => (p.day ? `on ${p.day}` : 'today')
const WEEKDAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const spanZh = (p) => ({ today: '今天', day: p.day, span: `近 ${p.n} 天`, all: '全部时间' })[p.who]
const spanEn = (p) => ({ today: 'Today', day: p.day, span: `The last ${p.n} days`, all: 'All time' })[p.who]
const subjectZh = (p) => spanZh(p) + (p.who === 'day' ? ' ' : '') // 日期和汉字之间空一格
const oneDay = (p) => p.who === 'today' || p.who === 'day'
const refZh = (p) => (oneDay(p) ? '平时' : '上一段')
const refEn = (p) => (oneDay(p) ? 'your daily average' : `the ${p.n} days before`)
const beEn = (p) => ({ today: 'is', day: 'was' })[p.who] || 'are'

const zh = {
  // ---- 日期 ----
  date: (m, d) => `${pad(m)}/${pad(d)}`,
  dateTime: (m, d, time) => `${pad(m)}/${pad(d)} ${time}`,
  week: ['日', '一', '二', '三', '四', '五', '六'],
  dateWeek: (date, w) => `${date} 周${w}`,
  month: (y, m) => `${y} 年 ${pad(m)} 月`,

  // ---- 顶栏、刷新 ----
  loading: '正在读取用量…',
  nothing: '还没有读到用量。',
  nothingRead: '这次没读到用量',
  loadFailed: (e) => `读取失败：${e}`,
  noOrca: 'Orca 不可用',
  usage: '用量',
  token: 'Token',
  cost: '费用',
  refreshing: '正在刷新…',
  headline: (n, time) => `${n} 台设备 · 更新于 ${time}`,
  refreshTip: '重新读取已开启设备的用量',
  refreshUsage: '刷新用量',
  settings: '数据来源与价格',
  reading: '读取中…',
  syncedAt: (time) => `已同步 · ${time}`,
  offline: (e) => `连不上 · ${e}`,
  noWorkspace: 'Orca 里没有这台的工作区',
  queued: '排队',
  thisMachine: '本机',
  viaOrca: '经 Orca 连接',
  remote: '远程环境',
  syncDone: (ok, bad) => `刷新完成 · ${ok} 台设备已同步${bad ? `，${bad} 台读不了` : ''}`,
  syncRunning: '正在读取各设备的用量…',
  close: '收起',
  unreadable: '读不了',
  errors: { 'no-node': '这台机器上找不到 Node', 'collect-failed': '采集失败', timeout: '超时', cancelled: '已取消', 'cli-failed': 'orca 命令行失败', 'no-workspace': 'Orca 里没有这台的工作区', expired: '数据已过期，请重新打开面板' },

  // ---- 筛选 ----
  today: '今天',
  ranges: { 7: '7 天', 30: '30 天', all: '全部' },
  pickDay: '选日期',
  invite: (n) => `还有 ${n} 台远程设备没开启，去设置里选择 ›`,
  unpriced: '未定价',
  providersFoot: '这里列的是在这几台电脑上读到了用量的 provider，不是写死的名单。用了新的 provider，会自动出现在这里。',
  prevMonth: '上个月',
  nextMonth: '下个月',
  calHead: ['一', '二', '三', '四', '五', '六', '日'],
  calFoot: '点一天只看这一天；格子里是当天的用量。',

  allTime: '全部时间',
  titleAll: (day) => `全部时间 · ${day} 起`,
  stale: '连不上，显示上次数据',

  busiest: (a, b, pct) => `最忙时段 ${a}:00–${b}:00，占 ${pct}%`,
  less: '少',
  more: '多',

  // ---- 模型、会话 ----
  notInOrca: 'Orca 目录里没有',
  sessions: '会话与 Bot',
  sort: '排序',
  sorts: { use: '用量', cost: '费用', last: '最近使用' },
  orders: { use: ['从少到多', '从多到少'], last: ['最早的在前', '最新的在前'] },
  sortOn: (word) => `${word}，再点一下反过来`,
  sortBy: (name) => `按${name}排序`,
  kinds: { all: '全部', sess: '会话', bot: 'Bot' },
  botMeta: (tasks, n) => `${tasks} 个任务 / ${n} 个会话`,
  firstMsg: '首句',
  firstMsgTip: 'Orca 里没有这个会话的名字，用第一句话代替',
  untitled: '(无标题)',
  noSessions: '这个时间段没有会话。',
  showMore: (n) => `显示更多（共 ${n} 条）`,
  mainFoot: '设备名、provider、模型名、会话名都取自 Orca。Bot 名下的会话合并在 Bot 那一行，不重复计算。费用按设置页的价格表估算，是按 API 标价算的参考值，不是账单。',

  // ---- 设置 ----
  back: '返回用量',
  settingsSub: '设备、provider、模型都以 Orca 识别的为准',
  language: '语言',
  languageSub: '默认跟随 Orca 的界面语言',
  langAuto: '跟随 Orca',
  machines: '设备',
  machinesSub: (state) => `来自 Orca 的环境列表 · ${state}`,
  readingNow: '正在读取…',
  lastRefresh: (time) => `上次刷新 ${time}`,
  refreshingBtn: '刷新中',
  notCounted: '不计入',
  off: '未开启',
  connectFailed: '连接失败',
  noWorkspaceShort: '没有工作区，读不了',
  syncedShort: (time) => `${time} 已同步`,
  notRead: '未读取',
  include: (name) => `计入 ${name}`,
  turnOn: (name) => `开启 ${name}`,
  machinesFoot: (path) => `<b>远程设备默认关闭。</b>勾选一台，表示允许插件经 Orca 的连接，在那台机器的一个工作区里开后台终端、运行采集脚本，并在它的 ${path} 里存脚本和缓存。脚本还会在那台机器上跑一次 <span class="mono">orca account list --json</span>，只带回额度的百分比和重置时间，账号邮箱和 ID 不带回来。勾选后马上读一次，之后打开 Orca 时和每 15 分钟各读一次；取消勾选就不再连接。连不上的保留上次读到的数据。Orca 里没有任何工作区的环境读不了，在那台机器上打开一个文件夹就行。`,
  providers: 'Provider',
  providersSub: 'Orca 用过、或在这几台机器上读到了用量的',
  noReader: '有记录，还不会读',
  unread: (names, all) => `还没算进来：${names.join('、')}${all > names.length ? ` 等 ${all} 个工具` : ''}`,
  unreadTip: '这台设备上有它们的会话记录，插件还不会读，所以上面的数字不含它们',
  lostNoTool: (name, n) => `${name} 有 ${n} 个压缩过的会话没算进来：这台设备缺少解压工具，装上 zstd 后刷新就能读`,
  lostBroken: (name, n) => `${name} 有 ${n} 个压缩过的会话读不出来，没算进来`,
  lostNoSqlite: (name) => `${name} 没算进来：这台设备的 Node 太旧，读不了它的数据库（需要 22.13 以上）`,
  lostDb: (name, n) => `${name} 有 ${n} 个数据库这次没读出来，先显示以前读到的，下次刷新再试`,
  githubTip: '在浏览器里打开 GitHub 仓库',
  linkFailed: (url) => `没能打开浏览器，可以自己打开这个地址：${url}`,
  update: { found: (v) => `有新版本 ${v}`, open: '看看更新了什么' },
  feedback: {
    button: '反馈',
    tip: '在浏览器里打开 GitHub，提建议或报问题',
    body: (env) => `**遇到了什么问题，或者有什么建议？**\n\n\n---\n${env}`
  },
  updatedOn: (day) => `记录更新于 ${day}`,
  in30: (v) => `${v} · 30 天`,
  orcaSessions: (n) => `Orca 会话 ${n} 个`,
  providersSetFoot: '列表不是写死的：先看每台机器上 Orca 的会话记录用过哪些 provider，再按 Orca 记下的账号目录去读各家自己的记录。Orca 认识的其他工具，只看它们的会话文件在不在，有就列出来。「Orca 会话 0 个」表示这台机器上的用量来自 Orca 之外（直接用 CLI 或 IDE），不想算进来就取消勾选。',

  // ---- 价格 ----
  kinds5: { in: '输入', out: '输出', cr: '缓存读', cw5: '缓存写 5m', cw1h: '缓存写 1h' },
  prices: '价格',
  fetched: (time) => `上次拉取 ${time || '还没有'} · 每天自动拉一次`,
  refreshPrices: '刷新价格',
  estimate30: (n) => `最近 30 天，按 API 标价估算${n ? ` · ${n} 个模型未定价不计` : ''}`,
  model: '模型',
  cacheWrite: '缓存写 5m/1h',
  official: (site) => `官网 · ${site}`,
  publicList: (site) => `公开价格表 · ${site}`,
  snapshot: (date) => `内置快照 · ${date}`,
  manual: '手动',
  borrowed: (src, id) => `${src} · 套用 ${id}`,
  noPrice: '官网和公开价格表都没有 · 点笔填价',
  editPrice: (name) => `改 ${name} 的价格`,
  editTitle: (name) => `改价：${name}`,
  editSub: 'USD / 百万 Token。手动价优先于官方价，刷新价格时不会被覆盖。',
  save: '保存',
  resetPrice: '恢复自动价格',
  cancel: '取消',
  pulling: '正在从官网和公开价格表拉取…',
  applied: '已应用新价格，费用已按新价格重算。',
  noChange: '价格没有变化。',
  pullErrors: (list) => `拉取失败的来源：${list}（沿用上次的）`,
  ok: '好',
  changes: (n) => `拉到了新价格，有 ${n} 处变化`,
  apply: '应用',
  ignore: '忽略',
  pricesFoot: '官网优先，公开价格表兜底：手动改价 &gt; 官方价格页（Anthropic / OpenAI / Google / DeepSeek）&gt; LiteLLM / models.dev &gt; 内置快照。官网上找不到的模型套用同系列价格，标黄。DeepSeek 分时段计价，按高峰价算。单位都是 USD / 百万 Token。',

  // ---- 页签、筛选 ----
  tabs: { overview: '概览', activity: '活动', quota: '额度' },
  chipTip: '点一下剔除或加回',
  providersCap: (n) => (n ? `来源 · 去掉 ${n} 个` : '来源'),
  clearDay: '清除，回到今天',
  onlyDay: (day) => `只看 ${day}`,
  noMatch: '按现在的筛选没有用量',
  backAll: '把设备和来源都加回来',
  see7: '看最近 7 天',
  lastUse: (day, proj) => `上一次用是 ${day}${proj ? `，在忙 ${proj}` : ''}`,

  // ---- 概览 ----
  spanName: spanZh,
  until: (time) => `今天 · 截至 ${time}`,
  head: {
    none: (p) => `${subjectZh(p)}没有用量`,
    total: (p) => `${p.who === 'all' ? '' : subjectZh(p)}一共用了 ${p.v}`,
    same: (p) => `${subjectZh(p)}和${refZh(p)}差不多`,
    times: (p) => `${subjectZh(p)}是${refZh(p)}的 ${p.x} 倍`,
    more: (p) => `${subjectZh(p)}比${refZh(p)}多 ${p.pct}%`,
    less: (p) => `${subjectZh(p)}比${refZh(p)}少 ${p.pct}%`
  },
  topProject: (machine, proj, pct) => `用得最多的是 ${machine} 上的 ${proj}，占 ${pct}`,
  base: (p, v) => (oneDay(p) ? `前 7 日日均 ${v}` : `上一个 ${p.n} 天 ${v}`),
  listPrice: '按标价估算',
  unpricedNote: (n) => `${n} 个模型没有价格，没算进费用`,
  noUse: '没有用量',
  worthCap: '这些费用相当于',
  goods: (n, i) => `${n} ${GOODS_ZH[i]}`,
  about: (x) => `约 ${x}`,
  underGoods: '还不到一杯咖啡',

  // ---- 关怀：标题和正文的键一样，正文每条按日子轮着用 ----
  careTitle: {
    restToday: () => '今天还没有用量', restDay: (p) => `${p.day} 这天没有用量`, restSpan: () => '这段时间没有用量',
    lateToday: () => '昨晚忙到很晚', lateDay: () => '那天忙到很晚',
    heavyToday: () => '今天干了不少活', heavyDay: () => '那天干了不少活',
    lightToday: () => '今天用得不多', lightDay: () => '那天用得不多',
    backToday: (p) => `歇了 ${p.n} 天，欢迎回来`, streakToday: (p) => `已经连着用了 ${p.n} 天`
  },
  careText: {
    restToday: ['挺好的。活可以明天再干，今天先过自己的。', '歇一歇也是正事。'],
    restDay: ['那天大概在忙生活里的事，真好。', '歇一歇也是正事。'],
    restSpan: ['歇一歇也是正事。'],
    lateToday: ['今天早点收工，睡个好觉。', '天亮再说，活不会跑。'],
    lateDay: ['希望第二天补了个好觉。'],
    heavyToday: ['起来走走，喝口水。剩下的，明天也来得及。', '辛苦了。晚饭吃点好的。'],
    heavyDay: ['辛苦了。后来有好好休息吗？'],
    lightToday: ['省下来的时间，留给自己。', '今天轻轻松松的，挺好。', '花浇了吗？'],
    lightDay: ['省下来的时间，留给自己。'],
    backToday: ['慢慢来，不急。', '休息得怎么样？', '先喝杯咖啡，再开工。'],
    streakToday: ['挑一天出去走走吧，活不会跑。', '周末留给自己吧。', '约个朋友见一面？']
  },

  // ---- Token 构成、趋势、模型 ----
  mix: 'Token 构成',
  cacheHit: '缓存命中',
  count: '数量',
  kinds4: { cr: '缓存读', cw: '缓存写', in: '新输入', out: '输出' },
  ofCount: '占数量',
  ofCost: '占费用',
  saved: (v) => `没有缓存的话，大约要多付 ${v}`,
  trend: '趋势',
  byHour: '按小时',
  byDay: '按天，点柱子看那一天',
  byWeek: '按周',
  drill: '点一下只看这天',
  models: '模型',
  colorNote: '颜色是哪台设备在用',
  moreModels: (n, v) => `另外 ${n} 个模型共 ${v}`,

  // ---- 活动 ----
  year: (y) => `${y} 年`,
  prevYear: '上一年',
  nextYear: '下一年',
  yearHint: '点一天，下面就只看那天',
  yearAria: (y) => `${y} 年每天的用量，可以左右滑动`,
  yearFoot: (day) => `左右滑动看全年 · 最早的记录是 ${day}`,
  shortMonth: (m) => `${m}月`,
  clearTip: '再点一下清除',
  nDays: (n) => `${n} 天`,
  statUsed: '有用量',
  statStreak: (today) => (today ? '连续到今天' : '连续到昨天'),
  statMost: (day) => `最多的一天 · ${day}`,
  hours: '什么时候在用',
  byWeekday: (span) => `${span}，按星期合并`,
  weekdays: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
  night: (pct) => `0–6 点占 ${pct}`,
  ofSpan: (pct) => `占这段时间 ${pct}`,
  projects: '项目',
  nProjects: (n) => `共 ${n} 个`,
  nSessions: (n) => `${n} 个会话`,
  noProject: '没有项目信息',
  noProjectTip: '这些记录里没有写项目',
  total: (span, n, word) => `${span} · ${n} 条，${word}`,
  sessionsGone: '这段时间的会话明细已经被清理了，只剩总量。',

  // ---- 额度 ----
  quota: {
    note: '每台机器各自读到的额度。几台机器登的是同一个账号时会重复出现，不要相加。',
    left: (name, num) => `${name}还剩 ${num}`,
    hours: (n) => `${n} 小时额度`,
    weekly: '本周', fableWeekly: '本周 Fable ', monthly: '本月', bucket: '分项额度',
    resets: (when) => `${when} 重置`,
    at: (weekday, time) => `周${weekday} ${time}`,
    over: '照现在的速度，重置前会用完',
    pace: (pct) => `照现在的速度，重置时大约用到 ${pct}%`,
    legend: '竖线是时间过到哪了，斜纹是预计还会用的部分',
    here: '这一段这台机器用了',
    old: (n) => `${n} 小时前读到的，可能已经变了`,
    expired: (pct) => `上次读到时用了 ${pct}%，之后已经重置，等 Orca 下次更新`,
    past: '前几期', pastNote: '每期用到多少', full: '用满',
    partial: (day) => `最后一次读到是 ${day}，之后没有记录`,
    pastSoon: '从装上这一版起自己记录，过完一期后会出现在这里。',
    none: '没有额度的来源', noneNote: '近 7 天用量',
    empty: '最近 7 天没有用量，也没有读到额度。',
    why: {
      absent: 'Orca 没有这个来源的额度', 'no-window': '没有给出额度', unavailable: '这台机器上读不到额度', error: '这次没读到额度', 'cli-failed': '这台机器上的 Orca 没有回应，读不到额度', 'not-read': '刷新后才会读额度',
      'missing-credentials': '这台机器上没有登录官方账号，或者走的是中转', 'stale-token': '登录过期了，在 Orca 里重新登录后就能读到', 'cli-unavailable': '这台机器上没有它的命令行，读不到额度'
    }
  },

  // ---- 分享 ----
  share: {
    title: '分享', kinds: { 1: '今天', 7: '7 天', 30: '30 天', year: '今年' },
    show: '图上显示', name: '图上的名字，可以改', namePlaceholder: '写上你的名字',
    text: '发到 X 的文字', another: '换一句', left: (n) => (n < 0 ? `超了 ${-n}` : `还能写 ${n}`),
    toX: '分享到 X', save: '保存图片', busy: '正在画图…',
    copied: (key) => `图片已经复制好。X 打开后按 ${key} 贴上，就能发了。`,
    openedOnly: '图片没能复制到剪贴板。先点「保存图片」，再把它拖进 X。',
    copiedOnly: '图片已经复制好，但浏览器没有打开。',
    failed: '图片没有复制成功，浏览器也没有打开。可以先保存图片。',
    saved: '图片已保存。', notSaved: '没有保存。', saveFailed: '保存失败，图片没有写下来。',
    // 图上的字
    plugin: 'Orca 插件', busiest: (h) => `最忙 ${h} 点`, week: (span) => `这一周 · ${span}`, rest: '休息',
    worked: (n) => `${n} 天在干活`, lived: (n) => (n ? `${n} 天在生活` : '下个月留几天空圈'), mine: (y) => `我的 ${y}`, best: (day) => `最忙的一天 ${day}`,
    money: (usd, worth) => `${usd}，${worth}`, worth: (goods) => `相当于 ${goods}`,
    // 文案：每个周期 6 句，点「换一句」轮着来。返回空字符串 = 这一句现在不合适，跳过
    // p = { day, tok, usd, worth, goods, peak, hot, calm, work, rest, best, year }
    //   day 空 = 今天；usd、worth 空 = 不提费用；goods 空 = 不提费用或不到第一档；hot / calm 是星期几（0 = 周日），-1 = 分不出来
    lines: {
      1: [
        (p) => `${dayZh(p)}和 Orca 一起干了 ${p.tok} Token 的活${p.usd && `，按标价算约 ${p.usd}，${p.worth}`}。\n忙完了，去好好吃顿饭。`,
        (p) => `最忙的是 ${p.peak} 点。${dayZh(p)}一共 ${p.tok} Token${p.usd && `，约 ${p.usd}`}。\n剩下的交给明天。`,
        (p) => `${p.day || '今天'} Orca 替我跑了 ${p.tok} Token。\n我负责想，它负责跑，配合得还行。`,
        (p) => `Orca ${dayZh(p)}吃掉了 ${p.tok} Token${p.usd && `，约 ${p.usd}`}。\n它吃饱了，该我吃饭了。`,
        (p) => p.goods && `${p.day ? `${p.day} ` : '今日'}收工：按标价算，在 Orca 里用掉了 ${p.goods}。\n东西没见着，活是真干完了。`,
        (p) => `把${p.day ? ` ${p.day} ` : '今天'}画成了一个钟：和 Orca 一起用了 ${p.tok} Token，每根柱子是一个小时。\n空着的地方，是我在过日子。`
      ],
      7: [
        (p) => `这一周和 Orca 一起用了 ${p.tok} Token${p.usd && `，约 ${p.usd}，${p.worth}`}。\n${p.rest ? `歇了 ${p.rest} 天，不亏。` : '一天没歇，周末得补上。'}`,
        (p) => `七个杯子，每天倒一点。这周 Orca 帮我倒了 ${p.tok} Token。\n你们这周倒了多少？`,
        (p) => `Orca 的周报：${p.tok} Token${p.usd && `，约 ${p.usd}`}。\n我的周报：还活着。`,
        (p) => (p.calm < 0 ? '' : `周${zh.week[p.hot]}最忙，周${zh.week[p.calm]}最闲。这周和 Orca 一起用了 ${p.tok} Token。\n下周想多几天像周${zh.week[p.calm]}那样的。`),
        (p) => `一个我，一个 Orca，七天，${p.tok} Token。\n周末见，别找我。`,
        (p) => `这周的重活交给了 Orca，${p.tok} Token。\n我的任务：周末把手机调成静音。`
      ],
      30: [
        (p) => `过去 30 天，${p.work} 天在干活，${p.rest ? `${p.rest} 天在生活。` : '一天没歇。下个月留几天给自己。'}\n和 Orca 一共用了 ${p.tok} Token${p.usd && `，约 ${p.usd}`}。`,
        (p) => `这个月和 Orca 一起用了 ${p.tok} Token${p.usd && `，${p.worth}`}。\n圆圈越大那天越忙，下个月想多几个空心的。`,
        (p) => `Orca 这个月跑了 ${p.tok} Token${p.usd && `，按标价约 ${p.usd}`}。\n省下来的时间，记得花在自己身上。`,
        (p) => `最大的那个圆是 ${p.best}，那天我和 Orca 都挺拼。\n${p.rest ? `最好看的，是空心的那${p.rest === 1 ? '个' : '几个'}。` : '这个月一个空心的都没有，下个月补上。'}`,
        (p) => `这个月把重活交给了 Orca：${p.tok} Token。\n自己留了件轻的：想清楚要做什么。`,
        (p) => `${p.tok} Token 过去了，人还在，头发也还在。\n谢谢 Orca，下个月慢一点。`
      ],
      year: [
        (p) => `我的 ${p.year}：和 Orca 一起干了 ${p.work} 天活，${p.tok} Token${p.usd && `，约 ${p.usd}`}。\n明年想多留点时间给自己。`,
        (p) => `把这一年用 Orca 的日子画成了一张图：${p.tok} Token。\n最忙的一天是 ${p.best}。`,
        (p) => `${p.year} 年，亮着的格子是我和 Orca 在干活，一共 ${p.work} 天。\n暗着的格子，是生活。`,
        (p) => `年终总结，一句话版：${p.work} 天，${p.tok} Token，一个 Orca。\n剩下的日子，都是自己的。`,
        (p) => p.goods && `按标价算，今年在 Orca 里用掉了 ${p.goods}。\n最值的，是那些按时下班的晚上。`,
        (p) => `如果 Token 是星星，我和 Orca 今年攒了 ${p.tok} 颗。\n明年少熬夜，多看真的星星。`
      ]
    }
  },

  // ---- 设置里新增的 ----
  careSetting: '关怀',
  careSettingSub: '歇着、熬夜、用多了的时候说一句，一天最多一句',
  careOn: '开',
  careOff: '关',
  historySince: (day) => `每天的用量会留在插件里，原始记录被清掉以后也查得到。最早的一天是 ${day}。`,
  historyFailed: '历史没能存进插件，原始记录被清掉的日子可能会丢。',

  // ---- 状态栏 ----
  barToday: (v) => `今日 ${v}`,
  barTip: (tok, usd) => `今天 ${tok} · ≈${usd}`,
  barStale: '（连不上，显示上次数据）'
}

const en = {
  date: (m, d) => `${MON[m - 1]} ${d}`,
  dateTime: (m, d, time) => `${MON[m - 1]} ${d} ${time}`,
  week: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  dateWeek: (date, w) => `${w}, ${date}`,
  month: (y, m) => `${MONTHS[m - 1]} ${y}`,

  loading: 'Reading usage…',
  nothing: 'No usage found yet.',
  nothingRead: 'Couldn’t read any usage this time',
  loadFailed: (e) => `Couldn’t read usage: ${e}`,
  noOrca: 'Orca is not available',
  usage: 'Usage',
  token: 'Tokens',
  cost: 'Cost',
  refreshing: 'Refreshing…',
  headline: (n, time) => `${s(n, 'machine')} · updated ${time}`,
  refreshTip: 'Read usage again from every machine you turned on',
  refreshUsage: 'Refresh usage',
  settings: 'Sources and prices',
  reading: 'Reading…',
  syncedAt: (time) => `Synced · ${time}`,
  offline: (e) => `Can’t connect · ${e}`,
  noWorkspace: 'No workspace in Orca',
  queued: 'Queued',
  thisMachine: 'This machine',
  viaOrca: 'Via Orca',
  remote: 'Remote',
  syncDone: (ok, bad) => `Done · ${s(ok, 'machine')} synced${bad ? `, ${bad} can’t be read` : ''}`,
  syncRunning: 'Reading usage from your machines…',
  close: 'Dismiss',
  unreadable: 'No data',
  errors: { 'no-node': 'Node was not found on this machine', 'collect-failed': 'the collector failed', timeout: 'timed out', cancelled: 'cancelled', 'cli-failed': 'the orca command failed', 'no-workspace': 'No workspace in Orca', expired: 'the data expired, reopen the panel' },

  today: 'Today',
  ranges: { 7: '7d', 30: '30d', all: 'All' },
  pickDay: 'Pick a day',
  invite: (n) => (n === 1 ? '1 remote machine is off. Turn it on in settings ›' : `${n} remote machines are off. Turn them on in settings ›`),
  unpriced: 'No price',
  providersFoot: 'These are the providers with usage on your machines. The list isn’t fixed: use a new provider in Orca and it shows up here.',
  prevMonth: 'Previous month',
  nextMonth: 'Next month',
  calHead: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  calFoot: 'Click a day to see only that day. Each cell shows that day’s total.',

  allTime: 'All time',
  titleAll: (day) => `All time · since ${day}`,
  stale: 'can’t connect, showing last data',

  busiest: (a, b, pct) => `Busiest ${a}:00–${b}:00 (${pct}%)`,
  less: 'Less',
  more: 'More',

  notInOrca: 'Not in Orca',
  sessions: 'Sessions and bots',
  sort: 'Sort',
  sorts: { use: 'Usage', cost: 'Cost', last: 'Last used' },
  orders: { use: ['least first', 'most first'], last: ['oldest first', 'newest first'] },
  sortOn: (word) => `${word}, click again to reverse`,
  sortBy: (name) => `Sort by ${name.toLowerCase()}`,
  kinds: { all: 'All', sess: 'Sessions', bot: 'Bots' },
  botMeta: (tasks, n) => `${s(tasks, 'task')}, ${s(n, 'session')}`,
  firstMsg: '1st msg',
  firstMsgTip: 'Orca has no name for this session, so its first message is shown',
  untitled: '(untitled)',
  noSessions: 'No sessions in this period.',
  showMore: (n) => `Show more (${n} total)`,
  mainFoot: 'Machine, provider, model and session names come from Orca. A bot’s sessions are combined in its row and counted once. Costs are estimates from API list prices, not a bill.',

  back: 'Back to usage',
  settingsSub: 'Machines, providers and models as Orca sees them',
  language: 'Language',
  languageSub: 'Auto follows Orca',
  langAuto: 'Auto',
  machines: 'Machines',
  machinesSub: (state) => `From Orca · ${state}`,
  readingNow: 'reading…',
  lastRefresh: (time) => `refreshed ${time}`,
  refreshingBtn: 'Refreshing',
  notCounted: 'Not counted',
  off: 'Off',
  connectFailed: 'Can’t connect',
  noWorkspaceShort: 'No workspace',
  syncedShort: (time) => `Synced ${time}`,
  notRead: 'Not read yet',
  include: (name) => `Include ${name}`,
  turnOn: (name) => `Turn on ${name}`,
  machinesFoot: (path) => `<b>Remote machines are off by default.</b> Turning one on lets the plugin open a background terminal in one of its workspaces through Orca’s connection, run a collector script there, and keep that script and a cache in ${path}. The script also runs <span class="mono">orca account list --json</span> there and brings back only the limit percentages and reset times, never the account email or ID. It reads once right away, then when Orca opens and every 15 minutes. Turn it off to stop connecting. If a machine can’t be reached, the last reading stays. A machine with no workspace in Orca can’t be read; open a folder on it first.`,
  providers: 'Providers',
  providersSub: 'Used in Orca or found on these machines',
  noReader: 'Has records, not supported yet',
  unread: (names, all) => `Not counted yet: ${names.join(', ')}${all > names.length ? ` and ${all - names.length} more` : ''}`,
  unreadTip: 'These tools have sessions on this machine that the plugin can’t read yet, so the numbers above leave them out',
  lostNoTool: (name, n) => `${n} compressed ${name} ${n === 1 ? 'session isn’t' : 'sessions aren’t'} counted: this machine can’t unpack them. Install zstd, then refresh`,
  lostBroken: (name, n) => `${n} compressed ${name} ${n === 1 ? 'session' : 'sessions'} couldn’t be read and ${n === 1 ? 'isn’t' : 'aren’t'} counted`,
  lostNoSqlite: (name) => `${name} isn’t counted: Node on this machine is too old to read its database (22.13 or later is needed)`,
  lostDb: (name, n) => `${n} ${name} ${n === 1 ? 'database' : 'databases'} couldn’t be read this time. Showing the last numbers; the next refresh tries again`,
  githubTip: 'Open the GitHub repository in your browser',
  linkFailed: (url) => `Couldn’t open the browser. You can open this address yourself: ${url}`,
  update: { found: (v) => `Version ${v} is available`, open: 'See what’s new' },
  feedback: {
    button: 'Feedback',
    tip: 'Open GitHub in your browser to report a problem or suggest something',
    body: (env) => `**What went wrong, or what would you like to see?**\n\n\n---\n${env}`
  },
  updatedOn: (day) => `Updated ${day}`,
  in30: (v) => `${v} · 30 days`,
  orcaSessions: (n) => s(n, 'Orca session'),
  providersSetFoot: 'This list isn’t fixed. The plugin checks which providers Orca has used on each machine, then reads each provider’s own records. For other tools Orca knows, it only checks whether session files exist. “0 Orca sessions” means the usage came from outside Orca, such as a CLI or IDE. Untick it to leave it out.',

  kinds5: { in: 'Input', out: 'Output', cr: 'Cache read', cw5: 'Cache write 5m', cw1h: 'Cache write 1h' },
  prices: 'Prices',
  fetched: (time) => (time ? `Fetched ${time} · daily` : 'Not fetched yet · daily'),
  refreshPrices: 'Refresh prices',
  estimate30: (n) => `Last 30 days at API list prices${n ? ` · ${s(n, 'model')} without a price not counted` : ''}`,
  model: 'Model',
  cacheWrite: 'Cache write 5m/1h',
  official: (site) => `Official · ${site}`,
  publicList: (site) => `Public list · ${site}`,
  snapshot: (date) => `Built-in · ${date}`,
  manual: 'Your price',
  borrowed: (src, id) => `Priced as ${id} · ${src}`,
  noPrice: 'No price yet · click the pencil to add one',
  editPrice: (name) => `Edit the price of ${name}`,
  editTitle: (name) => `Edit price: ${name}`,
  editSub: 'USD per 1M tokens. Your price wins over the official one and stays when prices refresh.',
  save: 'Save',
  resetPrice: 'Use automatic price',
  cancel: 'Cancel',
  pulling: 'Fetching official and public price lists…',
  applied: 'New prices applied. Costs are recalculated.',
  noChange: 'No price changes.',
  pullErrors: (list) => `Couldn’t fetch: ${list} (keeping the last prices)`,
  ok: 'OK',
  changes: (n) => `${s(n, 'price')} changed`,
  apply: 'Apply',
  ignore: 'Ignore',
  pricesFoot: 'Order used: your price &gt; official pricing page (Anthropic / OpenAI / Google / DeepSeek) &gt; LiteLLM / models.dev &gt; built-in snapshot. A model with no listed price borrows one from its family, shown in yellow. DeepSeek charges by time of day; its peak price is used. All prices are USD per 1M tokens.',

  tabs: { overview: 'Overview', activity: 'Activity', quota: 'Limits' },
  chipTip: 'Click to leave out or add back',
  providersCap: (n) => (n ? `Providers · ${n} left out` : 'Providers'),
  clearDay: 'Clear, back to today',
  onlyDay: (day) => `Only ${day}`,
  noMatch: 'No usage with these filters',
  backAll: 'Add back all machines and providers',
  see7: 'See the last 7 days',
  lastUse: (day, proj) => `Last used ${day}${proj ? `, working on ${proj}` : ''}`,

  spanName: spanEn,
  until: (time) => `Today, as of ${time}`,
  head: {
    none: (p) => `${spanEn(p)}: no usage`,
    total: (p) => (p.who === 'all' ? `${p.v} tokens in total` : `${spanEn(p)}: ${p.v} tokens`),
    same: (p) => `${spanEn(p)} ${beEn(p)} about the same as ${refEn(p)}`,
    times: (p) => `${spanEn(p)} ${beEn(p)} ${p.x}× ${refEn(p)}`,
    more: (p) => `${spanEn(p)} ${beEn(p)} ${p.pct}% above ${refEn(p)}`,
    less: (p) => `${spanEn(p)} ${beEn(p)} ${p.pct}% below ${refEn(p)}`
  },
  topProject: (machine, proj, pct) => `Most of it went to ${proj} on ${machine} (${pct})`,
  base: (p, v) => (oneDay(p) ? `Daily average, 7 days before: ${v}` : `Previous ${p.n} days: ${v}`),
  listPrice: 'at list prices',
  unpricedNote: (n) => `${s(n, 'model')} without a price, not in the cost`,
  noUse: 'No usage',
  worthCap: 'That would buy',
  goods: (n, i) => `${n} ${n === '1' ? GOODS_EN[i][0] : GOODS_EN[i][1] || GOODS_EN[i][0] + 's'}`,
  about: (x) => `about ${x}`,
  underGoods: 'not quite a cup of coffee',

  careTitle: {
    restToday: () => 'No usage yet today', restDay: (p) => `Nothing on ${p.day}`, restSpan: () => 'No usage in this period',
    lateToday: () => 'You were up late last night', lateDay: () => 'You were up late that day',
    heavyToday: () => 'You got a lot done today', heavyDay: () => 'You got a lot done that day',
    lightToday: () => 'A quiet day', lightDay: () => 'That was a quiet day',
    backToday: (p) => `Welcome back after ${p.n} days off`, streakToday: (p) => `${p.n} days in a row`
  },
  careText: {
    restToday: ['Good. The work can wait. Today is yours.', 'Rest counts too.'],
    restDay: ['Hopefully you were busy living.', 'Rest counts too.'],
    restSpan: ['Rest counts too.'],
    lateToday: ['Wrap up early today and get some sleep.', 'It can wait until morning.'],
    lateDay: ['Hope you slept in the next day.'],
    heavyToday: ['Stretch your legs and drink some water. The rest can wait until tomorrow.', 'Nice work. Have a good dinner.'],
    heavyDay: ['Nice work. Did you get some rest after?'],
    lightToday: ['More time for yourself.', 'Nice and easy today.', 'Have you watered the plants?'],
    lightDay: ['More time for yourself.'],
    backToday: ['Take it slow.', 'How was the break?', 'Coffee first, then work.'],
    streakToday: ['Take a day to get outside. The work will still be here.', 'Keep the weekend for yourself.', 'Maybe see a friend?']
  },

  mix: 'Token mix',
  cacheHit: 'Cache hit rate',
  count: 'Count',
  kinds4: { cr: 'Cache read', cw: 'Cache write', in: 'New input', out: 'Output' },
  ofCount: 'Share of tokens',
  ofCost: 'Share of cost',
  saved: (v) => `Without the cache you would pay about ${v} more`,
  trend: 'Trend',
  byHour: 'By hour',
  byDay: 'By day, click a bar for that day',
  byWeek: 'By week',
  drill: 'Click to see only this day',
  models: 'Models',
  colorNote: 'Colors show the machine',
  moreModels: (n, v) => `${s(n, 'more model')}, ${v} in total`,

  year: (y) => String(y),
  prevYear: 'Previous year',
  nextYear: 'Next year',
  yearHint: 'Click a day to see only that day',
  yearAria: (y) => `Usage for each day of ${y}, scrolls sideways`,
  yearFoot: (day) => `Scroll for the full year · records start ${day}`,
  shortMonth: (m) => MON[m - 1],
  clearTip: 'Click again to clear',
  nDays: (n) => s(n, 'day'),
  statUsed: 'with usage',
  statStreak: (today) => (today ? 'in a row, to today' : 'in a row, to yesterday'),
  statMost: (day) => `busiest day · ${day}`,
  hours: 'When you use it',
  byWeekday: (span) => `${span}, by weekday`,
  weekdays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  night: (pct) => `${pct} between 0:00 and 6:00`,
  ofSpan: (pct) => `${pct} of this period`,
  projects: 'Projects',
  nProjects: (n) => s(n, 'project'),
  nSessions: (n) => s(n, 'session'),
  noProject: 'No project recorded',
  noProjectTip: 'These records don’t name a project',
  total: (span, n, word) => `${span} · ${n}, ${word}`,
  sessionsGone: 'The session records for this period have been cleaned up. Only the totals are left.',

  quota: {
    note: 'Limits as each machine sees them. Machines signed in to the same account show the same limit, so don’t add them up.',
    left: (name, num) => `${num} left ${name}`,
    hours: (n) => `in the ${n}-hour limit`,
    weekly: 'this week', fableWeekly: 'for Fable this week', monthly: 'this month', bucket: 'in this limit',
    resets: (when) => `Resets ${when}`,
    at: (weekday, time) => `${weekday} ${time}`,
    over: 'At this pace it runs out before the reset',
    pace: (pct) => `At this pace you’ll reach about ${pct}% by the reset`,
    legend: 'Vertical line: time passed. Stripes: expected use.',
    here: 'Used on this machine in this window',
    old: (n) => `Read ${s(n, 'hour')} ago and may have changed`,
    expired: (pct) => `Was ${pct}% used at the last reading. It has reset since; waiting for Orca to update.`,
    past: 'Earlier periods', pastNote: 'How much was used', full: 'Full',
    partial: (day) => `Last read on ${day}, nothing after that`,
    pastSoon: 'The plugin records this from now on. Finished periods will show up here.',
    none: 'Providers without a limit', noneNote: 'Usage, last 7 days',
    empty: 'No usage in the last 7 days and no limits found.',
    why: {
      absent: 'Orca has no limit for this provider', 'no-window': 'No limit was reported', unavailable: 'The limit can’t be read on this machine', error: 'Couldn’t read the limit this time', 'cli-failed': 'Orca on this machine didn’t answer', 'not-read': 'Refresh to read the limit',
      'missing-credentials': 'Not signed in to an official account here, or using a relay', 'stale-token': 'The sign-in has expired. Sign in again in Orca.', 'cli-unavailable': 'Its command-line tool isn’t on this machine'
    }
  },

  share: {
    title: 'Share', kinds: { 1: 'Today', 7: '7 days', 30: '30 days', year: 'This year' },
    show: 'Show on image', name: 'Name on the image, editable', namePlaceholder: 'Your name',
    text: 'Post text', another: 'Try another', left: (n) => (n < 0 ? `${-n} over` : `${n} left`),
    toX: 'Share on X', save: 'Save image', busy: 'Drawing…',
    copied: (key) => `Image copied. When X opens, press ${key} to paste it, then post.`,
    openedOnly: 'The image couldn’t be copied. Click Save image, then drag it into X.',
    copiedOnly: 'Image copied, but the browser didn’t open.',
    failed: 'The image wasn’t copied and the browser didn’t open. You can save the image instead.',
    saved: 'Image saved.', notSaved: 'Not saved.', saveFailed: 'The image couldn’t be saved.',
    plugin: 'Orca plugin', busiest: (h) => `Busiest at ${h}:00`, week: (span) => `This week · ${span}`, rest: 'rest',
    worked: (n) => `${s(n, 'day')} at work`, lived: (n) => (n ? `${s(n, 'day')} off` : 'Leave some open circles'), mine: (y) => `My ${y}`, best: (day) => `Busiest day ${day}`,
    money: (usd, worth) => `${usd}, ${worth}`, worth: (goods) => `or ${goods}`,
    lines: {
      1: [
        (p) => `${p.tok} tokens of work with Orca ${dayEn(p)}${p.usd && `, about ${p.usd} at list prices, ${p.worth}`}.\nDone. Time for a proper dinner.`,
        (p) => `Busiest at ${p.peak}:00. ${p.tok} tokens ${dayEn(p)}${p.usd && `, about ${p.usd}`}.\nThe rest can wait until tomorrow.`,
        (p) => `Orca ran ${p.tok} tokens for me ${dayEn(p)}.\nI did the thinking, it did the running. Not a bad team.`,
        (p) => `Orca ate ${p.tok} tokens ${dayEn(p)}${p.usd && `, about ${p.usd}`}.\nIt’s full. My turn for dinner.`,
        (p) => p.goods && `Done for ${p.day || 'today'}. At list prices, Orca and I went through ${p.goods}.\nNothing to ride home on, but the work is finished.`,
        (p) => `My ${p.day || 'day'} with Orca as a clock: ${p.tok} tokens, one bar per hour.\nThe gaps are me having a life.`
      ],
      7: [
        (p) => `This week with Orca: ${p.tok} tokens${p.usd && `, about ${p.usd}, ${p.worth}`}.\n${p.rest ? `Took ${s(p.rest, 'day')} off. Worth it.` : 'No days off. I owe myself a weekend.'}`,
        (p) => `Seven cups, a little poured in each day. Orca and I got to ${p.tok} tokens this week.\nHow full were yours?`,
        (p) => `Orca’s weekly report: ${p.tok} tokens${p.usd && `, about ${p.usd}`}.\nMine: still alive.`,
        (p) => (p.calm < 0 ? '' : `Busiest on ${WEEKDAY[p.hot]}, quietest on ${WEEKDAY[p.calm]}. ${p.tok} tokens with Orca this week.\nNext week I’d like more ${WEEKDAY[p.calm]}s.`),
        (p) => `One me, one Orca, seven days, ${p.tok} tokens.\nSee you after the weekend.`,
        (p) => `Orca did the heavy lifting this week: ${p.tok} tokens.\nMy job is to put my phone on silent this weekend.`
      ],
      30: [
        (p) => `The last 30 days: ${p.work} at work, ${p.rest ? `${p.rest} off.` : 'none off. Next month I’m keeping a few for myself.'}\n${p.tok} tokens with Orca${p.usd && `, about ${p.usd}`}.`,
        (p) => `My month with Orca: ${p.tok} tokens${p.usd && `, ${p.worth}`}.\nBigger circles are busier days. I’d like more open ones next month.`,
        (p) => `Orca ran ${p.tok} tokens this month${p.usd && `, about ${p.usd} at list prices`}.\nNote to self: spend the saved time on yourself.`,
        (p) => `The biggest circle is ${p.best}. Orca and I both went hard that day.\n${p.rest ? `The best-looking ${p.rest === 1 ? 'one is the open one' : 'ones are the open ones'}.` : 'Not one open circle this month. I’ll fix that next month.'}`,
        (p) => `I gave Orca the heavy work this month: ${p.tok} tokens.\nI kept the light part: figuring out what to do.`,
        (p) => `${p.tok} tokens later, I’m still here, and so is my hair.\nThanks, Orca. Let’s slow down next month.`
      ],
      year: [
        (p) => `My ${p.year}: ${s(p.work, 'day')} of work with Orca, ${p.tok} tokens${p.usd && `, about ${p.usd}`}.\nNext year I want more time for myself.`,
        (p) => `A year with Orca in one picture: ${p.tok} tokens.\nBusiest day: ${p.best}.`,
        (p) => `${p.year}. The bright squares are Orca and me at work, ${s(p.work, 'day')} of them.\nThe dark ones are life.`,
        (p) => `My year in one line: ${s(p.work, 'day')}, ${p.tok} tokens, one Orca.\nThe other days were mine.`,
        (p) => p.goods && `At list prices, Orca and I went through ${p.goods} this year.\nThe best part was the evenings I finished on time.`,
        (p) => `If tokens were stars, Orca and I collected ${p.tok} this year.\nNext year: fewer late nights, more real stars.`
      ]
    }
  },

  careSetting: 'Kind words',
  careSettingSub: 'A short note when you rest, stay up late or work a lot. One a day at most.',
  careOn: 'On',
  careOff: 'Off',
  historySince: (day) => `Daily totals are kept in the plugin, so they stay after the original records are cleaned up. The earliest day is ${day}.`,
  historyFailed: 'The history couldn’t be saved. Days whose original records are cleaned up may be lost.',

  barToday: (v) => `Today ${v}`,
  barTip: (tok, usd) => `Today ${tok} · ≈${usd}`,
  barStale: '(can’t connect, showing last data)'
}

export const WORDS = { zh, en }
export const LANGS = ['auto', 'zh', 'en']

export const langOf = (choice, locale) => (WORDS[choice] ? choice : /^zh\b/i.test(locale || '') ? 'zh' : 'en')

// 面板当前语言；用 let 导出，切换后所有视图下次渲染就是新语言
export let L = en
export const useLang = (lang) => { L = WORDS[lang] || en }
