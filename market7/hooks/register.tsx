// market7: the day's market reading in a pane. Three sources, all read-only:
//   the stock valuation screen   <stocks_dir>/run_valuation.py --json     (candidates, promising, positions)
//   the crypto trend screen      <crypto_dir>/tools/trend_screen.py --json (inside, near entry, Bitcoin, account)
//   the server                   the shadow books and the Bitcoin tranche plan, by ssh `cat`
// It never trades and never writes to those tools: it shows what they print.

import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Coin, Crypto, Desk, Pick, Position, Stocks } from '../types'
import { clock, fixed, frac, lpad, money, pad, pct, price, remoteCommand, server, shellDir } from './parse'

const PANE = 'market7'
const EMPTY: Desk = { stocks: null, crypto: null, server: null, errors: [], at: 0, busy: false }
const desk = atom({ plugin: 'market7', key: 'desk' } as const, EMPTY, { shape: 'desk-1' })

const GREEN = '#5fd787'
const RED = '#ff5f5f'
const AMBER = '#ffaf00'
const CYAN = '#5fd7ff'

type Options = { stocks_dir: string; crypto_dir: string; server_env: string; refresh_minutes: number }

let tick: { cancel: () => void } | undefined
let loading = false

// ── Reading the sources ──────────────────────────────────────────

async function runJson($: Engine, script: string, timeoutMs: number): Promise<unknown> {
  const r = await $.process.run(['sh', '-c', script], { timeoutMs })
  if (r.exitCode !== 0) throw new Error(((r.stderr || `exit ${r.exitCode}`).trim().split('\n').pop() ?? '').slice(0, 120))
  return JSON.parse(r.stdout)
}

async function load($: Engine, o: Options): Promise<void> {
  if (loading) return
  loading = true
  await update($, desk, d => ({ ...d, busy: true }))
  const errors: string[] = []
  const stocksDir = shellDir(o.stocks_dir)
  const cryptoDir = shellDir(o.crypto_dir)
  const envFile = shellDir(o.server_env)
  const [stocks, crypto, srv] = await Promise.all([
    stocksDir === null ? null : runJson($, `cd ${stocksDir} && .venv/bin/python run_valuation.py --json --no-record --top 6`, 300_000)
      .then(v => v as Stocks).catch(e => { errors.push(`actions : ${String(e?.message ?? e)}`); return null }),
    cryptoDir === null ? null : runJson($, `cd ${cryptoDir} && .venv/bin/python tools/trend_screen.py --json`, 300_000)
      .then(v => v as Crypto).catch(e => { errors.push(`crypto : ${String(e?.message ?? e)}`); return null }),
    envFile === null ? null : $.process.run(['sh', '-c',
      `. ${envFile} 2>/dev/null; [ -n "$SERVER" ] || exit 3; ` +
      `ssh -o BatchMode=yes -o ConnectTimeout=10 "$SERVER" '${remoteCommand()}'`], { timeoutMs: 60_000 })
      .then((r: { exitCode: number; stdout: string }) => (r.exitCode === 3 ? null : r.exitCode === 0 ? server(r.stdout) : (() => { throw new Error(`ssh exit ${r.exitCode}`) })()))
      .catch((e: unknown) => { errors.push(`serveur : ${String((e as Error)?.message ?? e)}`); return null }),
  ])
  await update($, desk, d => ({
    // a source that failed keeps its last reading rather than blanking the pane
    stocks: stocks ?? d.stocks, crypto: crypto ?? d.crypto, server: srv ?? d.server,
    errors, at: Date.now(), busy: false,
  }))
  loading = false
}

const watch = ($: Engine, o: Options): void => {
  if (tick === undefined) tick = $.clock.every(Math.max(5, o.refresh_minutes) * 60_000, () => void load($, o))
}
const rest = (): void => { tick?.cancel(); tick = undefined }

async function show($: Engine, o: Options, force: boolean): Promise<void> {
  await $.ui.open({ id: PANE, title: 'market7', rows: 40 })
  watch($, o)
  const d = await read($, desk)
  if (force || Date.now() - d.at > Math.max(5, o.refresh_minutes) * 60_000) await load($, o)
}

// ── Drawing ──────────────────────────────────────────────────────

const trendColor = (up: number | undefined, n: number | undefined) =>
  !n ? undefined : up! * 2 > n ? GREEN : up! * 2 < n ? RED : undefined
const signColor = (x: number | null | undefined) => (x === null || x === undefined ? undefined : x >= 0 ? GREEN : RED)

export const register: Register = (on, options) => {
  const o = options as unknown as Options

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    watch($, o)                       // after a reload the pane is still open and the timer is gone
    const d = await read($, desk)
    const w = Math.max(40, (e.props.bodyColumns ?? 80) - 2)
    const name = Math.max(8, Math.min(22, w - 50))
    const head = (t: string) => <Text bold color={CYAN}>{t}</Text>
    const dim = (t: string) => <Text dimColor>{t}</Text>

    const pick = (m: Pick, extra: string, key: string) => (
      <Text key={key} wrap="truncate-end">
        {pad(m.ticker, 7)}{pad(m.name ?? '', name)} {lpad(price(m.price), 9)} {lpad(fixed(m.fpe), 6)} {extra}{' '}
        <Text color={trendColor(m.trend?.[0], m.trend?.[1])}>{m.trend ? `${m.trend[0]}/${m.trend[1]}` : '  - '}</Text>
        {m.buy ? <Text dimColor>{`  ${m.buy[0]}=${Math.round(m.buy[1])}$`}</Text> : m.buy === null ? null : ''}
      </Text>
    )
    const position = (p: Position, key: string) => (
      <Text key={key} wrap="truncate-end">
        {pad(p.ticker, 8)}{lpad(price(p.price), 9)} <Text color={signColor(p.pnl_pct)}>{lpad(pct(p.pnl_pct), 5)}</Text>
        {`  PER ${lpad(fixed(p.fpe), 5)}  dir ${p.direction || '-'}  `}
        <Text color={trendColor(p.trend?.[0], p.trend?.[1])}>{p.trend ? `${p.trend[0]}/${p.trend[1]}` : '-'}</Text>
        <Text dimColor>{(p.flags ?? []).length ? `  ${(p.flags ?? []).join(' ')}` : ''}</Text>
      </Text>
    )
    const coin = (c: Coin) => `${c.coin} ${frac(c.gap)}`

    const s = d.stocks, c = d.crypto, v = d.server
    const btc = c?.btc
    return (
      <Box flexDirection="column" paddingX={1}>
        <Text>
          <Text bold>market7</Text>
          {dim(`  ${d.at === 0 ? 'jamais lu' : `lu à ${clock(d.at)}`}${d.busy ? ' · lecture…' : ''}  ·  /market refresh`)}
        </Text>
        {d.errors.map((x, i) => <Text key={`err${i}`} color={AMBER} wrap="truncate-end">{x}</Text>)}

        <Text> </Text>
        {head(`ACTIONS${s ? `  ·  ${s.n_candidates} sous-cotées, ${s.n_promising} prometteuses` : ''}`)}
        {!s && dim(d.busy ? 'lecture de l’écran de valorisation…' : 'pas de lecture')}
        {s && dim(`${pad('', 7)}${pad('sous-cotées', name)} ${lpad('prix', 9)} ${lpad('PER', 6)} /sect trend  achat`)}
        {s?.candidates.slice(0, 6).map((m, i) => pick(m, lpad(fixed(m.rel, 2), 5), `c${i}`))}
        {s && dim(`${pad('', 7)}${pad('prometteuses', name)} ${lpad('prix', 9)} ${lpad('PER', 6)} crois trend  achat`)}
        {s?.promising.slice(0, 6).map((m, i) => pick(m, lpad(pct(m.rg), 5), `g${i}`))}
        {s && dim('mes positions')}
        {s?.positions.map((p, i) => position(p, `p${i}`))}

        {v && v.books.length > 0 && <Text> </Text>}
        {v && v.books.length > 0 && head(`FANTÔMES  ·  depuis le ${v.books[0]?.since ?? ''}`)}
        {v?.books.map((b, i) => (
          <Text key={`b${i}`} wrap="truncate-end">
            {pad(b.name, 13)}{lpad(money(b.value), 9)} <Text color={signColor(b.value - b.start)}>{lpad(frac(b.value / b.start - 1), 5)}</Text>
            {dim(`  S&P égal ${frac(b.ref)}  ·  ${b.lines} lignes, ${money(b.cash)} libres`)}
            {b.pending.length > 0 && <Text color={AMBER}>{`  ordres : ${b.pending.join(' ')}`}</Text>}
            {b.missed > 0 && <Text color={AMBER}>{`  ${b.missed} séance(s) manquée(s)`}</Text>}
          </Text>
        ))}

        <Text> </Text>
        {head(`CRYPTO${c ? `  ·  ${c.inside.length} dedans sur ${c.n}` : ''}`)}
        {!c && dim(d.busy ? 'lecture de l’écran crypto…' : 'pas de lecture')}
        {btc && (
          <Text wrap="truncate-end">
            {`BTC ${price(btc.price)} $  `}
            <Text color={trendColor(btc.vote, 6)}>{`${btc.vote}/6`}</Text>
            {`  prix de revient ${fixed(btc.mvrv?.ratio, 2)} ${btc.mvrv?.zone ?? ''}  `}
            <Text dimColor>{btc.level ? `${btc.state === 'dehors' ? 'entrée >' : 'sortie <'} ${price(btc.level)} (${frac(btc.gap)})` : ''}</Text>
          </Text>
        )}
        {c && c.inside.length > 0 && <Text wrap="truncate-end">{dim('dedans  ')}{c.inside.map(x => `${x.coin} ${x.vote}/6`).join('  ')}</Text>}
        {c && c.near.length > 0 && <Text wrap="truncate-end">{dim('proches de l’entrée  ')}{c.near.map(coin).join('  ')}</Text>}
        {c?.portfolio && (
          <Text wrap="truncate-end">
            {dim(`Kraken ${money(c.portfolio.worth)}  `)}
            {c.portfolio.assets.map(a => (a.cash ? `${a.asset} ${money(a.value)}` : `${a.asset} ${money(a.value)} (${a.vote ?? '-'}/6 ${a.state ?? ''})`)).join('  ·  ')}
          </Text>
        )}
        {v?.plan && (
          <Text wrap="truncate-end">
            {dim('plan Bitcoin  ')}
            {`${v.plan.tranches}/4 tranches, ${money(v.plan.invested)} investis`}
            {v.plan.qty > 0 ? `, prix moyen ${price(v.plan.invested / v.plan.qty)} $` : ''}
            {btc && v.plan.qty > 0 ? <Text color={signColor(btc.price * v.plan.qty - v.plan.invested)}>{`, ${frac((btc.price * v.plan.qty) / v.plan.invested - 1)}`}</Text> : ''}
            {dim(`  ·  sortie ${v.plan.armed ? 'armée' : 'non armée'}`)}
            {v.plan.pending && <Text color={AMBER}>{`  ·  ${v.plan.pending === 'buy' ? 'tranche proposée' : 'signal de sortie'} : réponds au bot`}</Text>}
          </Text>
        )}
        <Text> </Text>
        {dim('Lecture seule. Les écrans suivent des règles mesurées, pas des prévisions.')}
      </Box>
    )
  })

  on('ui.close', async ($, e, next) => {
    if (e.id === PANE) rest()
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'market', description: 'market7: the day’s market reading (/market, /market refresh, /market off)' })
    void show($, o, false)            // not awaited: the screens take a while, the session must not wait
    return next(e)
  })

  on('command.run', { command: 'market' }, async ($, e) => {
    const args = e.args.trim()
    if (args === 'off') {
      rest()
      await $.ui.close({ id: PANE })
      return { text: 'market7: pane closed (/market opens it again).' }
    }
    if (args !== '' && args !== 'refresh') return { text: 'market7: /market opens the pane, /market refresh reads again, /market off closes it.' }
    void show($, o, args === 'refresh')
    return { text: args === 'refresh' ? 'market7: reading the screens again (about a minute).' : 'market7: pane opened.' }
  })
}
