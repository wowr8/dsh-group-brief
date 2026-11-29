import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { createNativeSettingsRoute } from '../native-settings.mjs'

const PREFIX = '/api/wechat-brief'

function callRoute(route, { method = 'GET', path = '/state', headers = {}, payload, token } = {}) {
  const headerMap = { host: '127.0.0.1:10739', origin: 'http://127.0.0.1:10739', ...headers }
  if (payload !== undefined) headerMap['content-type'] = 'application/json'
  if (token) headerMap['x-wechat-brief-token'] = token
  const bodyText = payload === undefined ? '' : JSON.stringify(payload)
  const req = Readable.from(bodyText ? [Buffer.from(bodyText)] : [])
  req.method = method
  req.url = PREFIX + path
  req.headers = headerMap
  const chunks = []
  let status = 0
  const res = {
    writeHead(code) { status = code; return res },
    setHeader() { return res },
    end(chunk) { if (chunk) chunks.push(Buffer.from(chunk)) },
  }
  return Promise.resolve(route.handler(req, res)).then(() => {
    const text = Buffer.concat(chunks).toString('utf8')
    return { status, body: text ? JSON.parse(text) : null }
  })
}

const settings = {
  version: 2,
  global: { enabled: true },
  base: { account: { wechat: '', qq: '' }, formats: ['png', 'html', 'md'], bundleHtml: true },
  schedule: { enabled: false, slots: [{ start: '09:00', end: '12:00' }], skipWeekend: false, sessionId: '', groups: { wechat: [], qq: [] } },
  wechat: { enabled: true, groups: [], mode: 'all' },
  qq: { enabled: false, groups: [], mode: 'all' },
  advanced: {},
}
function fakeService() {
  return {
    paths: { accountsDir: 'E:/reports' },
    loadSettings: () => structuredClone(settings),
    saveSettings: patch => ({ ...structuredClone(settings), ...patch }),
    state: () => ({ ok: true, dataRoot: 'D:/Documents/xwechat_files', accounts: { wechat: [], qq: [] } }),
    reportRead: ({ date, file }) => ({ ok: true, date, file, text: '# 汇报 ' + (date ?? file) }),
    listGroups: ({ platform }) => ({ ok: true, platform, groups: [] }),
    setGroups: ({ platform, rooms }) => ({ ok: true, platform, total: rooms.length }),
    diagnostics: () => ({ ok: true, checks: [] }),
    reportsList: () => ({ ok: true, reports: [{ date: '2026-11-28', bytes: 2048 }] }),
    runs: () => [{ id: 'r1', at: '2026-11-28T01:00:00.000Z', result: 'ok' }],
    buildWindow: ({ daysBack }) => ({ start: 0, end: 1, daysBack }),
    runBrief: async () => ({ ok: true, platform: 'wechat', run: { id: 'r2', result: 'fail', groups: [] } }),
    saveQqKey: ({ uin, passphrase }) => passphrase === '?:a#Sm{f>hY,bPZY'
      ? { ok: true, uin: uin || '505102574', groups: 10 }
      : { ok: false, error: '口令不对：解不开 QQ 数据库的头几页。' },
  }
}

test('GET /state returns token and status', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route)
  assert.equal(out.status, 200)
  assert.match(out.body.token, /^[a-f0-9]{64}$/)
  assert.equal(out.body.settings.global.enabled, true)
  assert.equal(out.body.status.dataRoot, 'D:/Documents/xwechat_files')
})

test('POST without token is rejected', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { method: 'POST', path: '/settings/configure', payload: { global: { enabled: false } } })
  assert.equal(out.status, 403)
})

test('POST /qq/key saves a good passphrase and rejects a bad one', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const first = await callRoute(route)
  const bad = await callRoute(route, { method: 'POST', path: '/qq/key', payload: { passphrase: 'short' }, token: first.body.token })
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /口令不对/)
  const good = await callRoute(route, { method: 'POST', path: '/qq/key', payload: { passphrase: '?:a#Sm{f>hY,bPZY' }, token: first.body.token })
  assert.equal(good.status, 200)
  assert.equal(good.body.ok, true)
  assert.equal(good.body.groups, 10)
})

test('POST /qq/key rejects unknown fields and long passphrases', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const first = await callRoute(route)
  const evil = await callRoute(route, { method: 'POST', path: '/qq/key', payload: { passphrase: 'x', evil: 1 }, token: first.body.token })
  assert.equal(evil.status, 400)
  const tooLong = await callRoute(route, { method: 'POST', path: '/qq/key', payload: { passphrase: 'x'.repeat(129) }, token: first.body.token })
  assert.equal(tooLong.status, 400)
})

test('POST with token saves settings', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const first = await callRoute(route)
  const out = await callRoute(route, { method: 'POST', path: '/settings/configure', payload: { base: { formats: ['md'] } }, token: first.body.token })
  assert.equal(out.status, 200)
  assert.deepEqual(out.body.settings.base.formats, ['md'])
})

test('POST with unknown key is rejected', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const first = await callRoute(route)
  const out = await callRoute(route, { method: 'POST', path: '/settings/configure', payload: { evil: 1 }, token: first.body.token })
  assert.equal(out.status, 400)
})

test('GET /reports/read returns report text', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/reports/read?date=2026-11-28' })
  assert.equal(out.status, 200)
  assert.match(out.body.text, /2026-11-28/)
})

test('GET /reports/read rejects bad date', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/reports/read?date=xx' })
  assert.equal(out.status, 400)
})

test('GET /reports/read outside accountsDir is rejected', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/reports/read?file=C:/Windows/win.ini' })
  assert.equal(out.status, 403)
})

test('GET /reports/list returns archive list', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/reports/list' })
  assert.equal(out.status, 200)
  assert.equal(out.body.reports.length, 1)
})

test('GET /runs returns run records', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/runs' })
  assert.equal(out.status, 200)
  assert.equal(out.body.runs.length, 1)
})

test('POST /run needs token and runs the brief', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const denied = await callRoute(route, { method: 'POST', path: '/run', payload: {} })
  assert.equal(denied.status, 403)
  const first = await callRoute(route)
  const out = await callRoute(route, { method: 'POST', path: '/run', payload: { platform: 'wechat', daysBack: 0 }, token: first.body.token })
  assert.equal(out.status, 200)
  assert.equal(out.body.ok, true)
  assert.equal(out.body.run.id, 'r2')
})

test('POST /run rejects unknown platform', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const first = await callRoute(route)
  const out = await callRoute(route, { method: 'POST', path: '/run', payload: { platform: 'telegram' }, token: first.body.token })
  assert.equal(out.status, 400)
})

test('unknown route is rejected', async () => {
  const route = createNativeSettingsRoute({ getService: () => fakeService() })
  const out = await callRoute(route, { path: '/nope' })
  assert.equal(out.status, 404)
})
