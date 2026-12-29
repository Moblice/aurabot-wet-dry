import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../src/index.js'

const wait = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

function makeHarness() {
  const dataDir = mkdtempSync(join(tmpdir(), 'eco-host-test-'))
  const workdir = join(dataDir, 'pond')
  const dshHome = join(dataDir, 'dsh')
  mkdirSync(workdir, { recursive: true })
  mkdirSync(join(dshHome, 'sessions', '--pond--'), { recursive: true })
  for (const id of ['session-a', 'session-b']) {
    const dir = join(dshHome, 'sessions', '--pond--', id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'session.v4.jsonl.zstd'), 'keep')
  }
  const settings = {
    ownerOnly: true,
    whitelistEnabled: false,
    whitelist: [],
    blacklistEnabled: false,
    blacklist: [],
    maxRunning: 1,
    maxPerChat: 1,
    growAfterTasks: 20,
    timeoutMinutes: 30,
    workdir,
    preset: 'aurabot-subagent',
    reuseSession: true,
    humanizePrivate: true,
    humanizeGroup: true,
    groupDispatch: 'auto',
    stockFish: true,
  }
  let wsSeq = 1
  let sessionSeq = 0
  const workspaces = [
    {
      id: 'ws-1',
      path: workdir,
      title: '鱼塘',
      sessionIds: ['session-a', 'session-b'],
      async setTitle(title) {
        this.title = title
      },
    },
  ]
  const archiveCalls = []
  const followups = []
  const renameCalls = []
  const registry = {
    archivedSessionIds: [],
    list: () => workspaces,
    async create(path, title) {
      const workspace = {
        id: 'ws-' + ++wsSeq,
        path,
        title: title || '鱼塘',
        sessionIds: [],
        async setTitle(next) {
          this.title = next
        },
      }
      workspaces.push(workspace)
      return workspace
    },
    async delete(id) {
      const index = workspaces.findIndex((item) => item.id === id)
      if (index < 0) return false
      workspaces.splice(index, 1)
      return true
    },
    async archiveSession(id) {
      archiveCalls.push(id)
    },
  }
  const controller = {
    async list() {
      return { items: [] }
    },
    async create({ workspaceId }) {
      const id = 'session-new-' + ++sessionSeq
      const workspace = workspaces.find((item) => item.id === workspaceId)
      if (workspace) workspace.sessionIds.push(id)
      return { sessionId: id }
    },
    async resolveAgent(id) {
      return {
        agent: {
          id,
          status: 'idle',
          session: { seq: 0, readEvents: async () => [] },
          cancel() {
            return Promise.resolve()
          },
          followup(message) {
            followups.push(String(message?.content?.[0]?.text || ''))
          },
          async whenIdle() {},
        },
      }
    },
    async rename(request) {
      renameCalls.push(request)
    },
  }
  const events = new Map()
  const routes = new Map()
  const rules = []
  let toolFactory
  let toolNames
  const chain = {
    alias() { return chain },
    description() { return chain },
    usage() { return chain },
    authority() { return chain },
    action() { return chain },
  }
  const timers = new Set()
  const ctx = {
    baseDir: dataDir,
    config: settings,
    configForBot: () => settings,
    scope: { isActive: true },
    dataDir: (name) => join(dataDir, name),
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    harness: { get: (name) => (name === 'workspaceRegistry' ? registry : name === 'sessionController' ? controller : null) },
    chat: { available: false },
    bots: { get: () => null },
    setTimeout(fn, ms) {
      const timer = setTimeout(() => {
        timers.delete(timer)
        fn()
      }, ms)
      timers.add(timer)
      return () => {
        clearTimeout(timer)
        timers.delete(timer)
      }
    },
    clearTimeout(timer) {
      if (typeof timer === 'function') timer()
      else clearTimeout(timer)
    },
    updateConfig() {},
    on(name, callback) {
      if (!events.has(name)) events.set(name, [])
      events.get(name).push(callback)
    },
    prompt: {
      section() { return () => {} },
      context() { return () => {} },
      turn() { return () => {} },
      append() { return () => {} },
    },
    command() { return chain },
    tool(factory, names) {
      toolFactory = factory
      toolNames = names
    },
    server: {
      post(path, handler) {
        routes.set(path, handler)
        return () => {}
      },
      async body(req) { return req?.body || {} },
    },
    rule(entry) {
      rules.push(entry)
      return () => {}
    },
  }
  return {
    ctx,
    settings,
    dataDir,
    dshHome,
    workdir,
    workspaces,
    archiveCalls,
    followups,
    renameCalls,
    routes,
    rules,
    events,
    tool: () => ({ factory: toolFactory, names: toolNames }),
    dispose() {
      for (const callback of events.get('dispose') || []) callback()
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

test('new fish windows get a standby turn so DSH can list them', async () => {
  const harness = makeHarness()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = harness.dshHome
  try {
    apply(harness.ctx)
    await wait(60)
    assert.ok(harness.followups.some((text) => /待命/u.test(text)))
    assert.ok(harness.renameCalls.some((request) => request.sessionId === 'session-new-1' && request.title === '#1鱼苗'))
    const state = JSON.parse(readFileSync(join(harness.ctx.dataDir('state.json')), 'utf8'))
    assert.equal(state.workers['1'].warmed, true)
  } finally {
    harness.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('stock switch archives/recreates idle windows and renovation removes session storage', async () => {
  const harness = makeHarness()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = harness.dshHome
  try {
    apply(harness.ctx)
    await wait(60)
    const initial = JSON.parse(readFileSync(join(harness.ctx.dataDir('state.json')), 'utf8'))
    assert.equal(Object.keys(initial.workers).length, 1)

    harness.settings.stockFish = false
    for (const callback of harness.events.get('config') || []) callback()
    await wait(30)
    const off = JSON.parse(readFileSync(join(harness.ctx.dataDir('state.json')), 'utf8'))
    assert.equal(Object.keys(off.workers).length, 0)
    assert.ok(harness.archiveCalls.length >= 1)

    harness.settings.stockFish = true
    for (const callback of harness.events.get('config') || []) callback()
    await wait(60)
    const on = JSON.parse(readFileSync(join(harness.ctx.dataDir('state.json')), 'utf8'))
    assert.equal(Object.keys(on.workers).length, 1)

    const route = harness.routes.get('/renovate')
    const rejected = await route({ body: {} })
    assert.equal(rejected.ok, false)
    const result = await route({ body: { confirm: true } })
    assert.equal(result.ok, true)
    assert.equal(result.deleted, 2)
    assert.equal(result.created, 1)
    assert.equal(existsSync(join(harness.dshHome, 'sessions', '--pond--', 'session-a')), false)
    assert.equal(existsSync(join(harness.dshHome, 'sessions', '--pond--', 'session-b')), false)
    assert.equal(harness.workspaces.length, 1)
    assert.equal(harness.workspaces[0].title, '鱼塘')
  } finally {
    harness.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('group start reply keeps the model line and never appends the task brief', async () => {
  const harness = makeHarness()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = harness.dshHome
  try {
    apply(harness.ctx)
    await wait(60)
    const groupTarget = { platform: 'qq', botId: 'bot-1', type: 'group', id: '792670466' }
    const where = {
      target: groupTarget,
      sessionId: 'session-g',
      session: {
        platformTurn: true,
        userId: '10001',
        userName: 'Owner',
        authority: 5,
        messageId: 'm-g1',
      },
      sourceMessage: (id) =>
        id === 'm-g1' ? { userId: '10001', authority: 5, text: '查证这张截图' } : undefined,
      actors: () => ['10001'],
    }
    const tools = harness.tool().factory(where)
    assert.equal(tools.length, 1)
    const started = await tools[0].execute({
      action: 'start',
      task: '查证这张微博截图内容是否属实，搜一下来源和事实',
      brief: '查证主人发的那张微博截图内容是否属实，搜一下来源和事实。',
    })
    assert.equal(started.ok, true)

    const event = {
      target: groupTarget,
      elements: [{ type: 'text', attrs: { content: '翻着呢，别催' } }],
    }
    for (const callback of harness.events.get('before-send') || []) callback(event)
    const sent = event.elements.map((el) => el.attrs?.content || '').join('')
    assert.equal(sent, '翻着呢，别催')

    // 空回复时才补一句不涉任务内容的占位
    harness.settings.maxRunning = 2
    harness.settings.maxPerChat = 2
    const second = await tools[0].execute({
      action: 'start',
      task: '查一下另一个链接',
      brief: '查一下另一个链接',
    })
    assert.equal(second.ok, true)
    const empty = { target: groupTarget, elements: [] }
    for (const callback of harness.events.get('before-send') || []) callback(empty)
    const placeholder = empty.elements.map((el) => el.attrs?.content || '').join('')
    assert.doesNotMatch(placeholder, /微博|另一个链接/u)
    assert.match(placeholder, /我先看看/u)
  } finally {
    harness.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})

test('group and private result replies follow the humanize switches', async () => {
  const harness = makeHarness()
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = harness.dshHome
  try {
    apply(harness.ctx)
    await wait(60)
    const sent = []
    const systemPrompts = []
    const chatTurns = []
    harness.ctx.chat.available = true
    harness.ctx.chat.sendSegments = async (room, elements) => {
      sent.push(elements.map((el) => el.attrs?.content || '').join(''))
      return true
    }
    harness.ctx.chat.runSystemTurn = async (name, title, prompt, opts) => {
      systemPrompts.push({ name, title, prompt, opts })
      return '查完了，就是那么回事'
    }
    harness.ctx.chat.runTurnInChat = async (room, prompt) => {
      chatTurns.push({ room, prompt })
      return { ok: true }
    }

    const groupTarget = { platform: 'qq', botId: 'bot-1', type: 'group', id: '792670466' }
    const groupWhere = {
      target: groupTarget,
      sessionId: 'session-g',
      session: {
        platformTurn: true,
        userId: '10001',
        userName: 'Owner',
        authority: 5,
        messageId: 'm-g1',
      },
      sourceMessage: () => ({ userId: '10001', authority: 5, text: '查一下' }),
      actors: () => ['10001'],
    }
    const groupTools = harness.tool().factory(groupWhere)
    const started = await groupTools[0].execute({
      action: 'start',
      task: '查证这张截图',
      brief: '查证这张截图',
    })
    assert.equal(started.ok, true)
    for (let i = 0; i < 40 && !sent.length; i++) await wait(25)
    assert.equal(systemPrompts.length, 1)
    assert.doesNotMatch(systemPrompts[0].prompt, /1～3 句/u)
    assert.match(systemPrompts[0].prompt, /话题不在这个任务上/u)
    assert.ok(
      harness.rules.some(
        (entry) => typeof entry === 'function' && /主会话硬规则/u.test(entry('private', {})),
      ),
    )
    assert.equal(systemPrompts[0].opts.roomTarget.id, '792670466')
    assert.equal(sent[0], '查完了，就是那么回事')

    // 关掉群聊拟人：直接发原始结果
    harness.settings.humanizeGroup = false
    harness.settings.maxPerChat = 2
    const second = await groupTools[0].execute({
      action: 'start',
      task: '再查一次',
      brief: '再查一次',
    })
    assert.equal(second.ok, true)
    for (let i = 0; i < 40 && sent.length < 2; i++) await wait(25)
    assert.equal(systemPrompts.length, 1)
    assert.match(sent[1], /再查一次/u)
    assert.doesNotMatch(sent[1], /查完了，就是那么回事/u)

    // 私聊：开关决定是唤醒主会话还是直接发结果
    const privateTarget = { platform: 'qq', botId: 'bot-1', type: 'private', id: '10001' }
    const privateWhere = {
      target: privateTarget,
      sessionId: 'session-p',
      session: {
        platformTurn: true,
        userId: '10001',
        userName: 'Owner',
        authority: 5,
        messageId: 'm-p1',
      },
      sourceMessage: () => ({ userId: '10001', authority: 5, text: '查一下' }),
      actors: () => ['10001'],
    }
    const privateTools = harness.tool().factory(privateWhere)
    harness.settings.maxPerChat = 5
    const p1 = await privateTools[0].execute({ action: 'start', task: '私聊任务一', brief: '私聊任务一' })
    assert.equal(p1.ok, true)
    for (let i = 0; i < 40 && !chatTurns.length; i++) await wait(25)
    assert.equal(chatTurns.length, 1)

    harness.settings.humanizePrivate = false
    const p2 = await privateTools[0].execute({ action: 'start', task: '私聊任务二', brief: '私聊任务二' })
    assert.equal(p2.ok, true)
    for (let i = 0; i < 40 && sent.length < 3; i++) await wait(25)
    assert.equal(chatTurns.length, 1)
    assert.match(sent[2], /私聊任务二/u)
  } finally {
    harness.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
  }
})
