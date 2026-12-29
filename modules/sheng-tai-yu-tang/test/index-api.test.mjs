import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { apply } from '../src/index.js'

const target = { platform: 'qq', botId: 'bot-1', type: 'private', id: '10001' }
const groupTarget = { platform: 'qq', botId: 'bot-1', type: 'group', id: '792670466' }

function ownerWhere() {
  return {
    target,
    sessionId: 'session-1',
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
}

function groupWhere() {
  return {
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
      id === 'm-g1' ? { userId: '10001', authority: 5, text: '去看看这个链接' } : undefined,
    actors: () => ['10001'],
  }
}

function mockContext() {
  const dataDir = mkdtempSync(join(tmpdir(), 'eco-fishpond-test-'))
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
    workdir: '',
    preset: 'aurabot-subagent',
    reuseSession: true,
    humanizePrivate: true,
    humanizeGroup: true,
    groupDispatch: 'auto',
    stockFish: true,
  }
  const prompts = { section: new Map(), context: new Map(), turn: new Map(), appended: [] }
  const routes = new Map()
  const rules = []
  const harnessReads = []
  const events = new Map()
  let toolFactory
  let toolNames
  const chain = {
    alias() {
      return chain
    },
    description() {
      return chain
    },
    usage() {
      return chain
    },
    authority() {
      return chain
    },
    action() {
      return chain
    },
  }
  const ctx = {
    baseDir: dataDir,
    config: settings,
    configForBot: () => settings,
    scope: { isActive: true },
    dataDir: (name) => join(dataDir, name),
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    harness: {
      get(name) {
        harnessReads.push(name)
        return null
      },
    },
    chat: { available: false },
    bots: { get: () => null },
    setTimeout,
    updateConfig() {},
    on(name, callback) {
      if (!events.has(name)) events.set(name, [])
      events.get(name).push(callback)
    },
    prompt: {
      section(id, entry) {
        prompts.section.set(id, entry)
        return () => {}
      },
      context(id, entry) {
        prompts.context.set(id, entry)
        return () => {}
      },
      turn(id, entry) {
        prompts.turn.set(id, entry)
        return () => {}
      },
      append(chatId, text) {
        prompts.appended.push({ chatId, text })
        return () => {}
      },
    },
    command() {
      return chain
    },
    tool(factory, names) {
      toolFactory = factory
      toolNames = names
      return () => {}
    },
    server: {
      post(path, handler) {
        routes.set(path, handler)
        return () => routes.delete(path)
      },
      async body(req) {
        return req?.body || {}
      },
    },
    rule(entry) {
      rules.push(entry)
      return () => {}
    },
  }
  return {
    ctx,
    dataDir,
    settings,
    prompts,
    routes,
    rules,
    harnessReads,
    events,
    tool: () => ({ factory: toolFactory, names: toolNames }),
    dispose() {
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

test('plugin publishes through ctx.prompt and keeps ctx.tool per turn', async () => {
  const harness = mockContext()
  try {
    apply(harness.ctx)
    await new Promise((resolve) => setTimeout(resolve, 0))

    assert.ok(harness.prompts.section.has('pond-rules'))
    assert.ok(harness.prompts.context.has('pond-board'))
    assert.ok(harness.prompts.turn.has('pond-priority'))
    assert.doesNotMatch(harness.harnessReads.join(','), /agents/u)

    const { factory, names } = harness.tool()
    assert.deepEqual(names, ['dry_task'])
    assert.equal(typeof factory, 'function')

    const owner = ownerWhere()
    const ownerTools = factory(owner)
    assert.equal(ownerTools.length, 1)
    assert.doesNotMatch(ownerTools[0].description, /继续做会耽误聊天时/u)
    assert.match(ownerTools[0].description, /bash \/ read \/ write \/ edit/u)
    const ownerReply = await ownerTools[0].execute({ action: 'status' })
    assert.equal(ownerReply.ok, true)

    const ordinary = ownerWhere()
    ordinary.session.userId = '20002'
    ordinary.session.authority = 1
    ordinary.sourceMessage = () => ({ userId: '20002', authority: 1, text: '我也要跑' })
    ordinary.actors = () => ['20002']
    assert.deepEqual(factory(ordinary), [])

    const background = ownerWhere()
    background.session.platformTurn = false
    assert.deepEqual(factory(background), [])

    // The tool spec captured for the owner must re-check when it actually runs.
    owner.session.userId = '20002'
    owner.session.authority = 1
    owner.sourceMessage = () => ({ userId: '20002', authority: 1, text: '换成我发言' })
    owner.actors = () => ['20002']
    const stale = await ownerTools[0].execute({ action: 'status' })
    assert.equal(stale.ok, false)
    assert.match(stale.message, /仅主人|发起人|权限/u)

    const rules = harness.prompts.section.get('pond-rules')
    const board = harness.prompts.context.get('pond-board')
    const priority = harness.prompts.turn.get('pond-priority')
    assert.equal(typeof rules, 'function')
    assert.equal(typeof board, 'function')
    assert.equal(typeof priority, 'function')
    assert.match(rules(ownerWhere()), /生态鱼塘/u)
    // The fixed rule stays in the system prompt; the current-turn tool check
    // still hides the tool from the ordinary member.
    assert.match(rules(ordinary), /生态鱼塘/u)
    assert.equal(board(ordinary), '')
    assert.equal(typeof board(ownerWhere()), 'string')
    assert.match(priority(ownerWhere()), /生态鱼塘/u)
    assert.match(priority(ownerWhere()), /主会话硬规则/u)
    assert.match(priority(ownerWhere()), /bash \/ read \/ write \/ edit/u)
    assert.match(priority(ownerWhere()), /下载安装/u)
    assert.equal(priority(ordinary), '')
    assert.match(priority(ownerWhere()), /看链接/u)
    assert.ok(
      harness.rules.some(
        (entry) => typeof entry === 'function' && /主会话硬规则/u.test(entry('private', {})),
      ),
    )
    assert.ok(harness.rules.every((entry) => typeof entry !== 'function' || entry('autotelic', {}) === ''))

    // Group chats get their own rules and never see private fish naming.
    const group = groupWhere()
    assert.match(rules(group), /群聊接话规则/u)
    assert.match(rules(group), /绝对不能出现/u)
    assert.doesNotMatch(rules(group), /1～3 句/u)
    assert.match(priority(group), /群聊规则/u)
    assert.match(priority(group), /我先看看|我去看看/u)
    assert.match(priority(group), /这个有点慢，回头告诉你/u)
    assert.doesNotMatch(priority(group), /1～3 句/u)
    assert.match(board(group), /群聊内部/u)

    harness.settings.groupDispatch = 'off'
    assert.match(priority(group), /自动派活已关闭/u)
    const offStart = await factory(group)[0].execute({
      action: 'start',
      task: '查一下这个链接',
      brief: '查一下这个链接',
    })
    assert.equal(offStart.ok, false)
    assert.match(offStart.message, /自动派活已关闭/u)
  } finally {
    for (const callback of harness.events.get('dispose') || []) callback()
    harness.dispose()
  }
})

test('pond renovation route requires an explicit second confirmation', async () => {
  const harness = mockContext()
  try {
    apply(harness.ctx)
    await new Promise((resolve) => setTimeout(resolve, 0))
    const route = harness.routes.get('/renovate')
    assert.equal(typeof route, 'function')
    const unconfirmed = await route({ body: {} })
    assert.equal(unconfirmed.ok, false)
    assert.match(unconfirmed.message, /二次确认/u)
    const confirmed = await route({ body: { confirm: true } })
    assert.equal(confirmed.ok, false)
    assert.match(confirmed.message, /workspaceRegistry/u)
  } finally {
    for (const callback of harness.events.get('dispose') || []) callback()
    harness.dispose()
  }
})

test('custom panel loads and posts through the injected call helper', () => {
  const source = readFileSync(new URL('../client/panel.js', import.meta.url), 'utf8')
  assert.match(source, /\bcall\('\/renovate'/u)
  assert.doesNotMatch(source, /props\.call/u)
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useState: (value) => [value, () => {}],
  }
  const Panel = new Function('React', 'h', 'ui', 'call', source)(
    React,
    () => ({}),
    { Btn: () => null },
    () => ({}),
  )
  assert.equal(typeof Panel, 'function')
  const tree = Panel({ running: true, settings: { stockFish: true }, toast() {}, reload() {} })
  assert.ok(tree && typeof tree === 'object')
})
