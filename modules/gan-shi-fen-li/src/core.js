/** Pure helpers shared by the plugin and its tests. */

export const ACTIVE_STATES = new Set(['starting', 'running'])
export const OPEN_STATES = new Set(['starting', 'running', 'paused', 'queued'])

export const STATE_LABELS = {
  starting: '准备中',
  running: '执行中',
  paused: '已暂停',
  queued: '排队中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已停止',
  timeout: '已超时',
  interrupted: '已中断',
}

export const DEFAULT_SETTINGS = {
  ownerOnly: true,
  whitelistEnabled: false,
  whitelist: [],
  blacklistEnabled: false,
  blacklist: [],
  maxRunning: 2,
  maxPerChat: 1,
  timeoutMinutes: 30,
  workdir: '',
  preset: 'aurabot-subagent',
  reuseSession: true,
  wakeMain: true,
}

/** Build the same room key AuraBot uses for a chat target. */
export function roomKeyOf(target) {
  return `${target.type}:${encodeURIComponent(String(target.id))}#${target.platform}/${target.botId}`
}

export function isActiveTask(task) {
  return Boolean(task) && ACTIVE_STATES.has(task.state)
}

export function isOpenTask(task) {
  return Boolean(task) && OPEN_STATES.has(task.state)
}

export function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item ?? '').trim()).filter(Boolean)
  }
  if (typeof value === 'string') {
    return value.split(/[\s,，;；]+/u).map((item) => item.trim()).filter(Boolean)
  }
  return []
}

function clampInteger(value, fallback, min, max) {
  const number = Number(value)
  return Number.isFinite(number) ? Math.min(max, Math.max(min, Math.trunc(number))) : fallback
}

export function normalizeSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {}
  const flag = (input) => input === true || input === 1 || input === 'true'
  return {
    ownerOnly: value.ownerOnly !== false,
    whitelistEnabled: flag(value.whitelistEnabled),
    whitelist: normalizeList(value.whitelist),
    blacklistEnabled: flag(value.blacklistEnabled),
    blacklist: normalizeList(value.blacklist),
    maxRunning: clampInteger(value.maxRunning, DEFAULT_SETTINGS.maxRunning, 1, 100),
    maxPerChat: clampInteger(value.maxPerChat, DEFAULT_SETTINGS.maxPerChat, 1, 100),
    timeoutMinutes: clampInteger(
      value.timeoutMinutes,
      DEFAULT_SETTINGS.timeoutMinutes,
      1,
      1440,
    ),
    workdir: typeof value.workdir === 'string' ? value.workdir.trim() : '',
    preset:
      typeof value.preset === 'string' && value.preset.trim()
        ? value.preset.trim()
        : DEFAULT_SETTINGS.preset,
    reuseSession: value.reuseSession !== false,
    wakeMain: value.wakeMain !== false,
  }
}

function parseFilterEntry(entry) {
  let value = String(entry ?? '').trim().replace(/^@/u, '')
  if (!value) return null
  let kind = 'any'
  let id = value.replace(/^[#＃]/u, '')
  const prefixed = /^(qq|user|group|群)\s*[:：]\s*[#＃]?(\d+)$/iu.exec(value)
  if (prefixed) {
    kind = /^(?:group|群)$/iu.test(prefixed[1]) ? 'group' : 'qq'
    id = prefixed[2]
  }
  if (!/^\d+$/u.test(id)) return null
  return { kind, id }
}

function entryTokens(entry) {
  const parsed = parseFilterEntry(entry)
  if (!parsed) return []
  return parsed.kind === 'any'
    ? [`qq:${parsed.id}`, `group:${parsed.id}`]
    : [`${parsed.kind}:${parsed.id}`]
}

/**
 * Return canonical QQ/group tokens that appear on both lists. A bare number
 * means both a QQ number and a group number; qq: and group: entries narrow it
 * to one namespace. Validation rejects these overlaps in either switch state.
 */
export function filterOverlapKeys(settings) {
  const cfg = settings?.whitelistEnabled !== undefined ? settings : normalizeSettings(settings)
  const white = new Set((cfg.whitelist || []).flatMap(entryTokens))
  const black = new Set((cfg.blacklist || []).flatMap(entryTokens))
  return [...white].filter((key) => black.has(key))
}

/**
 * A filter entry is a sender QQ number or a group number. It is never a room
 * key, private-window ID, or child-session ID.
 * Accepted forms: 123456, qq:123456, group:123456 (群:123456 is also accepted).
 * Matching a group number requires the current main chat to be that group.
 */
export function filterEntryMatches(entry, userId, target) {
  const parsed = parseFilterEntry(entry)
  if (!parsed) return false
  const { kind, id } = parsed
  const sender = String(userId ?? '').trim()
  if (kind !== 'group' && id === sender) return true
  return Boolean(
    kind !== 'qq' &&
      target &&
      target.type === 'group' &&
      String(target.id ?? '') === id,
  )
}

/**
 * Whitelist / blacklist use sender QQ numbers and group numbers.
 * - both switches off: everyone may use the plugin
 * - whitelist on: only listed QQ numbers, or people talking in a listed group
 * - blacklist on: everyone except listed QQ numbers and listed groups
 * - both on: allowed when entries do not overlap; blacklist wins whenever a
 *   blacklist entry matches, even if a whitelist entry also matches
 */
export function actorAccess(settings, userId, target) {
  const cfg = settings?.whitelistEnabled !== undefined ? settings : normalizeSettings(settings)
  const id = String(userId ?? '').trim()
  if (!id) return { allowed: false, reason: '没有识别到发消息的 QQ 号。' }
  if (!cfg.whitelistEnabled && !cfg.blacklistEnabled) return { allowed: true, reason: '' }
  if (cfg.blacklistEnabled && cfg.blacklist.some((entry) => filterEntryMatches(entry, id, target))) {
    return { allowed: false, reason: '这个 QQ 号或当前群在干湿分离的黑名单里。' }
  }
  if (
    cfg.whitelistEnabled &&
    !cfg.whitelist.some((entry) => filterEntryMatches(entry, id, target))
  ) {
    return { allowed: false, reason: '这个 QQ 号和当前群都不在干湿分离的白名单里。' }
  }
  return { allowed: true, reason: '' }
}

/**
 * Full access check for this plugin.
 *
 * Background work can start a DSH session with host command/file tools, so the
 * public default is owner-only. When that gate is off, the QQ/group filters
 * decide who may use it.
 */
export function pluginAccess(settings, userId, target, authority) {
  const cfg = settings?.ownerOnly !== undefined ? settings : normalizeSettings(settings)
  if (cfg.ownerOnly) {
    if (Number(authority) >= 5) return { allowed: true, reason: '' }
    return {
      allowed: false,
      reason: '干湿分离目前仅主人可用（需要权限等级 5）。要放宽，请在插件配置里关闭「仅主人可用」。',
    }
  }
  return actorAccess(cfg, userId, target)
}

export function describeTarget(target) {
  if (!target) return '未知会话'
  if (target.type === 'private') return `私聊 ${target.id}`
  if (target.type === 'group') return `群 ${target.id}`
  return `频道 ${target.id}`
}

export function parseTaskId(value) {
  const text = String(value ?? '').trim().replace(/^[#＃]/u, '')
  return /^\d+$/u.test(text) ? text : ''
}

/**
 * Fallback user-facing summary when the model did not supply its own brief.
 * This is deliberately an extract, not a display truncation: no marker is
 * appended, and it is only used to pick the first natural clause of a task.
 */
export function summarizeBrief(value) {
  let text = String(value ?? '').replace(/\s+/gu, ' ').trim()
  if (!text) return '你交代的后台任务'
  const sentence = text.match(/^.*?[。！？!?]/u)
  if (sentence) text = sentence[0].trim()
  text = text.replace(/\s*(?:验收标准|验收要求|验收|要求|注意)\s*[:：].*$/u, '').trim()
  text = text.replace(/[。！？!?]+$/u, '').trim()
  text = text.replace(/\s*[（(][^（）()]{12,}[）)]\s*$/u, '').trim()
  return text || '你交代的后台任务'
}

export function formatDuration(ms) {
  const total = Math.max(0, Math.round(Number(ms) / 1000))
  if (total < 60) return `${total} 秒`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return seconds ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分钟`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`
}

export function taskName(task, max = 48) {
  const goal = String(task?.instruction || '').replace(/\s+/gu, ' ').trim()
  if (!goal) return '未命名任务'
  return goal.length > max ? `${goal.slice(0, max)}…` : goal
}

function normalizeReference(value, noise = false) {
  let text = String(value ?? '')
    .toLowerCase()
    .replace(/[#＃]/gu, '')
    .replace(/[\s，。！？、；：,.!?;:'"“”‘’（）()[\]【】·_\-—…/\\]+/gu, '')
  if (noise) text = text.replace(/(?:那个|这个|刚才的?|之前的?|任务|子任务|后台|一下|帮我|把它|它)/gu, '')
  return text
}

/** Match a numeric task id or a fuzzy piece of the task name / instruction. */
export function taskReferenceMatches(task, ref) {
  const id = parseTaskId(ref)
  if (id) return String(task.id) === id
  const query = normalizeReference(ref, true)
  if (!query) return false
  const haystack = normalizeReference(`${task.instruction || ''} ${task.label || ''}`, true)
  if (haystack.includes(query)) return true
  const tokens = String(ref ?? '')
    .split(/[\s,，、;；]+/u)
    .map((token) => normalizeReference(token, true))
    .filter(Boolean)
  return tokens.length > 1 && tokens.every((token) => haystack.includes(token))
}

export function resolveTaskReference(tasks, ref) {
  const rows = [...tasks]
  const value = String(ref ?? '').trim()
  if (!value) return { task: null, error: '', matches: [] }
  if (!rows.length) return { task: null, error: '当前没有可操作的后台任务。', matches: [] }
  const id = parseTaskId(value)
  let matches = id ? rows.filter((task) => String(task.id) === id) : []
  if (!matches.length) {
    const query = normalizeReference(value, true)
    if (!query) return { task: null, error: `没有找到任务「${value}」。`, matches: [] }
    const exact = rows.filter(
      (task) => normalizeReference(taskName(task, 500), true) === query,
    )
    if (exact.length === 1) matches = exact
    else matches = rows.filter((task) => taskReferenceMatches(task, value))
  }
  if (matches.length === 1) return { task: matches[0], error: '', matches }
  if (matches.length === 0) return { task: null, error: `没有找到任务「${value}」。`, matches: [] }
  const names = matches
    .slice(0, 6)
    .map((task) => `#${task.id}（${taskName(task, 24)}）`)
    .join('、')
  return {
    task: null,
    error: `「${value}」匹配到多个任务：${names}。请说编号或更具体的名字。`,
    matches,
  }
}

export function taskSummary(task, now = Date.now()) {
  const status = STATE_LABELS[task.state] || task.state
  const elapsed = formatDuration((task.finishedAt || now) - (task.startedAt || task.createdAt))
  const name = taskName(task, 40)
  const paused =
    task.state === 'paused'
      ? '（可继续）'
      : task.state === 'queued'
        ? '（等前面的完成）'
        : ''
  return `#${task.id} · ${status}${paused} · ${name}（${elapsed}）`
}

export function formatStatus(tasks, options = {}) {
  const now = options.now || Date.now()
  const limit = Math.max(1, Number(options.limit) || 12)
  const rows = [...tasks]
  const open = rows
    .filter(isOpenTask)
    .sort((a, b) => Number(b.id) - Number(a.id))
  const closed = rows
    .filter((task) => !isOpenTask(task))
    .sort((a, b) => Number(b.id) - Number(a.id))
  const listed = [...open, ...closed].slice(0, limit)
  if (listed.length === 0) return '当前会话没有干湿分离任务。'
  const active = rows.filter(isActiveTask).length
  const paused = rows.filter((task) => task.state === 'paused').length
  const queued = rows.filter((task) => task.state === 'queued').length
  const wait = [
    active ? `正在跑 ${active} 个` : '',
    paused ? `暂停了 ${paused} 个` : '',
    queued ? `排队 ${queued} 个` : '',
  ]
    .filter(Boolean)
    .join('，')
  return [...listed.map((task) => taskSummary(task, now)), wait ? `${wait}。` : '']
    .filter(Boolean)
    .join('\n')
}

function boardLine(task, now = Date.now()) {
  const status = STATE_LABELS[task.state] || task.state
  const when =
    isOpenTask(task) ? '' : task.finishedAt ? ` · ${formatDuration(now - task.finishedAt)}前` : ''
  return `- #${task.id} · ${status}${when} · ${taskName(task, 64)} · 发起人 QQ ${task.user || '未知'}`
}

/**
 * A compact system-provided view injected into the main chat so it always knows
 * which background tasks belong to the current conversation.
 */
export function taskBoard(tasks, options = {}) {
  const now = options.now || Date.now()
  const recentMs = Number(options.recentMs) || 2 * 60 * 60_000
  const rows = [...tasks]
  const open = rows
    .filter(isOpenTask)
    .sort((a, b) => Number(a.id) - Number(b.id))
    .slice(0, 12)
  const recent = rows
    .filter((task) => !isOpenTask(task) && task.finishedAt && now - task.finishedAt <= recentMs)
    .sort((a, b) => Number(b.id) - Number(a.id))
    .slice(0, 6)
  if (!open.length && !recent.length) return ''
  const lines = ['【干湿分离 · 本会话后台任务（系统资料，不是用户消息）】']
  if (open.length) {
    lines.push('当前任务：')
    for (const task of open) lines.push(boardLine(task, now))
    const hidden = rows.filter(isOpenTask).length - open.length
    if (hidden > 0) lines.push(`还有 ${hidden} 个任务没列出来，用 status 查。`)
  }
  if (recent.length) {
    lines.push('最近结束：')
    for (const task of recent) lines.push(boardLine(task, now))
  }
  lines.push(
    '用户用编号或模糊名字说停、暂停、继续时，就是指上面的任务；需要操作就调用 aura-tool-dry_task 的 cancel / pause / resume，ref 可传编号或名字里的关键词。排队中的任务等前面空出名额会自动开始，也可以用 cancel 取消。',
  )
  return lines.join('\n')
}

export function startedReply(task) {
  const name = task.brief || summarizeBrief(task.instruction)
  return `好，我已经把这件事放后台了（任务 #${task.id}）：${name}\n你接着聊，有结果我回来告诉你。`
}

export function queuedReply(task, { active = [], position = 0 } = {}) {
  const name = task.brief || summarizeBrief(task.instruction)
  const running = active
    .slice(0, 3)
    .map((item) => `#${item.id}（${taskName(item, 24)}）`)
    .join('、')
  const ahead = position > 1 ? `前面还有 ${position - 1} 个排队的，` : ''
  const now = running ? `现在先忙 ${running}` : '现在后台名额满了'
  return `好，任务 #${task.id} 先排上队：${name}\n${ahead}${now}，前面的结束会自动开始这个，不用你再喊；不想等就说停掉 #${task.id}。`
}

function compact(value) {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

/**
 * Best-effort check for whether a main-chat reply actually says what the
 * newly dispatched task is doing. Used only to decide whether to append the
 * concrete task summary to the outgoing message.
 */
export function replyDescribesTask(reply, task) {
  const goal = compact(task?.instruction)
  const said = compact(reply)
  if (!goal) return true
  if (goal.length < 4) return said.includes(goal)
  const grams = new Set()
  for (let index = 0; index < goal.length - 1; index++) grams.add(goal.slice(index, index + 2))
  let hits = 0
  for (const gram of grams) if (said.includes(gram)) hits++
  return hits >= Math.min(3, Math.ceil(grams.size * 0.25))
}

export function replyShowsQueued(reply) {
  return /(排队|排上|排着|等着|稍等|等.{0,8}(?:完|结束|空出|腾出)|先.{0,12}(?:忙|处理|完成|做完)|轮到|自动(?:开始|接着|继续))/u.test(
    String(reply ?? ''),
  )
}

export function resumedReply(task) {
  return `好，任务 #${task.id} 又继续在后台干上了：${taskName(task, 120)}。你先接着聊。`
}

export function workerPrompt(task, workdir, options = {}) {
  const goal = String(task.instruction || '').trim()
  return [
    '你是「干湿分离」安排的后台独立子会话，只负责把下面这一件活干完。',
    '主聊天仍在正常进行；不要试图陪聊、不要给对方发 QQ 消息、不要再次委派或创建新的子会话。',
    ...(options.resumed
      ? [
          options.sameSession
            ? '这是用户暂停后的继续。先核对当前会话里已经完成的部分，只做剩下的事，避免重复执行有副作用的操作。用户没有取消任务。'
            : '这是同一任务的继续，但之前的干活窗口已经不可用。先检查现状，只做没完成的部分，避免重复执行有副作用的操作。用户没有取消任务。',
        ]
      : []),
    `本次任务：${goal}`,
    workdir ? `工作目录：${workdir}` : '',
    '需要动手时直接使用当前可用的工具。只做完成这个任务所必需的操作，不要擅自扩大范围。',
    '完成后用简明中文给出最终结果：做了什么、实际结果、失败或未完成的部分、产物位置（如果有）。',
    '不要把未完成或未验证的事说成已经完成；不要输出内部思考过程或工具调用草稿。',
  ]
    .filter(Boolean)
    .join('\n')
}

export function directResultText(task) {
  const status = STATE_LABELS[task.state] || task.state
  const goal = task.brief || summarizeBrief(task.instruction)
  const result = task.result || task.detail || '（没有返回文字结果）'
  return `【干湿分离】后台任务 #${task.id} ${status}\n任务：${goal}\n${result}`
}

export function mainResultNote(task) {
  const status = STATE_LABELS[task.state] || task.state
  const goal = task.brief || summarizeBrief(task.instruction)
  const result = task.result || task.detail || '（没有返回文字结果）'
  return { goal, result, status }
}
