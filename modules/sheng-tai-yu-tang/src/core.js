/** Pure helpers shared by the plugin and its tests. */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CUTE_FISH_NAMES, FISH_SPECIES } from './fish-names.js'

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
  growAfterTasks: 20,
  timeoutMinutes: 30,
  workdir: '',
  preset: 'aurabot-subagent',
  reuseSession: true,
  humanizePrivate: true,
  humanizeGroup: true,
  groupDispatch: 'auto',
  stockFish: true,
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
    growAfterTasks: clampInteger(
      value.growAfterTasks,
      DEFAULT_SETTINGS.growAfterTasks,
      1,
      10000,
    ),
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
    humanizePrivate:
      value.humanizePrivate !== undefined
        ? value.humanizePrivate !== false
        : value.wakeMain !== false,
    humanizeGroup: value.humanizeGroup !== false,
    stockFish: value.stockFish !== false,
    groupDispatch: ['auto', 'always', 'off'].includes(value.groupDispatch)
      ? value.groupDispatch
      : DEFAULT_SETTINGS.groupDispatch,
  }
}

function parseFilterEntry(entry) {
  let value = String(entry ?? '').trim().replace(/^@/u, '')
  if (!value) return null
  const prefixed = /^(qq|user|group|群)\s*[:：]\s*[#＃]?([^\s:：]+)$/iu.exec(value)
  if (prefixed) {
    // qq: is kept as a legacy alias for a sender id. Matching is now
    // platform-neutral because Aurabot adapters expose non-QQ identifiers too.
    const kind = /^(?:group|群)$/iu.test(prefixed[1]) ? 'group' : 'user'
    return { kind, id: prefixed[2] }
  }
  const id = value.replace(/^[#＃]/u, '')
  if (!id || /[\s:：]/u.test(id)) return null
  return { kind: 'any', id }
}

function entryTokens(entry) {
  const parsed = parseFilterEntry(entry)
  if (!parsed) return []
  return parsed.kind === 'any'
    ? [`user:${parsed.id}`, `group:${parsed.id}`]
    : [`${parsed.kind}:${parsed.id}`]
}

/**
 * Return canonical user/group tokens that appear on both lists. A bare entry
 * means both a sender id and a chat/group id; user: and group: narrow it to one
 * namespace. Validation rejects these overlaps in either switch state.
 */
export function filterOverlapKeys(settings) {
  const cfg = settings?.whitelistEnabled !== undefined ? settings : normalizeSettings(settings)
  const white = new Set((cfg.whitelist || []).flatMap(entryTokens))
  const black = new Set((cfg.blacklist || []).flatMap(entryTokens))
  return [...white].filter((key) => black.has(key))
}

/**
 * A filter entry is a sender id or a chat/group id produced by the current
 * platform. It is never a room key, private-window ID, or child-session ID.
 * Accepted forms: 123456, abc123, user:abc123, group:123456 (群:123456 and
 * the legacy qq:123456 prefix are also accepted). Matching a group id requires
 * the current main chat to be that group.
 */
export function filterEntryMatches(entry, userId, target) {
  const parsed = parseFilterEntry(entry)
  if (!parsed) return false
  const { kind, id } = parsed
  const sender = String(userId ?? '').trim()
  if (kind !== 'group' && id === sender) return true
  return Boolean(
    kind !== 'user' &&
      target &&
      target.type === 'group' &&
      String(target.id ?? '') === id,
  )
}

/**
 * Whitelist / blacklist use the sender's platform user id and the current main
 * chat's platform id.
 * - both switches off: everyone may use the plugin
 * - whitelist on: only listed sender ids, or people talking in a listed group
 * - blacklist on: everyone except listed sender ids and listed groups
 * - both on: allowed when entries do not overlap; blacklist wins whenever a
 *   blacklist entry matches, even if a whitelist entry also matches
 */
export function actorAccess(settings, userId, target) {
  const cfg = settings?.whitelistEnabled !== undefined ? settings : normalizeSettings(settings)
  const id = String(userId ?? '').trim()
  if (!id) return { allowed: false, reason: '没有识别到发消息者的唯一用户 ID。' }
  if (!cfg.whitelistEnabled && !cfg.blacklistEnabled) return { allowed: true, reason: '' }
  if (cfg.blacklistEnabled && cfg.blacklist.some((entry) => filterEntryMatches(entry, id, target))) {
    return { allowed: false, reason: '这个用户或当前会话在生态鱼塘的黑名单里。' }
  }
  if (
    cfg.whitelistEnabled &&
    !cfg.whitelist.some((entry) => filterEntryMatches(entry, id, target))
  ) {
    return { allowed: false, reason: '这个用户和当前会话都不在生态鱼塘的白名单里。' }
  }
  return { allowed: true, reason: '' }
}

/**
 * Full access check for this plugin.
 *
 * Background work can start a DSH session with host command/file tools, so the
 * public default is owner-only. When that gate is off, the user/group filters
 * decide who may use it.
 */
export function pluginAccess(settings, userId, target, authority) {
  const cfg = settings?.ownerOnly !== undefined ? settings : normalizeSettings(settings)
  if (cfg.ownerOnly) {
    if (Number(authority) >= 5) return { allowed: true, reason: '' }
    return {
      allowed: false,
      reason: '生态鱼塘目前仅主人可用（需要权限等级 5）。要放宽，请在插件配置里关闭「仅主人可用」。',
    }
  }
  return actorAccess(cfg, userId, target)
}

/**
 * Re-check the tool caller from the current turn instead of trusting an
 * identity captured when an older tool registration was created.
 *
 * A tool call is only valid when it comes from one verifiable platform user
 * in a real chat turn, the source message belongs to that user, and every
 * sender currently taking part is allowed by this plugin. Background turns,
 * command turns, mixed or stale identities, and replayed native tools are
 * rejected.
 */
export function resolveToolActor(where, settings) {
  const target = where?.target
  const session = where?.session
  if (!target || !session) return { allowed: false, reason: '当前会话无法确认。' }
  if (where?.task === true || where?.viaCommand === true) {
    return { allowed: false, reason: '这个回合不能操作鱼塘，请在聊天的正常回合里重试。' }
  }
  if (session.platformTurn !== true) {
    return { allowed: false, reason: '这个回合不是来自可核验的聊天消息，不能操作鱼塘。' }
  }
  const userId = String(session.userId ?? '').trim()
  if (!userId) {
    return { allowed: false, reason: '本轮无法确认唯一发起人，请由一位用户单独发送要求。' }
  }
  const messageId = String(session.messageId ?? '').trim()
  if (!messageId) {
    return { allowed: false, reason: '本轮缺少可核验的消息 ID。' }
  }
  let source = null
  try {
    source =
      typeof where.sourceMessage === 'function' ? where.sourceMessage(messageId) : null
  } catch {
    source = null
  }
  if (!source || String(source.userId ?? '').trim() !== userId) {
    return { allowed: false, reason: '本轮发起人与当前发言人无法对应，请重新发送要求。' }
  }
  let actors = []
  try {
    actors = typeof where.actors === 'function' ? where.actors() : []
  } catch {
    actors = []
  }
  if (!Array.isArray(actors) || !actors.includes(userId)) {
    return { allowed: false, reason: '本轮发言记录与当前发起人不一致，不能操作鱼塘。' }
  }
  const authority = Math.min(
    Number(session.authority) || 0,
    Number(source.authority) || 0,
  )
  if (!(authority >= 1)) {
    return { allowed: false, reason: '无法核实当前发言人的权限等级。' }
  }
  const cfg = settings?.ownerOnly !== undefined ? settings : normalizeSettings(settings)
  const ids = new Set([userId, ...actors.map((id) => String(id ?? '').trim())])
  for (const id of ids) {
    if (!id) continue
    const access = pluginAccess(cfg, id, target, authority)
    if (!access.allowed) {
      return {
        allowed: false,
        reason: access.reason || '当前用户没有使用生态鱼塘的权限。',
      }
    }
  }
  return {
    allowed: true,
    reason: '',
    settings: cfg,
    target,
    user: userId,
    userName: String(session.userName ?? ''),
    authority,
    source,
  }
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

/** The fixed fish-pond slot name shown to users and used in tool replies. */
export function fishLabel(slot) {
  return slot ? `#${Number(slot)}鱼苗` : ''
}

export function pickRandomFishSlot(slots, random = Math.random) {
  if (!Array.isArray(slots) || !slots.length) return 0
  const roll = Number(random())
  const normalized = Number.isFinite(roll) ? Math.min(0.999999999, Math.max(0, roll)) : 0
  return slots[Math.floor(normalized * slots.length)]
}

export function taskWorkerLabel(task) {
  if (!task) return ''
  if (task.workerKind === 'shrimp') return '小虾米'
  if (task.workerAdult) return task.workerAdult
  if (!task.worker && task.preferredFishLabel) return task.preferredFishLabel
  return fishLabel(task.worker)
}

export function taskWorkerPhrase(task) {
  if (!task) return ''
  if (task.workerKind === 'shrimp') return '小虾米'
  if (task.workerAdult) return task.workerAdult
  if (!task.worker && task.preferredFishLabel) return task.preferredFishLabel
  return task.worker ? `鱼塘${Number(task.worker)}号鱼苗` : ''
}

/** The DSH sidebar title is deliberately just the worker name, not the task. */
export function taskSessionTitle(task) {
  return taskWorkerLabel(task) || '后台任务'
}

/**
 * Roll a grown-up fish name from the ornamental-fish list. Archived windows do
 * not participate in uniqueness, so callers pass only names live in the pond's
 * workspace (plus the fish in the pond itself).
 */
export function makeAdultFishName(usedNames, random = Math.random) {
  const used = usedNames instanceof Set ? usedNames : new Set(usedNames || [])
  const candidates = []
  for (const species of FISH_SPECIES) {
    for (const cute of CUTE_FISH_NAMES) candidates.push(`${species}·${cute}`)
  }
  for (let attempt = 0; attempt < 128; attempt++) {
    const candidate = candidates[Math.floor(random() * candidates.length)]
    if (candidate && !used.has(candidate)) return candidate
  }
  const available = candidates.filter((candidate) => !used.has(candidate))
  if (available.length) return available[Math.floor(random() * available.length)]
  const base = candidates[Math.floor(random() * candidates.length)]
  for (let suffix = 2; suffix < 100_000; suffix++) {
    const candidate = `${base}·${suffix}`
    if (!used.has(candidate)) return candidate
  }
  return `${base}·${Date.now()}`
}

export function fishReferenceMatches(fish, ref) {
  if (!fish) return false
  const query = normalizeReference(ref, true)
  if (!query) return false
  const haystack = normalizeReference(
    `${fish.adult || ''} ${fishLabel(fish.slot)} 鱼塘${fish.slot}号鱼苗 ${fish.slot}号鱼苗`,
    true,
  )
  return haystack.includes(query)
}

export function resolveFishReference(fishes, ref) {
  const rows = [...(fishes || [])]
  const value = String(ref ?? '').trim()
  if (!value) return { fish: null, error: '', matches: [] }
  if (!rows.length) {
    return { fish: null, error: '鱼塘里现在没有可用的鱼。', matches: [] }
  }
  const query = normalizeReference(value, true)
  const id = parseTaskId(value)
  if (id) {
    const bySlot = rows.filter((fish) => String(fish.slot) === id)
    if (bySlot.length === 1) return { fish: bySlot[0], error: '', matches: bySlot }
  }
  const exact = rows.filter((fish) => {
    if (!query) return false
    const adult = normalizeReference(fish.adult || '', true)
    const base = normalizeReference(fishLabel(fish.slot), true)
    const phrase = normalizeReference(`鱼塘${fish.slot}号鱼苗`, true)
    const numberPhrase = normalizeReference(`${fish.slot}号鱼苗`, true)
    return query === adult || query === base || query === phrase || query === numberPhrase
  })
  if (exact.length === 1) return { fish: exact[0], error: '', matches: exact }
  const matches = (exact.length ? exact : rows).filter((fish) =>
    fishReferenceMatches(fish, value),
  )
  if (matches.length === 1) return { fish: matches[0], error: '', matches }
  if (matches.length === 0) {
    return { fish: null, error: `鱼塘里找不到「${value}」这条鱼。`, matches: [] }
  }
  const names = matches
    .slice(0, 6)
    .map((fish) => fish.adult || fishLabel(fish.slot))
    .join('、')
  return {
    fish: null,
    error: `「${value}」匹配到多条鱼：${names}。请说得更具体些。`,
    matches,
  }
}

/** Human-readable sender identity; never assume the platform is QQ. */
export function taskUserLabel(task) {
  const platform = String(task?.target?.platform || task?.platform || '').trim()
  const platformName = !platform ? '未知平台' : platform === 'qq' ? 'QQ' : platform
  const name = String(task?.userName || '').trim()
  const id = String(task?.user || '').trim() || '未知 ID'
  return name ? `${platformName} ${name}（${id}）` : `${platformName} ${id}`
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
  if (id) {
    return (
      String(task.id) === id ||
      (task.workerKind !== 'shrimp' &&
        task.worker !== undefined &&
        task.worker !== null &&
        String(task.worker) === id)
    )
  }
  const query = normalizeReference(ref, true)
  if (!query) return false
  const baseFish = fishLabel(task.worker)
  const baseFishPhrase = task.worker ? `鱼塘${Number(task.worker)}号鱼苗` : ''
  const haystack = normalizeReference(
    `${task.instruction || ''} ${task.brief || ''} ${task.label || ''} ${task.userName || ''} ${baseFish} ${baseFishPhrase} ${taskWorkerLabel(task)} ${taskWorkerPhrase(task)}`,
    true,
  )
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
  let matches = []
  if (id) {
    const byFish = rows.filter(
      (task) =>
        isOpenTask(task) &&
        task.workerKind !== 'shrimp' &&
        task.worker !== undefined &&
        task.worker !== null &&
        String(task.worker) === id,
    )
    if (byFish.length === 1) return { task: byFish[0], error: '', matches: byFish }
    matches = rows.filter((task) => String(task.id) === id)
  }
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
    .map((task) => `${taskWorkerLabel(task) || '排队任务'}（${task.brief || summarizeBrief(task.instruction)}）`)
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
  const name = task.brief || summarizeBrief(task.instruction)
  const worker = taskWorkerLabel(task) || '排队'
  const paused =
    task.state === 'paused'
      ? '（可继续）'
      : task.state === 'queued'
        ? '（等前面的完成）'
        : ''
  return `${worker} · ${status}${paused} · ${name}（${elapsed}）`
}

export function formatStatus(tasks, options = {}) {
  const now = options.now || Date.now()
  const limit = Math.max(1, Number(options.limit) || 12)
  const recentMs = Number(options.recentMs) || 2 * 60 * 60_000
  const rows = [...tasks]
  const open = rows
    .filter(isOpenTask)
    .sort((a, b) => Number(b.id) - Number(a.id))
  // Do not replay old task instructions into chat: old briefs may contain local
  // paths or other text that the platform's outbound filter would block.
  const closed = rows
    .filter(
      (task) =>
        !isOpenTask(task) &&
        task.finishedAt &&
        now - Number(task.finishedAt) <= recentMs,
    )
    .sort((a, b) => Number(b.id) - Number(a.id))
  const listed = [...open, ...closed].slice(0, limit)
  if (listed.length === 0) return '当前会话没有生态鱼塘任务。'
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
  const worker = taskWorkerLabel(task) || '排队'
  const name = task.brief || summarizeBrief(task.instruction)
  return `- ${worker} · ${status}${when} · ${name} · 发起人 ${taskUserLabel(task)}`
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
  const lines = ['【生态鱼塘 · 本会话后台任务（系统资料，不是用户消息）】']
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
    '用户说“#1鱼苗”“1号鱼苗”或模糊名字要停、暂停、继续时，就是指上面的任务；需要操作就调用 aura-tool-dry_task 的 cancel / pause / resume，ref 可传鱼苗名、编号或名字里的关键词。排队中的任务等前面空出鱼苗会自动开始，也可以用 cancel 取消。',
  )
  return lines.join('\n')
}

/**
 * A compact fishpond roster for the main chat: who is alive, what they are
 * doing, and how close they are to growing up. Archived fish are intentionally
 * absent; the prompt can tell the user that an absent fish has run away.
 */
export function fishRoster(workers, tasks, options = {}) {
  const rows = [...(workers || [])]
    .filter((worker) => worker && worker.slot)
    .sort((a, b) => Number(a.slot) - Number(b.slot))
  if (!rows.length) {
    return [
      '【生态鱼塘 · 鱼塘名册（系统资料，不是用户消息）】',
      '- 鱼塘里现在没有可用的鱼苗。',
      '用户点到以前见过的鱼时，它可能已经归档跑掉了；不要拿别的鱼顶包，回一句“那条鱼偷偷跑了，换一条吧”。',
    ].join('\n')
  }
  const growAfter = Math.max(1, Number(options.growAfterTasks) || 20)
  const openByWorker = new Map()
  for (const task of tasks || []) {
    if (!isOpenTask(task) || task.workerKind === 'shrimp' || !task.worker) continue
    openByWorker.set(Number(task.worker), task)
  }
  const lines = ['【生态鱼塘 · 鱼塘名册（系统资料，不是用户消息）】']
  for (const worker of rows) {
    const base = fishLabel(worker.slot)
    const adult = String(worker.adult || '').trim()
    const done = Math.max(0, Number(worker.tasks) || 0)
    const label = adult ? `${base}（现名：${adult}）` : base
    const progress = adult ? `已完成 ${done} 单` : `已完成 ${done}/${growAfter} 单`
    const task = openByWorker.get(Number(worker.slot))
    if (task) {
      const elsewhere = options.room && task.room && task.room !== options.room
      if (elsewhere) {
        const state = task.state === 'paused' ? '暂停着' : '正在忙'
        lines.push(`- ${label}：${state}别的聊天；${progress}`)
      } else {
        const state =
          task.state === 'paused'
            ? '暂停着'
            : task.state === 'queued'
              ? '等着'
              : '正在忙'
        lines.push(
          `- ${label}：${state}「${task.brief || summarizeBrief(task.instruction)}」；${progress}`,
        )
      }
    } else {
      lines.push(`- ${label}：闲着；${progress}`)
    }
  }
  lines.push(
    '用户点到一条名册里没有的鱼时，多半是已经归档跑掉了；不要拿别的鱼顶包，直接回一句“那条鱼偷偷跑了，换一条吧”，再从名册里让用户挑一条。',
  )
  return lines.join('\n')
}

export function startedReply(task) {
  const name = task.brief || summarizeBrief(task.instruction)
  const worker = taskWorkerPhrase(task)
  const lead = worker ? `好，我已经把工作派给${worker}了：` : '好，我已经把这件事放后台了：'
  return `${lead}${name}\n你接着聊，有结果我回来告诉你。`
}

export function queuedReply(task, { active = [], position = 0, reason = 'pond', roomFish = [] } = {}) {
  const name = task.brief || summarizeBrief(task.instruction)
  const running = active
    .slice(0, 3)
    .map((item) => `${taskWorkerLabel(item) || '正在忙的任务'}（${item.brief || summarizeBrief(item.instruction)}）`)
    .join('、')
  const ahead = position > 1 ? `前面还有 ${position - 1} 个排队的，` : ''
  const desiredFish = roomFish.length
    ? taskWorkerPhrase(roomFish[0])
    : ''
  const lead =
    reason === 'perchat'
      ? `你这个聊天的鱼苗都忙着呢，${desiredFish ? `这条先排在${desiredFish}后面` : '这条先排着队'}`
      : `鱼塘鱼苗不够用了，${desiredFish ? `这条先排在${desiredFish}后面` : '这条先排着队'}`
  const now = running ? `现在先忙 ${running}` : '现在鱼塘满了'
  return `好，${lead}：${name}\n${ahead}${now}，前面的结束会自动开始，不用你再喊；不想等就说停掉它。`
}

export function groupStartedReply(task) {
  const name = task.brief || summarizeBrief(task.instruction)
  return `好，我先看看：${name}\n有结果我回来告诉你。`
}

export function groupQueuedReply(task) {
  const name = task.brief || summarizeBrief(task.instruction)
  return `好，这个有点慢，回头告诉你。\n${name}`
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

export function replyShowsDelayed(reply) {
  return /(回头|慢|稍后|稍等|等会儿?|一会儿|待会儿?|晚点|过会儿?)/u.test(String(reply ?? ''))
}

export function resumedReply(task) {
  const worker = taskWorkerPhrase(task) || '后台'
  return `好，${worker}又继续忙刚才那件活了：${task.brief || summarizeBrief(task.instruction)}。你先接着聊。`
}

export function workerPrompt(task, workdir, options = {}) {
  const goal = String(task.instruction || '').trim()
  return [
    '你是「生态鱼塘」鱼塘安排的后台独立子会话，只负责把下面这一件活干完。',
    '主聊天仍在正常进行；不要试图陪聊、不要给对方发聊天平台消息、不要再次委派或创建新的子会话。',
    '这个窗口可能做过别的任务；不要引用、复述或泄露之前任务的内容，也不要受之前任务影响。',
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
  const worker = taskWorkerLabel(task) || '后台任务'
  const grown = task.grewTo
    ? `\n鱼塘喜讯：${task.worker ? fishLabel(task.worker) : '这条鱼'} 长大了，现在叫「${task.grewTo}」。`
    : ''
  return `【生态鱼塘】${worker} ${status}\n任务：${goal}\n${result}${grown}`
}

export function mainResultNote(task) {
  const status = STATE_LABELS[task.state] || task.state
  const goal = task.brief || summarizeBrief(task.instruction)
  const result = task.result || task.detail || '（没有返回文字结果）'
  const worker = taskWorkerLabel(task) || ''
  return { goal, result, status, worker }
}

/**
 * Group chats must never expose the internal worker/fish-pond arrangement.
 * These helpers keep tool replies and the direct-send fallback free of terms
 * such as 鱼苗 / 鱼塘 / 小虾米 / 后台任务 / 子会话 / 排队.
 */
export const GROUP_INTERNAL_RE = /(?:鱼苗|鱼塘|小虾米|后台任务|子会话|排队)/u

export function groupToolText(text) {
  return String(text ?? '')
    .replace(/(?:鱼塘)?\s*[#＃]?\d+\s*号?鱼苗/gu, '这件事')
    .replace(/小虾米/gu, '临时安排')
    .replace(/鱼塘/gu, '这边')
    .replace(/后台任务/gu, '任务')
    .replace(/子会话/gu, '处理')
    .replace(/鱼苗/gu, '这件事')
    .replace(/排队/gu, '稍候')
}

export function groupStartedToolMessage(task) {
  const brief = task.brief || summarizeBrief(task.instruction)
  return `已经收到。请用当前人格自然回一句（例如“我去看看，回头告诉你”），只讲要做什么和关键对象/文件：${brief}。不要提任何内部安排、编号或等待顺序，也不要贴任务书、JSON 或内部字样；如果刚才已经自然回过，就不用重复。然后继续聊天，不要等待或轮询。`
}

export function groupQueuedToolMessage(task) {
  const brief = task.brief || summarizeBrief(task.instruction)
  return `这件事会慢一点。请用当前人格用一句人话告诉对方：这个有点慢，回头告诉你。不要提任何内部安排、编号或等待顺序，也不要贴任务书、JSON 或内部字样。给用户看的简述：${brief}。然后继续聊天，不要等待或轮询。`
}

export function groupReplacedToolMessage(task) {
  const brief = task.brief || summarizeBrief(task.instruction)
  return `已经收到，之前那件先不做了。请用当前人格自然地告诉对方换成这件要做什么：${brief}。不要提任何内部安排、编号或等待顺序，也不要贴任务书、JSON 或内部字样。然后继续聊天。`
}

export function groupResultText(task) {
  const status = STATE_LABELS[task.state] || task.state
  const goal = task.brief || summarizeBrief(task.instruction)
  const result = task.result || task.detail || '（没有返回文字结果）'
  if (task.state === 'completed') return `「${goal}」有结果了：${result}`
  return `「${goal}」这次没做完（${status}）：${result}`
}

/**
 * Last-resort rewrite for an outbound group message that still mentions the
 * internal arrangement. Ordinary group chat about real fish is untouched
 * because callers only invoke this while a dispatch/result notice is active.
 */
export function sanitizeGroupText(value) {
  const text = String(value ?? '')
  if (!GROUP_INTERNAL_RE.test(text)) return text
  const lines = text.split('\n')
  const out = []
  for (const line of lines) {
    if (!GROUP_INTERNAL_RE.test(line)) {
      out.push(line)
      continue
    }
    if (/(长大了|喜讯|长得|观赏鱼)/u.test(line)) continue
    let replacement = '我去看看，回头告诉你。'
    if (/(排队|排上|排着|满了|前面还有|等.{0,4}(?:空|忙完|结束|完成)|稍候)/u.test(line)) {
      replacement = '这个有点慢，回头告诉你。'
    } else if (/(停掉|停止|取消|暂停|不做了|换掉|替换|别做)/u.test(line)) {
      replacement = '那个先不做了。'
    }
    if (out[out.length - 1] !== replacement) out.push(replacement)
  }
  const cleaned = out.join('\n').trim()
  return cleaned || '这个有点慢，回头告诉你。'
}

/**
 * Locate persisted DSH session directories under `<DSH_HOME>/sessions`.
 * Returned ids are the directory names (for example `session-<uuid>`), which
 * are the same ids used by the workspace ledger and the session controller.
 */
export function findSessionDirectories(root, options = {}) {
  const found = []
  const maxDepth = Number.isInteger(options.maxDepth) ? options.maxDepth : 2
  const visit = (dir, depth) => {
    let entries = []
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const path = join(dir, entry.name)
      if (/^session-[A-Za-z0-9-]+$/u.test(entry.name)) {
        found.push({ id: entry.name, path })
        continue
      }
      if (depth < maxDepth) visit(path, depth + 1)
    }
  }
  visit(root, 0)
  return found
}
