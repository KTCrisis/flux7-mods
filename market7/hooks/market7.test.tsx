import { expect, mock, test } from 'claude-code/testing'

import { chart, frac, krakenPair, krakenQuote, price, sections, server, shellDir, spark, yahooQuotes } from './parse'

const PANE = {
  plugin: 'market7', component: 'Pane', requestId: 'market7',
  props: { title: 'market7', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} },
} as const

const DESK = {
  stocks: {
    date: '2026-11-28', slot: 472, n_candidates: 31, n_promising: 17,
    candidates: [{ ticker: 'HPE', name: 'Hewlett Packard', price: 42.76, fpe: 7.16, rel: 0.45, trend: [3, 6], buy: [11, 470.36], flags: [] }],
    promising: [{ ticker: 'ADSK', name: 'Autodesk', price: 251.88, fpe: 17.7, rg: 17, trend: [6, 6], buy: [1, 251.88], flags: ['promising'] }],
    positions: [{ ticker: 'NVDA', price: 150.49, fpe: 9.06, direction: '1', trend: [0, 6], flags: [], qty: 7, cost: 163.66, currency: 'USD', pnl_pct: -8.05 }],
  },
  crypto: {
    date: '2026-11-28', n: 32, inside: [{ coin: 'QNT', price: 141, vote: 5, m1: -0.2, hi: -0.5, state: 'dedans', since: '2026-09-23', level: 105, gap: -0.25, mvrv: null }],
    near: [{ coin: 'UNI', price: 4.72, vote: 2, m1: -0.27, hi: -0.54, state: 'dehors', since: '2026-11-01', level: 4.94, gap: 0.05, mvrv: null }],
    btc: { coin: 'BTC', spark: [80000, 75000, 70000, 64000, 59342.6], price: 59342.6, vote: 0, m1: -0.24, hi: -0.39, state: 'dehors', since: '2026-11-14', level: 73906, gap: 0.245, mvrv: { ratio: 1.13, zone: 'plutôt bas', pctile: 18 } },
    portfolio: { worth: 1019.1, assets: [{ asset: 'USD', qty: 764.65, price: 1, value: 764.65, cash: true, vote: null, state: null }] },
  },
  server: { books: [{ name: 'écran seul', value: 20000, start: 20000, since: '2026-11-27', lines: 0, cash: 20000, pending: ['+HPE'], ref: 0, missed: 0 }],
            plan: { tranches: 1, invested: 256.55, qty: 0.00428966, armed: false, pending: null } },
}

const SERVER_OUT = [
  '@@@ ibkr-bot/data/valuation/shadow-screen/state.json', '{"started":"2026-11-27","cash":20000,"lines":[],"pending":[{"side":"BUY","ticker":"HPE"}],"missed_sessions":0}',
  '@@@ ibkr-bot/data/valuation/shadow-screen/equity.csv', 'session,value_usd,cash_usd,n_lines,eurusd,ndx,spx,spx_ew,missed', '2026-11-27,20000,20000,0,1.1,1,1,100,0',
  '@@@ kraken-bot/alert_state/btc_tranches.json', '{"tranches":[{"amount":256.55,"qty":0.00428966}],"armed":false,"pending":null}',
].join('\n')

test('the pane reads the three sources and draws every section, on every surface', async ($, on) => {
  on('command.register', () => ({ value: { command: 'market' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  mock.clock(on)           // waits are held: a request's time limit never fires during the test
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('http.fetch', (_, e) => {
    const url = String(e.url)
    const text = url.includes('kraken') ? JSON.stringify({ error: [], result: { XXBTZUSD: { c: ['60000.0', '1'], o: '59000.0' } } })
      : JSON.stringify({ spark: { result: [{ symbol: 'NVDA', response: [{ meta: { regularMarketPrice: 152, regularMarketChangePercent: 1.2, regularMarketTime: 1795802400 } }] }] } })
    return { value: { ok: true, status: 200, text, headers: {} } }
  })
  on('process.run', (_, e) => {
    const cmd = String(e.argv[2] ?? '')
    const out = cmd.includes('run_valuation') ? JSON.stringify(DESK.stocks)
      : cmd.includes('trend_screen') ? JSON.stringify(DESK.crypto) : SERVER_OUT
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.command.run({ command: 'market', args: 'refresh', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /HPE/ }))?.text).toContain('Hewlett Packard')
    expect((await ui.find({ type: 'Text', text: /ADSK/ }))?.text).toContain('+17%')
    expect((await ui.find({ type: 'Text', text: /NVDA/ }))?.text).toContain('152.00')
    expect((await ui.find({ type: 'Text', text: /NVDA/ }))?.text).toContain('+1.2%')
    expect((await ui.find({ type: 'Text', text: /^BTC 60 000/ }))?.text).toContain('trend 0/6')
    expect(await ui.find({ type: 'Text', text: /cours en direct/ })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /entrée de la règle au-dessus de/ }))?.text).toContain('73 906 (+25%)')
    expect((await ui.find({ type: 'Text', text: /^tranches/ }))?.text).toContain('■□□□ 1/4')
    expect(await ui.find({ type: 'Text', text: /ordres \+HPE/ })).toBeTruthy()
    await ui.unmount()
  }
})

test('the server output is parsed into books and the plan', () => {
  const text = [
    '@@@ ibkr-bot/data/valuation/shadow/state.json', '{"started":"2026-11-27","cash":100,"lines":[1,2],"pending":[{"side":"BUY","ticker":"HPE"}],"missed_sessions":1}',
    '@@@ ibkr-bot/data/valuation/shadow/equity.csv', 'session,value_usd,cash_usd,n_lines,eurusd,ndx,spx,spx_ew,missed', '2026-11-27,5000,100,2,1.1,1,1,100,0', '2026-12-04,5250,100,2,1.1,1,1,102,1',
    '@@@ kraken-bot/alert_state/btc_tranches.json', '{"tranches":[{"amount":256,"qty":0.0043}],"armed":false,"pending":{"kind":"buy"}}',
  ].join('\n')
  expect(Object.keys(sections(text)).length).toBe(3)
  const s = server(text)
  const b = s.books[0]!
  expect(b.value).toBe(5250)
  expect(b.pending).toEqual(['+HPE'])
  expect(Math.round((b.ref ?? 0) * 100)).toBe(2)
  expect(s.plan?.tranches).toBe(1)
  expect(s.plan?.pending).toBe('buy')
})

test('formats and folder quoting', () => {
  expect(price(59342.64)).toBe('59 343')
  expect(price(0.01518)).toBe('0.0152')
  expect(frac(0.245)).toBe('+25%')
  expect(shellDir('~/ibkr-bot')).toBe('"$HOME/ibkr-bot"')
  expect(shellDir('~/x"; rm -rf ~')).toBe(null)
})


test('curves: blocks follow the series, braille draws the line and the levels', () => {
  expect(spark([1, 2, 3, 4, 5, 6, 7, 8], 8)).toBe('▁▂▃▄▅▆▇█')
  expect(spark([5], 8)).toBe('')
  const c = chart([10, 20, 30, 40], 4, 2, [25])
  expect(c.lo).toBe(10)
  expect(c.hi).toBe(40)
  expect(c.lines.length).toBe(2)
  expect(c.lines.every(l => [...l.text].length === 4)).toBe(true)
  expect(c.lines.some(l => l.isLevel.some(Boolean))).toBe(true)        // the level shows where the line is not
})


test('live quotes: Kraken and Yahoo answers', () => {
  expect(krakenPair('BTC')).toBe('XBTUSD')
  const k = krakenQuote('BTC', JSON.stringify({ error: [], result: { XXBTZUSD: { c: ['60000.0', '1'], o: '59000.0' } } }), 1)
  expect(k?.price).toBe(60000)
  expect(Math.round((k?.chg ?? 0) * 10)).toBe(17)
  expect(krakenQuote('XYZ', JSON.stringify({ error: ['EQuery:Unknown asset pair'] }), 1)).toBe(null)
  const y = yahooQuotes(JSON.stringify({ spark: { result: [{ symbol: 'HPE', response: [{ meta: { regularMarketPrice: 42.76, regularMarketChangePercent: 4.75, regularMarketTime: 10 } }] }] } }))
  expect(y.HPE).toEqual({ price: 42.76, chg: 4.75, at: 10000 })
})
