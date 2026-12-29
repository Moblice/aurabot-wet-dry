import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  GROUP_INTERNAL_RE,
  actorAccess,
  directResultText,
  filterEntryMatches,
  filterOverlapKeys,
  findSessionDirectories,
  fishRoster,
  formatStatus,
  formatDuration,
  groupQueuedReply,
  groupQueuedToolMessage,
  groupReplacedToolMessage,
  groupResultText,
  groupStartedReply,
  groupStartedToolMessage,
  groupToolText,
  isActiveTask,
  isOpenTask,
  makeAdultFishName,
  normalizeSettings,
  parseTaskId,
  pickRandomFishSlot,
  pluginAccess,
  queuedReply,
  resolveFishReference,
  resolveTaskReference,
  resolveToolActor,
  replyDescribesTask,
  replyShowsDelayed,
  replyShowsQueued,
  roomKeyOf,
  sanitizeGroupText,
  startedReply,
  summarizeBrief,
  taskBoard,
  taskName,
  taskReferenceMatches,
  taskSessionTitle,
  taskSummary,
  taskUserLabel,
  taskWorkerLabel,
  taskWorkerPhrase,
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
  assert.equal(filterEntryMatches('user:alice', 'alice', privateTarget), true)
  assert.equal(filterEntryMatches('alice', 'alice', privateTarget), true)
  assert.equal(filterEntryMatches('group:room-1', 'alice', { ...groupTarget, id: 'room-1' }), true)
  assert.equal(filterEntryMatches('user:alice', 'alice', groupTarget), true)
  assert.equal(filterEntryMatches('group:room-1', 'alice', privateTarget), false)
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

test('the same semantic user/group entry cannot appear on both lists', () => {
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['123'] }), [
    'user:123',
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['qq:123'] }), ['user:123'])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['user:123'] }), [
    'user:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['123'], blacklist: ['group:123'] }), [
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['group:123'], blacklist: ['123'] }), [
    'group:123',
  ])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['qq:123'], blacklist: ['group:123'] }), [])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['张三'], blacklist: ['123'] }), [])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['qq:123'], blacklist: [] }), [])
  assert.deepEqual(filterOverlapKeys({ whitelist: ['alice'], blacklist: ['user:alice'] }), [
    'user:alice',
  ])
})

test('ownerOnly defaults on, blocks non-owners and lets the owner bypass user filters', () => {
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

test('resolveToolActor accepts only a verifiable current platform turn', () => {
  const owner = {
    target: privateTarget,
    session: {
      platformTurn: true,
      userId: '10001',
      userName: 'Owner',
      authority: 5,
      messageId: 'm-1',
    },
    sourceMessage: (id) =>
      id === 'm-1' ? { userId: '10001', authority: 5, text: '派个活' } : undefined,
    actors: () => ['10001'],
  }
  const ok = resolveToolActor(owner, normalizeSettings({ ownerOnly: true }))
  assert.equal(ok.allowed, true)
  assert.equal(ok.user, '10001')
  assert.equal(ok.authority, 5)

  const background = {
    ...owner,
    session: { ...owner.session, platformTurn: false },
  }
  assert.equal(resolveToolActor(background, normalizeSettings({ ownerOnly: true })).allowed, false)

  const taskTurn = { ...owner, task: true }
  assert.equal(resolveToolActor(taskTurn, normalizeSettings({ ownerOnly: true })).allowed, false)

  const commandTurn = { ...owner, viaCommand: true }
  assert.equal(resolveToolActor(commandTurn, normalizeSettings({ ownerOnly: true })).allowed, false)

  const missingSource = { ...owner, sourceMessage: () => undefined }
  assert.equal(resolveToolActor(missingSource, normalizeSettings({ ownerOnly: true })).allowed, false)

  const wrongSource = {
    ...owner,
    sourceMessage: () => ({ userId: '10001-stale', authority: 5, text: '旧消息' }),
  }
  assert.equal(resolveToolActor(wrongSource, normalizeSettings({ ownerOnly: true })).allowed, false)

  const missingActors = { ...owner, actors: () => [] }
  assert.equal(resolveToolActor(missingActors, normalizeSettings({ ownerOnly: true })).allowed, false)
})

test('resolveToolActor refuses an ordinary member after the owner in the same group', () => {
  const member = {
    target: groupTarget,
    session: {
      platformTurn: true,
      userId: '20002',
      userName: 'Member',
      authority: 1,
      messageId: 'm-2',
    },
    sourceMessage: () => ({ userId: '20002', authority: 1, text: '帮我跑个任务' }),
    actors: () => ['20002'],
  }
  const denied = resolveToolActor(member, normalizeSettings({ ownerOnly: true }))
  assert.equal(denied.allowed, false)
  assert.match(denied.reason, /仅主人/u)

  const mixed = {
    ...member,
    session: { ...member.session, userId: '10001', authority: 1 },
    sourceMessage: () => ({ userId: '10001', authority: 5, text: '主人和普通群友都在场' }),
    actors: () => ['10001', '20002'],
  }
  const mixedDenied = resolveToolActor(mixed, normalizeSettings({ ownerOnly: true }))
  assert.equal(mixedDenied.allowed, false)
  assert.match(mixedDenied.reason, /仅主人/u)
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
    growAfterTasks: 99999,
    reuseSession: false,
    humanizePrivate: 0,
    humanizeGroup: false,
    ownerOnly: false,
  })
  assert.equal(cfg.whitelistEnabled, true)
  assert.deepEqual(cfg.whitelist, ['10001', '10002', '10003'])
  assert.equal(cfg.blacklistEnabled, false)
  assert.deepEqual(cfg.blacklist, ['x'])
  assert.equal(cfg.maxRunning, 100)
  assert.equal(cfg.maxPerChat, 1)
  assert.equal(cfg.growAfterTasks, 10000)
  assert.equal(cfg.timeoutMinutes, 10)
  assert.equal(cfg.reuseSession, false)
  assert.equal(cfg.humanizePrivate, true)
  assert.equal(cfg.humanizeGroup, false)
  assert.equal(cfg.ownerOnly, false)
  assert.equal(cfg.preset, 'aurabot-subagent')
  assert.equal(cfg.groupDispatch, 'auto')
  assert.equal(cfg.stockFish, true)
  assert.equal('minAuthority' in cfg, false)
  assert.equal('maxResultChars' in cfg, false)
  assert.equal(normalizeSettings({}).ownerOnly, true)
  assert.equal(normalizeSettings({}).growAfterTasks, 20)
  assert.equal(normalizeSettings({ groupDispatch: 'off' }).groupDispatch, 'off')
  assert.equal(normalizeSettings({ groupDispatch: 'always' }).groupDispatch, 'always')
  assert.equal(normalizeSettings({ groupDispatch: 'bogus' }).groupDispatch, 'auto')
  assert.equal(normalizeSettings({ stockFish: false }).stockFish, false)
  assert.equal(normalizeSettings({}).stockFish, true)
  assert.equal(normalizeSettings({}).humanizePrivate, true)
  assert.equal(normalizeSettings({}).humanizeGroup, true)
  assert.equal(normalizeSettings({ wakeMain: false }).humanizePrivate, false)
  assert.equal(normalizeSettings({ humanizePrivate: false }).humanizePrivate, false)
  assert.equal(normalizeSettings({ humanizeGroup: false }).humanizeGroup, false)
})

test('task ids accept an optional # prefix and reject other text', () => {
  assert.equal(parseTaskId('#12'), '12')
  assert.equal(parseTaskId(' 7 '), '7')
  assert.equal(parseTaskId('task 3'), '')
  assert.equal(parseTaskId(''), '')
})

test('task references resolve by id, exact name and fuzzy keyword', () => {
  const rows = [
    { id: '3', worker: 3, workerKind: 'fish', instruction: '整理蓝鲸计划，输出报告', label: '群 792670466' },
    { id: '4', worker: 4, workerKind: 'fish', instruction: '只回复摸鱼测试成功', label: '私聊 tester' },
  ]
  assert.equal(resolveTaskReference(rows, '#3').task.id, '3')
  assert.equal(resolveTaskReference(rows, '4').task.id, '4')
  assert.equal(resolveTaskReference(rows, '1号鱼苗').task, null)
  assert.equal(resolveTaskReference(rows, '3号鱼苗').task.id, '3')
  assert.equal(resolveTaskReference(rows, '蓝鲸').task.id, '3')
  assert.equal(resolveTaskReference(rows, '摸鱼').task.id, '4')
  assert.equal(resolveTaskReference(rows, '不存在的任务').task, null)
  assert.equal(taskReferenceMatches(rows[0], '摸鱼'), false)
})

test('ambiguous fuzzy references ask for a clearer name instead of guessing', () => {
  const rows = [
    { id: '3', worker: 1, workerKind: 'fish', instruction: '整理蓝鲸计划', label: '' },
    { id: '5', worker: 2, workerKind: 'fish', instruction: '整理蓝鲸资料', label: '' },
  ]
  const found = resolveTaskReference(rows, '蓝鲸')
  assert.equal(found.task, null)
  assert.match(found.error, /多个任务/u)
  assert.match(found.error, /#1鱼苗/u)
  assert.match(found.error, /#2鱼苗/u)
})

test('paused tasks are open but not active, and are marked resumable', () => {
  const paused = {
    id: '3',
    worker: 2,
    workerKind: 'fish',
    state: 'paused',
    instruction: '整理蓝鲸计划',
    createdAt: 0,
    startedAt: 1000,
    finishedAt: 5000,
  }
  assert.equal(isActiveTask(paused), false)
  assert.equal(isOpenTask(paused), true)
  assert.match(taskSummary(paused, 10_000), /#2鱼苗 · 已暂停（可继续） · 整理蓝鲸计划/u)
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
  assert.match(taskSummary(queued, 5000), /排队 · 排队中（等前面的完成） · 唱光年之外/u)
  const panel = formatStatus(
    [
      { id: '3', state: 'running', instruction: '唱泡沫', createdAt: 0, startedAt: 1000 },
      queued,
    ],
    { now: 5000 },
  )
  assert.match(panel, /正在跑 1 个，排队 1 个/u)
})

test('queue reply names the busy fish fry and says the new task waits behind the pond', () => {
  const running = { id: '3', worker: 1, workerKind: 'fish', instruction: '唱泡沫' }
  const waiting = { id: '4', worker: 0, workerKind: 'fish', instruction: '唱光年之外' }
  const reply = queuedReply(waiting, {
    active: [running],
    position: 1,
    roomFish: [running],
  })
  assert.match(reply, /鱼塘鱼苗不够用了/u)
  assert.match(reply, /鱼塘1号鱼苗后面/u)
  assert.match(reply, /现在先忙 #1鱼苗（唱泡沫）/u)
  assert.match(reply, /前面的结束会自动开始/u)
  const second = queuedReply(waiting, { active: [running], position: 2 })
  assert.match(second, /前面还有 1 个排队的/u)
  const blockedElsewhere = queuedReply(waiting, { active: [], position: 1 })
  assert.match(blockedElsewhere, /现在鱼塘满了/u)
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
      worker: 1,
      workerKind: 'fish',
      state: 'running',
      instruction: '整理蓝鲸计划',
      user: '10001',
      userName: 'Alice',
      target: { platform: 'telegram', botId: 'bot-1', type: 'group', id: '792670466' },
      platform: 'telegram',
      label: '群 792670466',
      createdAt: now - 20_000,
      startedAt: now - 15_000,
    },
    {
      id: '4',
      worker: 2,
      workerKind: 'fish',
      state: 'paused',
      instruction: '只回复摸鱼测试成功',
      user: '10002',
      target: groupTarget,
      platform: 'qq',
      label: '私聊 tester',
      createdAt: now - 40_000,
      startedAt: now - 35_000,
      finishedAt: now - 10_000,
    },
    {
      id: '5',
      worker: 0,
      workerKind: 'fish',
      state: 'queued',
      instruction: '唱光年之外',
      user: '10001',
      target: groupTarget,
      platform: 'qq',
      label: '群 792670466',
      createdAt: now - 5_000,
    },
    {
      id: '1',
      worker: 1,
      workerKind: 'fish',
      state: 'completed',
      instruction: '写一份摘要',
      user: '10001',
      target: groupTarget,
      platform: 'qq',
      label: '群 792670466',
      createdAt: now - 90_000,
      startedAt: now - 80_000,
      finishedAt: now - 60_000,
    },
  ]
  const board = taskBoard(rows, { now })
  assert.match(board, /本会话后台任务/u)
  assert.match(board, /#1鱼苗 · 执行中/u)
  assert.match(board, /#2鱼苗 · 已暂停/u)
  assert.match(board, /排队 · 排队中/u)
  assert.match(board, /#1鱼苗 · 已完成/u)
  assert.match(board, /发起人 telegram Alice（10001）/u)
  assert.match(board, /发起人 QQ 10002/u)
  assert.match(board, /cancel \/ pause \/ resume/u)
  assert.match(board, /排队中的任务等前面空出鱼苗会自动开始/u)
})

test('old finished instructions stay out of /dry-status so they cannot be replayed into chat', () => {
  const now = 10_000_000
  const panel = formatStatus(
    [
      { id: '1', state: 'running', instruction: '现在还在跑', createdAt: now - 1000, startedAt: now - 1000 },
      {
        id: '2',
        state: 'completed',
        instruction: '旧任务里有 /home/alice/secret',
        createdAt: now - 10_000_000,
        startedAt: now - 10_000_000,
        finishedAt: now - 9_000_000,
      },
    ],
    { now },
  )
  assert.match(panel, /现在还在跑/u)
  assert.doesNotMatch(panel, /secret/u)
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

test('start reply tells the main chat which fish fry took the job', () => {
  const reply = startedReply({ id: '3', worker: 2, workerKind: 'fish', instruction: '整理蓝鲸计划，输出报告' })
  assert.match(reply, /鱼塘2号鱼苗/u)
  assert.doesNotMatch(reply, /任务 #3/u)
  assert.match(reply, /整理蓝鲸计划/u)
  assert.match(reply, /有结果我回来告诉你/u)
})

test('worker labels distinguish fish fry, shrimp and platform users', () => {
  assert.equal(taskWorkerLabel({ worker: 4, workerKind: 'fish' }), '#4鱼苗')
  assert.equal(taskWorkerPhrase({ worker: 4, workerKind: 'fish' }), '鱼塘4号鱼苗')
  assert.equal(
    taskSessionTitle({ worker: 4, workerKind: 'fish', instruction: '不要出现在窗口名里' }),
    '#4鱼苗',
  )
  assert.equal(taskSessionTitle({ workerKind: 'shrimp', instruction: '临时任务' }), '小虾米')
  assert.equal(taskWorkerLabel({ workerKind: 'shrimp' }), '小虾米')
  assert.equal(taskWorkerPhrase({ workerKind: 'shrimp' }), '小虾米')
  assert.equal(taskWorkerLabel({}), '')
  assert.equal(
    taskWorkerLabel({ worker: 4, workerKind: 'fish', workerAdult: '孔雀鱼·小桃' }),
    '孔雀鱼·小桃',
  )
  assert.equal(
    taskSessionTitle({ worker: 4, workerKind: 'fish', workerAdult: '孔雀鱼·小桃' }),
    '孔雀鱼·小桃',
  )
  assert.equal(
    taskWorkerLabel({ worker: 0, workerKind: 'fish', preferredFishLabel: '#4鱼苗' }),
    '#4鱼苗',
  )
  assert.equal(
    taskUserLabel({ target: { platform: 'telegram' }, user: '42', userName: 'Bob' }),
    'telegram Bob（42）',
  )
})

test('adult fish names use the ornamental-fish list and skip live names', () => {
  const first = makeAdultFishName(new Set(), () => 0)
  assert.match(first, /^[^·]+·[^·]+$/u)
  const second = makeAdultFishName(new Set([first]), () => 0)
  assert.notEqual(second, first)
  assert.match(second, /^[^·]+·[^·]+$/u)
})

test('fish references resolve by slot, base name and grown name', () => {
  const fishes = [
    { slot: 1, adult: '' },
    { slot: 2, adult: '孔雀鱼·小桃' },
  ]
  assert.equal(resolveFishReference(fishes, '#2鱼苗').fish.slot, 2)
  assert.equal(resolveFishReference(fishes, '2号鱼苗').fish.slot, 2)
  assert.equal(resolveFishReference(fishes, '孔雀鱼·小桃').fish.slot, 2)
  assert.equal(resolveFishReference(fishes, '小桃').fish.slot, 2)
  const missing = resolveFishReference(fishes, '#9鱼苗')
  assert.equal(missing.fish, null)
  assert.match(missing.error, /找不到/u)
})

test('fish dispatch picks a random free slot instead of always the first', () => {
  const slots = [1, 2, 3, 4]
  assert.equal(pickRandomFishSlot(slots, () => 0), 1)
  assert.equal(pickRandomFishSlot(slots, () => 0.25), 2)
  assert.equal(pickRandomFishSlot(slots, () => 0.5), 3)
  assert.equal(pickRandomFishSlot(slots, () => 0.999), 4)
  assert.equal(pickRandomFishSlot([], () => 0.5), 0)
})

test('fish roster shows growth progress, adult names and the runaway rule', () => {
  const roster = fishRoster(
    [
      { slot: 1, tasks: 2, adult: '' },
      { slot: 2, tasks: 20, adult: '孔雀鱼·小桃' },
    ],
    [
      {
        id: '1',
        worker: 1,
        workerKind: 'fish',
        state: 'running',
        brief: '整理蓝鲸计划',
        instruction: '整理蓝鲸计划',
        room: 'room-a',
      },
    ],
    { growAfterTasks: 20, room: 'room-a' },
  )
  assert.match(roster, /#1鱼苗：正在忙「整理蓝鲸计划」；已完成 2\/20 单/u)
  assert.match(roster, /#2鱼苗（现名：孔雀鱼·小桃）：闲着；已完成 20 单/u)
  assert.match(roster, /偷偷跑了/u)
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
    worker: 2,
    workerKind: 'fish',
    state: 'completed',
    instruction: '检查 README，找出问题。验收标准：给出结论。',
    brief: '检查 README',
    result: text,
  })
  assert.match(direct, /#2鱼苗 已完成/u)
  assert.match(direct, /任务：检查 README/u)
  assert.ok(direct.includes(text))
  assert.doesNotMatch(direct, /已截断/u)
  const grown = directResultText({
    id: '4',
    worker: 3,
    workerKind: 'fish',
    workerAdult: '孔雀鱼·小桃',
    grewTo: '孔雀鱼·小桃',
    state: 'completed',
    instruction: '检查 README',
    brief: '检查 README',
    result: '完成',
  })
  assert.match(grown, /鱼塘喜讯：#3鱼苗 长大了，现在叫「孔雀鱼·小桃」/u)
  assert.equal(taskName({ instruction: '  一段\n文字  ' }), '一段 文字')
  assert.equal(formatDuration(65_000), '1 分 5 秒')
})

function assertNoGroupInternal(text) {
  const match = String(text).match(GROUP_INTERNAL_RE)
  assert.equal(match, null, `不应出现内部字样 ${match?.[0]}：${text}`)
}

test('group replies and tool messages never expose the internal arrangement', () => {
  const task = {
    id: '8',
    worker: 2,
    workerKind: 'fish',
    state: 'completed',
    instruction: '查一下这个链接并整理结论',
    brief: '查一下这个链接',
    result: '链接可以打开，重点是三点。',
  }
  for (const text of [
    groupStartedReply(task),
    groupQueuedReply(task),
    groupStartedToolMessage(task),
    groupQueuedToolMessage(task),
    groupReplacedToolMessage(task),
    groupResultText(task),
    groupToolText('鱼塘已经满了（1/1 条鱼苗在跑），#1鱼苗还在排队，小虾米和后台任务/子会话都不能提'),
  ]) {
    assertNoGroupInternal(text)
  }
  assert.match(groupStartedReply(task), /我先看看/u)
  assert.match(groupQueuedReply(task), /这个有点慢，回头告诉你/u)
  assert.match(groupResultText(task), /链接可以打开/u)
  assert.match(groupResultText({ ...task, state: 'failed', result: '没打开' }), /没做完/u)
})

test('outbound group text rewrite removes internal words and keeps ordinary messages', () => {
  assert.equal(sanitizeGroupText('今天吃什么？'), '今天吃什么？')
  assert.equal(replyShowsDelayed('这个有点慢，回头告诉你'), true)
  assert.equal(replyShowsDelayed('我去看看'), false)
  const cleaned = sanitizeGroupText(
    '好，我去看看。\n已经交给#1鱼苗了，在鱼塘里排队呢。\n鱼塘喜讯：#2鱼苗长大了。',
  )
  assertNoGroupInternal(cleaned)
  assert.match(cleaned, /我去看看/u)
  assert.match(cleaned, /这个有点慢，回头告诉你/u)
  const replaced = sanitizeGroupText('已经停掉#1鱼苗了。')
  assertNoGroupInternal(replaced)
  assert.match(replaced, /先不做了/u)
})

test('pond renovation session lookup only returns DSH session directories', () => {
  const root = mkdtempSync(join(tmpdir(), 'eco-sessions-test-'))
  try {
    const project = join(root, '--home-moblic--')
    mkdirSync(join(project, 'session-11111111-1111-1111-1111-111111111111'), { recursive: true })
    mkdirSync(join(project, 'session-22222222-2222-2222-2222-222222222222'), { recursive: true })
    mkdirSync(join(project, 'not-a-session'), { recursive: true })
    writeFileSync(join(project, 'session-33333333-3333-3333-3333-333333333333'), 'not a dir')
    const found = findSessionDirectories(root)
    assert.deepEqual(
      found.map((row) => row.id).sort(),
      [
        'session-11111111-1111-1111-1111-111111111111',
        'session-22222222-2222-2222-2222-222222222222',
      ],
    )
    assert.ok(found.every((row) => row.path.startsWith(project)))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
