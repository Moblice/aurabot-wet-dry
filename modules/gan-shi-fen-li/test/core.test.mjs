import assert from 'node:assert/strict'
import test from 'node:test'
import {
  actorAccess,
  directResultText,
  filterEntryMatches,
  filterOverlapKeys,
  formatStatus,
  formatDuration,
  isActiveTask,
  isOpenTask,
  normalizeSettings,
  parseTaskId,
  pluginAccess,
  queuedReply,
  resolveTaskReference,
  replyDescribesTask,
  replyShowsQueued,
  roomKeyOf,
  startedReply,
  summarizeBrief,
  taskBoard,
  taskName,
  taskReferenceMatches,
  taskSummary,
  workerPrompt,
} from '../src/core.js'

const privateTarget = { platform: 'qq', botId: 'bot-1', type: 'private', id: '10001' }
const groupTarget = { platform: 'qq', botId: 'bot-1', type: 'group', id: '792670466' }
const otherGroupTarget = { platform: 'qq', botId: 'bot-1', type: 'group', id: '792670467' }

test('room key still matches the AuraBot room-key shape', () => {
  assert.equal(roomKeyOf(groupTarget), 'group:792670466#qq/bot-1')
})

test('filter entries match sender QQ numbers and group numbers only', () => {
  assert.equal(filterEntryMatches('10001', '10001', privateTarget), true)
  assert.equal(filterEntryMatches('10001', '10001', groupTarget), true)
  assert.equal(filterEntryMatches('group:792670466', '10001', groupTarget), true)
  assert.equal(filterEntryMatches('792670466', '10001', groupTarget), true)
  assert.equal(filterEntryMatches('qq:792670466', '10001', groupTarget), false)
  assert.equal(filterEntryMatches('group:792670466', '10001', privateTarget), false)
  assert.equal(filterEntryMatches('group:792670466', '10001', otherGroupTarget), false)
  assert.equal(filterEntryMatches('private:10001', '10001', privateTarget), false)
  assert.equal(filterEntryMatches('group:792670466#qq/bot-1', '10001', groupTarget), false)
  assert.equal(filterEntryMatches('群：792670466', '10001', groupTarget), true)
})

test('both switches off allows everyone even when old lists have entries', () => {
  const cfg = { whitelist: ['1'], blacklist: ['10001'], whitelistEnabled: false, blacklistEnabled: false }
  assert.equal(actorAccess(cfg, '10001', groupTarget).allowed, true)
  assert.equal(actorAccess(cfg, '99999', privateTarget).allowed, true)
})

test('whitelist switch allows listed QQ numbers or listed main groups', () => {
  const byQQ = { whitelistEnabled: true, whitelist: ['10001'] }
  assert.equal(actorAccess(byQQ, '10001', privateTarget).allowed, true)
  assert.equal(actorAccess(byQQ, '99999', groupTarget).allowed, false)
  assert.match(actorAccess(byQQ, '99999', groupTarget).reason, /白名单/u)

  const byGroup = { whitelistEnabled: true, whitelist: ['792670466'] }
  assert.equal(actorAccess(byGroup, '99999', groupTarget).allowed, true)
  assert.equal(actorAccess(byGroup, '99999', otherGroupTarget).allowed, false)
  assert.equal(actorAccess(byGroup, '99999', privateTarget).allowed, false)

  const empty = { whitelistEnabled: true, whitelist: [] }
  assert.equal(actorAccess(empty, '10001', privateTarget).allowed, false)
})

test('blacklist switch blocks listed QQ numbers or listed main groups', () => {
  const byQQ = { blacklistEnabled: true, blacklist: ['10001'] }
  assert.equal(actorAccess(byQQ, '10001', groupTarget).allowed, false)
  assert.equal(actorAccess(byQQ, '99999', groupTarget).allowed, true)

  const byGroup = { blacklistEnabled: true, blacklist: ['group:792670466'] }
  assert.equal(actorAccess(byGroup, '99999', groupTarget).allowed, false)
  assert.equal(actorAccess(byGroup, '792670466', privateTarget).allowed, true)
  assert.equal(actorAccess(byGroup, '792670466', otherGroupTarget).allowed, true)
})

test('both switches can be on together and the blacklist wins when both match', () => {
  const byGroupAndPerson = {
    whitelistEnabled: true,
    whitelist: ['group:792670466'],
    blacklistEnabled: true,
    blacklist: ['qq:555555'],
  }
  assert.equal(actorAccess(byGroupAndPerson, '555555', groupTarget).allowed, false)
  assert.equal(actorAccess(byGroupAndPerson, '777777', groupTarget).allowed, true)
  assert.equal(actorAccess(byGroupAndPerson, '777777', privateTarget).allowed, false)

  const byPerson = {
    whitelistEnabled: true,
    whitelist: ['qq:10001'],
    blacklistEnabled: true,
    blacklist: ['qq:20002'],
  }
  assert.equal(actorAccess(byPerson, '10001', privateTarget).allowed, true)
  assert.equal(actorAccess(byPerson, '20002', privateTarget).allowed, false)
  assert.equal(actorAccess(byPerson, '30003', privateTarget).allowed, false)
})

test('the same semantic QQ/group entry cannot appear on both lists', () => {
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['123'] }), [
    'qq:123',
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['qq:123'] }), ['qq:123'])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['group:123'] }), [
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['group:123'], blacklist: ['123'] }), [
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['qq:123'], blacklist: ['group:123'] }), [])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['张三'], blacklist: ['123'] }), [])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['qq:123'], blacklist: [] }), [])
})

test('ownerOnly defaults on, blocks non-owners and lets the owner bypass QQ filters', () => {
  const open = { whitelist: ['1'], blacklist: ['2'] }
  assert.equal(pluginAccess(open, '10001', privateTarget, 1).allowed, false)
  assert.match(pluginAccess(open, '10001', privateTarget, 1).reason, /仅主人/u)
  assert.equal(pluginAccess(open, '10001', privateTarget, 5).allowed, true)

  const filtered = {
    ownerOnly: true,
    whitelistEnabled: true,
    whitelist: ['qq:10001'],
    blacklistEnabled: true,
    blacklist: ['qq:99999'],
  }
  assert.equal(pluginAccess(filtered, '10001', privateTarget, 1).allowed, false)
  assert.equal(pluginAccess(filtered, '10001', privateTarget, 5).allowed, true)
  assert.equal(pluginAccess(filtered, '99999', privateTarget, 5).allowed, true)

  const relaxed = { ownerOnly: false, whitelistEnabled: true, whitelist: ['qq:10001'] }
  assert.equal(pluginAccess(relaxed, '10001', privateTarget, 1).allowed, true)
  assert.equal(pluginAccess(relaxed, '99999', privateTarget, 1).allowed, false)
})

test('settings normalize switches, QQ lists and numeric bounds', () => {
  const cfg = normalizeSettings({
    whitelistEnabled: 1,
    whitelist: '10001 10002\n10003',
    blacklistEnabled: false,
    blacklist: ['x'],
    maxRunning: 999,
    maxPerChat: 0,
    timeoutMinutes: 10,
    reuseSession: false,
    wakeMain: 0,
    ownerOnly: false,
  })
  assert.equal(cfg.whitelistEnabled, true)
  assert.deepEqual(cfg.whitelist, ['10001', '10002', '10003'])
  assert.equal(cfg.blacklistEnabled, false)
  assert.deepEqual(cfg.blacklist, ['x'])
  assert.equal(cfg.maxRunning, 100)
  assert.equal(cfg.maxPerChat, 1)
  assert.equal(cfg.timeoutMinutes, 10)
  assert.equal(cfg.reuseSession, false)
  assert.equal(cfg.wakeMain, true)
  assert.equal(cfg.ownerOnly, false)
  assert.equal(cfg.preset, 'aurabot-subagent')
  assert.equal('minAuthority' in cfg, false)
  assert.equal('maxResultChars' in cfg, false)
  assert.equal(normalizeSettings({}).ownerOnly, true)
})

test('task ids accept an optional # prefix and reject other text', () => {
  assert.equal(parseTaskId('#12'), '12')
  assert.equal(parseTaskId(' 7 '), '7')
  assert.equal(parseTaskId('task 3'), '')
  assert.equal(parseTaskId(''), '')
})

test('task references resolve by id, exact name and fuzzy keyword', () => {
  const rows = [
    { id: '3', instruction: '整理蓝鲸计划，输出报告', label: '群 792670466' },
    { id: '4', instruction: '只回复摸鱼测试成功', label: '私聊 tester' },
  ]
  assert.equal(resolveTaskReference(rows, '#3').task.id, '3')
  assert.equal(resolveTaskReference(rows, '4').task.id, '4')
  assert.equal(resolveTaskReference(rows, '蓝鲸').task.id, '3')
  assert.equal(resolveTaskReference(rows, '摸鱼').task.id, '4')
  assert.equal(resolveTaskReference(rows, '不存在的任务').task, null)
  assert.equal(taskReferenceMatches(rows[0], '摸鱼'), false)
})

test('ambiguous fuzzy references ask for a clearer name instead of guessing', () => {
  const rows = [
    { id: '3', instruction: '整理蓝鲸计划', label: '' },
    { id: '5', instruction: '整理蓝鲸资料', label: '' },
  ]
  const found = resolveTaskReference(rows, '蓝鲸')
  assert.equal(found.task, null)
  assert.match(found.error, /多个任务/u)
  assert.match(found.error, /#3/u)
  assert.match(found.error, /#5/u)
})

test('paused tasks are open but not active, and are marked resumable', () => {
  const paused = {
    id: '3',
    state: 'paused',
    instruction: '整理蓝鲸计划',
    createdAt: 0,
    startedAt: 1000,
    finishedAt: 5000,
  }
  assert.equal(isActiveTask(paused), false)
  assert.equal(isOpenTask(paused), true)
  assert.match(taskSummary(paused, 10_000), /#3 · 已暂停（可继续） · 整理蓝鲸计划/u)
  const panel = formatStatus([paused], { now: 10_000 })
  assert.match(panel, /暂停了 1 个/u)
})

test('queued tasks are open but not active, and report their queue state', () => {
  const queued = {
    id: '4',
    state: 'queued',
    instruction: '唱光年之外',
    createdAt: 1000,
    startedAt: 0,
    finishedAt: 0,
  }
  assert.equal(isActiveTask(queued), false)
  assert.equal(isOpenTask(queued), true)
  assert.match(taskSummary(queued, 5000), /#4 · 排队中（等前面的完成） · 唱光年之外/u)
  const panel = formatStatus(
    [
      { id: '3', state: 'running', instruction: '唱泡沫', createdAt: 0, startedAt: 1000 },
      queued,
    ],
    { now: 5000 },
  )
  assert.match(panel, /正在跑 1 个，排队 1 个/u)
})

test('queue reply names what is running now and says the new task will start later', () => {
  const running = { id: '3', instruction: '唱泡沫' }
  const waiting = { id: '4', instruction: '唱光年之外' }
  const reply = queuedReply(waiting, { active: [running], position: 1 })
  assert.match(reply, /任务 #4 先排上队/u)
  assert.match(reply, /现在先忙 #3（唱泡沫）/u)
  assert.match(reply, /前面的结束会自动开始/u)
  const second = queuedReply(waiting, { active: [running], position: 2 })
  assert.match(second, /前面还有 1 个排队的/u)
  const blockedElsewhere = queuedReply(waiting, { active: [], position: 1 })
  assert.match(blockedElsewhere, /现在后台名额满了/u)
})

test('main-chat queue replies are detected so no duplicate fallback is appended', () => {
  assert.equal(replyShowsQueued('好，光年之外先排着，等我忙完泡沫就开'), true)
  assert.equal(replyShowsQueued('等等，我先处理完泡沫，再自动接着唱光年之外'), true)
  assert.equal(replyShowsQueued('好的，光年之外'), false)
})

test('the main-chat task board lists open, paused and recently finished tasks', () => {
  const now = 100_000
  const rows = [
    {
      id: '3',
      state: 'running',
      instruction: '整理蓝鲸计划',
      user: '10001',
      label: '群 792670466',
      createdAt: now - 20_000,
      startedAt: now - 15_000,
    },
    {
      id: '4',
      state: 'paused',
      instruction: '只回复摸鱼测试成功',
      user: '10002',
      label: '私聊 tester',
      createdAt: now - 40_000,
      startedAt: now - 35_000,
      finishedAt: now - 10_000,
    },
    {
      id: '5',
      state: 'queued',
      instruction: '唱光年之外',
      user: '10001',
      label: '群 792670466',
      createdAt: now - 5_000,
    },
    {
      id: '1',
      state: 'completed',
      instruction: '写一份摘要',
      user: '10001',
      label: '群 792670466',
      createdAt: now - 90_000,
      startedAt: now - 80_000,
      finishedAt: now - 60_000,
    },
  ]
  const board = taskBoard(rows, { now })
  assert.match(board, /本会话后台任务/u)
  assert.match(board, /#3 · 执行中/u)
  assert.match(board, /#4 · 已暂停/u)
  assert.match(board, /#5 · 排队中/u)
  assert.match(board, /#1 · 已完成/u)
  assert.match(board, /发起人 QQ 10001/u)
  assert.match(board, /cancel \/ pause \/ resume/u)
  assert.match(board, /排队中的任务等前面空出名额会自动开始/u)
})

test('finished tasks older than the recent window drop out of the task board', () => {
  const now = 10_000_000
  const board = taskBoard(
    [
      {
        id: '1',
        state: 'completed',
        instruction: '旧任务',
        user: '1',
        createdAt: now - 10_000_000,
        finishedAt: now - 10_800_000,
      },
    ],
    { now },
  )
  assert.equal(board, '')
})

test('start reply tells the main chat what the subtask is doing', () => {
  const reply = startedReply({ id: '3', instruction: '整理蓝鲸计划，输出报告' })
  assert.match(reply, /任务 #3/u)
  assert.match(reply, /整理蓝鲸计划/u)
  assert.match(reply, /有结果我回来告诉你/u)
})

test('fallback briefs extract the first natural clause without truncation markers', () => {
  const raw =
    '清理刚才下载的 LOL 安装包：删除 /home/alice/Downloads/lol/ 目录下的文件（如果 /home/alice/Downloads/lol-intl/ 也有残留一并清理）。用 ls 确认目录已空或不存在，并报告删除了哪些文件、释放了多少空间。'
  const brief = summarizeBrief(raw)
  assert.equal(brief, '清理刚才下载的 LOL 安装包：删除 /home/alice/Downloads/lol/ 目录下的文件')
  assert.doesNotMatch(brief, /已截断/u)
  assert.equal(summarizeBrief(''), '你交代的后台任务')
  assert.equal(startedReply({ id: '8', instruction: raw, brief }).includes('已截断'), false)
})

test('main-chat replies are checked for whether they actually describe the task', () => {
  const task = { instruction: '执行 sleep 120，然后只回复完成' }
  assert.equal(replyDescribesTask('派上了，编号 #7', task), false)
  assert.equal(replyDescribesTask('好，我让后台去 sleep 120，完了告诉你', task), true)
  const readTask = { instruction: '读取 package.json 里的配置项，整理成简短说明' }
  assert.equal(replyDescribesTask('我让后台去读 package.json 里的配置项了', readTask), true)
  assert.equal(replyDescribesTask('好的，已经安排', readTask), false)
})

test('worker prompt includes a pause/resume continuation note', () => {
  const base = workerPrompt({ instruction: '继续测试' }, '/tmp/work')
  assert.doesNotMatch(base, /暂停后的继续/u)
  const same = workerPrompt({ instruction: '继续测试' }, '/tmp/work', {
    resumed: true,
    sameSession: true,
  })
  assert.match(same, /暂停后的继续/u)
  assert.match(same, /只做剩下的事/u)
  const newWindow = workerPrompt({ instruction: '继续测试' }, '/tmp/work', {
    resumed: true,
    sameSession: false,
  })
  assert.match(newWindow, /之前的干活窗口已经不可用/u)
})

test('results are not clipped and direct results use the human brief', () => {
  const text = `${'a'.repeat(300)}TAIL`
  const direct = directResultText({
    id: '3',
    state: 'completed',
    instruction: '检查 README，找出问题。验收标准：给出结论。',
    brief: '检查 README',
    result: text,
  })
  assert.match(direct, /后台任务 #3 已完成/u)
  assert.match(direct, /任务：检查 README/u)
  assert.ok(direct.includes(text))
  assert.doesNotMatch(direct, /已截断/u)
  assert.equal(taskName({ instruction: '  一段\n文字  ' }), '一段 文字')
  assert.equal(formatDuration(65_000), '1 分 5 秒')
})
