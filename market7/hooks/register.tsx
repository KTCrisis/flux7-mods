// market7: the day's market reading in a pane. Three sources, all read-only:
//   the stock valuation screen   <stocks_dir>/run_valuation.py --json     (candidates, promising, positions)
//   the crypto trend screen      <crypto_dir>/tools/trend_screen.py --json (inside, near entry, Bitcoin, account)
//   the server                   the shadow books and the Bitcoin tranche plan, by ssh `cat`
// It never trades and never writes to those tools: it shows what they print.

import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import type { Coin, Crypto, Desk, Live, Pick, Position, Quote, Stocks } from '../types'
import { chart, clock, fixed, frac, krakenPair, krakenQuote, lpad, money, pad, pct, price, remoteCommand, server, shellDir, spark, yahooQuotes } from './parse'

const PANE = 'market7'
const EMPTY: Desk = { stocks: null, crypto: null, server: null, errors: [], at: 0, busy: false }
const desk = atom({ plugin: 'market7', key: 'desk' } as const, EMPTY, { shape: 'desk-2' })


type Options = { stocks_dir: string; crypto_dir: string; server_env: string; refresh_minutes: number }

const NO_QUOTES: Live = { quotes: {}, at: 0, failed: [] }
const live = atom({ plugin: 'market7', key: 'live' } as const, NO_QUOTES, { shape: 'live-1' })
const CRYPTO_MS = 20_000
const STOCKS_MS = 60_000

let tick: { cancel: () => void } | undefined
let quick: { cancel: () => void } | undefined
let slow: { cancel: () => void } | undefined
let loading = false
let coinsBusy = false
let stocksBusy = false
let lastQuoteError = ''
let lastPane = ''          // what the last drawing saw: width, rows, chart rows
const runs = { coins: 0, stocks: 0 }
const FETCH_MS = 8_000

// A request that does not answer within `ms` counts as failed: one silent server must not hold every later reading.
async function within<T>($: Engine, work: Promise<T>, ms: number, what: string): Promise<T> {
  return Promise.race([work, $.clock.sleep(ms).then((): T => { throw new Error(`${what}: pas de réponse en ${ms / 1000} s`) })])
}

// ── Reading the sources ──────────────────────────────────────────

// What is worth a live quote: the coins held or near a signal, the stocks shown.
const coinsToQuote = (d: Desk): string[] => [...new Set(['BTC',
  ...(d.crypto?.portfolio?.assets ?? []).filter(a => !a.cash).map(a => a.asset),
  ...(d.crypto?.inside ?? []).map(c => c.coin), ...(d.crypto?.near ?? []).slice(0, 3).map(c => c.coin)])]
const stocksToQuote = (d: Desk): string[] => [...new Set([
  ...(d.stocks?.positions ?? []).map(p => p.ticker), ...(d.stocks?.candidates ?? []).slice(0, 6).map(p => p.ticker),
  ...(d.stocks?.promising ?? []).slice(0, 6).map(p => p.ticker)])]

async function quoteCoins($: Engine): Promise<void> {
  const d = await read($, desk)
  const now = Date.now()
  const got = await Promise.all(coinsToQuote(d).map(async c => {
    try {
      const r = await within($, $.http.fetch(`https://api.kraken.com/0/public/Ticker?pair=${krakenPair(c)}`), FETCH_MS, `kraken ${c}`)
      if (!r.ok) lastQuoteError = `kraken ${c}: HTTP ${r.status}`
      return [c, r.ok ? krakenQuote(c, r.text, now) : null] as const
    } catch (e) { lastQuoteError = `kraken ${c}: ${String((e as Error)?.message ?? e).slice(0, 120)}`; return [c, null] as const }
  }))
  await update($, live, l => ({
    quotes: { ...l.quotes, ...Object.fromEntries(got.filter(([, q]) => q !== null)) as Record<string, Quote> },
    at: now, failed: got.filter(([, q]) => q === null).map(([c]) => c),
  }))
}

async function quoteStocks($: Engine): Promise<void> {
  const tickers = stocksToQuote(await read($, desk))
  if (tickers.length === 0) return
  try {
    const r = await within($, $.http.fetch(`https://query1.finance.yahoo.com/v7/finance/spark?symbols=${tickers.map(encodeURIComponent).join(',')}&range=1d&interval=1d`), FETCH_MS, 'yahoo')
    if (!r.ok) { lastQuoteError = `yahoo: HTTP ${r.status}`; return }
    const q = yahooQuotes(r.text)
    await update($, live, l => ({ ...l, quotes: { ...l.quotes, ...q } }))
  } catch (e) { lastQuoteError = `yahoo: ${String((e as Error)?.message ?? e).slice(0, 120)}` }
}

async function quoteAll($: Engine, which: 'coins' | 'stocks' | 'both'): Promise<void> {
  const jobs: Promise<void>[] = []
  if (which !== 'stocks' && !coinsBusy) {
    coinsBusy = true
    runs.coins += 1
    jobs.push(quoteCoins($).finally(() => { coinsBusy = false }))
  }
  if (which !== 'coins' && !stocksBusy) {
    stocksBusy = true
    runs.stocks += 1
    jobs.push(quoteStocks($).finally(() => { stocksBusy = false }))
  }
  await Promise.all(jobs)
}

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
  if (quick === undefined) quick = $.clock.every(CRYPTO_MS, () => void quoteAll($, 'coins'))
  if (slow === undefined) slow = $.clock.every(STOCKS_MS, () => void quoteAll($, 'stocks'))
}
const rest = (): void => {
  tick?.cancel(); tick = undefined
  quick?.cancel(); quick = undefined
  slow?.cancel(); slow = undefined
}

async function show($: Engine, o: Options, force: boolean): Promise<void> {
  await $.ui.open({ id: PANE, title: 'market7', rows: 40 })
  watch($, o)
  const d = await read($, desk)
  if (force || Date.now() - d.at > Math.max(5, o.refresh_minutes) * 60_000) await load($, o)
  await quoteAll($, 'both')
}

// ── Drawing ──────────────────────────────────────────────────────
// The look of the other flux7 panes: black ground, a round frame in the color of avatar7's face on duty,
// neon tones, curves in braille dots.

const BLACK = '#000000'
const WHITE = '#e8fff4'
const NEON_GREEN = '#3ddc84'
const NEON_RED = '#ff2a6d'
const NEON_AMBER = '#ffb000'
const NEON_CYAN = '#00e5ff'
const tint = { plugin: 'avatar7', key: 'color' } as const

// Consecutive cells of one color as one run: a few Texts per line rather than one per character.
const colorRuns = (text: string, isLevel: boolean[]): { text: string; isLevel: boolean }[] => {
  const out: { text: string; isLevel: boolean }[] = []
  ;[...text].forEach((ch, i) => {
    const lv = isLevel[i] ?? false
    const last = out[out.length - 1]
    if (last && last.isLevel === lv) last.text += ch
    else out.push({ text: ch, isLevel: lv })
  })
  return out
}
const pct1 = (x: number | null) => (x === null ? '-' : `${x >= 0 ? '+' : ''}${x.toFixed(1)}%`)
const trendColor = (up: number | undefined, n: number | undefined) =>
  !n ? WHITE : up! * 2 > n ? NEON_GREEN : up! * 2 < n ? NEON_RED : NEON_AMBER
const signColor = (x: number | null | undefined) => (x === null || x === undefined ? WHITE : x >= 0 ? NEON_GREEN : NEON_RED)

export const register: Register = (on, options) => {
  const o = options as unknown as Options

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    watch($, o)                       // after a reload the pane is still open and the timer is gone
    const d0 = await read($, desk)
    const q = await read($, live)
    const now = Date.now()
    // A live quote replaces the screen's price where there is one; the day's change comes with it.
    const lp = <X extends { ticker?: string; coin?: string; price?: number | null }>(x: X): X => {
      const k = x.ticker ?? x.coin ?? ''
      return q.quotes[k] ? { ...x, price: q.quotes[k]!.price } : x
    }
    const d: Desk = {
      ...d0,
      stocks: d0.stocks && {
        ...d0.stocks, candidates: d0.stocks.candidates.map(lp), promising: d0.stocks.promising.map(lp),
        positions: d0.stocks.positions.map(p => {
          const x = lp(p)
          return { ...x, pnl_pct: x.price ? (x.price / p.cost - 1) * 100 : p.pnl_pct }
        }),
      },
      crypto: d0.crypto && {
        ...d0.crypto, btc: d0.crypto.btc && lp(d0.crypto.btc),
        portfolio: d0.crypto.portfolio && (() => {
          const assets = d0.crypto!.portfolio!.assets.map(a => {
            const live1 = a.cash ? undefined : q.quotes[a.asset]
            return live1 ? { ...a, price: live1.price, value: a.qty * live1.price } : a
          })
          return { worth: assets.reduce((t, a) => t + a.value, 0), assets }
        })(),
      },
    }
    const chg = (k: string) => q.quotes[k]?.chg ?? null
    const fresh = (k: string) => (q.quotes[k] ? now - q.quotes[k]!.at < 20 * 60_000 : false)
    const { value: color } = await $.state.get(tint)
    const accent = typeof color === 'string' && color !== '' ? color : NEON_CYAN
    const rows = e.props.scroll?.bodyRows ?? 40
    const inner = Math.max(40, (e.props.bodyColumns ?? 80) - 4)
    // a row: ticker 7, name, price 9, PER 6, one figure 6, trend 5, curve, purchase 10
    const curveCells = inner >= 96 ? 16 : inner >= 76 ? 10 : 0
    const name = Math.max(0, Math.min(24, inner - 50 - curveCells - (curveCells ? 1 : 0)))
    const T = (p: { children?: string; color?: string; bold?: boolean; dim?: boolean; k?: string }) =>
      <Text key={p.k} backgroundColor={BLACK} color={p.color ?? WHITE} bold={p.bold} dimColor={p.dim} wrap="truncate-end">{p.children}</Text>
    const gap = (k: string) => <Text key={k} backgroundColor={BLACK}> </Text>
    const head = (t: string, k: string) => <Text key={k} backgroundColor={BLACK} bold color={accent} wrap="truncate-end">{t}</Text>

    const pick = (m: Pick, figure: string, key: string) => (
      <Text key={key} backgroundColor={BLACK} wrap="truncate-end">
        <Text color={accent}>{pad(m.ticker, 7)}</Text>
        <Text color={WHITE}>{name ? pad(m.name ?? '', name) + ' ' : ''}{lpad(price(m.price), 9)}</Text>
        <Text color={signColor(chg(m.ticker))}>{` ${lpad(chg(m.ticker) === null ? '' : pct1(chg(m.ticker)), 6)}`}</Text>
        <Text color={WHITE}>{` ${lpad(fixed(m.fpe), 6)} ${figure} `}</Text>
        <Text color={trendColor(m.trend?.[0], m.trend?.[1])}>{m.trend ? `${m.trend[0]}/${m.trend[1]}` : '  - '}</Text>
        {curveCells > 0 && <Text color={trendColor(m.trend?.[0], m.trend?.[1])}>{` ${pad(spark(m.spark, curveCells), curveCells)}`}</Text>}
        {m.buy && m.buy[0] > 0 ? <Text dimColor>{`  ${m.buy[0]}=${Math.round(m.buy[1])}$`}</Text>
          : m.buy ? <Text color={NEON_RED}>{'  > 1 ligne'}</Text> : null}
      </Text>
    )
    const position = (p: Position, key: string) => (
      <Text key={key} backgroundColor={BLACK} wrap="truncate-end">
        <Text color={accent}>{pad(p.ticker, 8)}</Text>
        <Text color={WHITE}>{lpad(price(p.price), 9)}</Text>
        <Text color={signColor(chg(p.ticker))}>{` ${lpad(chg(p.ticker) === null ? '' : pct1(chg(p.ticker)), 6)}`}</Text>
        <Text dimColor>{fresh(p.ticker) ? ' ●' : '  '}</Text>
        <Text color={signColor(p.pnl_pct)}>{` ${lpad(pct(p.pnl_pct), 5)}`}</Text>
        <Text color={WHITE}>{`  PER ${lpad(fixed(p.fpe), 5)}  dir ${p.direction || '-'}  `}</Text>
        <Text color={trendColor(p.trend?.[0], p.trend?.[1])}>{p.trend ? `${p.trend[0]}/${p.trend[1]}` : '  - '}</Text>
        {(p.spark?.length ?? 0) >= 20
          ? <Text color={trendColor(p.trend?.[0], p.trend?.[1])}>{`  ${spark(p.spark, Math.max(8, Math.min(30, inner - 46)))}`}</Text>
          : <Text dimColor>{`  cotée depuis ${p.spark?.length ?? 0} séances`}</Text>}
      </Text>
    )

    const s = d.stocks, c = d.crypto, v = d.server
    const btc = c?.btc
    const plan = v?.plan
    const avg = plan && plan.qty > 0 ? plan.invested / plan.qty : null
    // The Bitcoin chart takes what the rest leaves, between 3 and 8 rows.
    const used = 24 + (s ? s.positions.length + Math.min(6, s.candidates.length) + Math.min(6, s.promising.length) : 0) + (v?.books.length ?? 0)
    const chartRows = Math.max(3, Math.min(8, rows - used))
    const levels = [btc?.level, avg].filter((x): x is number => typeof x === 'number')
    const series = btc?.spark && q.quotes.BTC ? [...btc.spark.slice(0, -1), q.quotes.BTC.price] : btc?.spark
    const btcChart = series && series.length > 1 ? chart(series, Math.max(20, inner - 12), chartRows, levels) : null
    lastPane = `${e.props.bodyColumns ?? '?'} colonnes x ${rows} lignes, courbe ${btcChart ? `${btcChart.lines.length} lignes` : 'absente'}`

    return (
      <Box flexDirection="column" width="100%" height={rows > 0 ? rows : undefined} backgroundColor={BLACK}>
        <Box flexDirection="column" borderStyle="round" borderColor={accent} paddingX={1} backgroundColor={BLACK}>
          <Text backgroundColor={BLACK} wrap="truncate-end">
            <Text bold color={accent}>{'MARKET7'}</Text>
            <Text dimColor>{`  écrans ${d.at === 0 ? 'jamais lus' : `lus à ${clock(d.at)}`}`}</Text>
            {q.at > 0 && <Text color={NEON_GREEN}>{`  ● cours en direct ${clock(q.at)}`}</Text>}
            {d.busy && <Text color={NEON_AMBER}>{'  lecture…'}</Text>}
            <Text dimColor>{'  ·  /market refresh'}</Text>
          </Text>
          {d.errors.map((x, i) => <T k={`err${i}`} color={NEON_AMBER}>{x}</T>)}

          {gap('g1')}
          {head(`▌ACTIONS${s ? `  ${s.n_candidates} sous-cotées · ${s.n_promising} prometteuses` : ''}`, 'h1')}
          {!s && <T k="s0" dim>{d.busy ? 'lecture de l’écran de valorisation…' : 'pas de lecture'}</T>}
          {s && <T k="s1" dim>{`${pad('', 7)}${name ? pad('sous-cotées', name) + ' ' : ''}${lpad('cours', 9)} ${lpad('jour', 6)} ${lpad('PER', 6)} ${lpad('/sect', 5)} trend${curveCells ? ' ' + pad('120 j', curveCells) : ''}  achat`}</T>}
          {s?.candidates.slice(0, 6).map((m, i) => pick(m, lpad(fixed(m.rel, 2), 5), `c${i}`))}
          {s && <T k="s2" dim>{`${pad('', 7)}${name ? pad('prometteuses', name) + ' ' : ''}${lpad('cours', 9)} ${lpad('jour', 6)} ${lpad('PER', 6)} ${lpad('crois', 5)} trend${curveCells ? ' ' + pad('120 j', curveCells) : ''}  achat`}</T>}
          {s?.promising.slice(0, 6).map((m, i) => pick(m, lpad(pct(m.rg), 5), `g${i}`))}
          {s && <T k="s3" dim>{'mes positions'}</T>}
          {s?.positions.map((p, i) => position(p, `p${i}`))}

          {v && v.books.length > 0 && gap('g2')}
          {v && v.books.length > 0 && head(`▌FANTÔMES  depuis le ${v.books[0]?.since ?? ''}`, 'h2')}
          {v?.books.map((b, i) => (
            <Text key={`b${i}`} backgroundColor={BLACK} wrap="truncate-end">
              <Text color={accent}>{pad(b.name, 13)}</Text>
              <Text color={WHITE}>{lpad(money(b.value), 9)} </Text>
              <Text color={signColor(b.value - b.start)}>{lpad(frac(b.value / b.start - 1), 5)}</Text>
              <Text dimColor>{`  S&P égal ${frac(b.ref)}  ·  ${b.lines} lignes · ${money(b.cash)} libres`}</Text>
              {b.pending.length > 0 && <Text color={NEON_AMBER}>{`  ordres ${b.pending.join(' ')}`}</Text>}
              {b.missed > 0 && <Text color={NEON_AMBER}>{`  ${b.missed} séance(s) manquée(s)`}</Text>}
            </Text>
          ))}

          {gap('g3')}
          {head(`▌CRYPTO${c ? `  ${c.inside.length} dedans sur ${c.n}` : ''}`, 'h3')}
          {!c && <T k="c0" dim>{d.busy ? 'lecture de l’écran crypto…' : 'pas de lecture'}</T>}
          {btc && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text bold color={accent}>{'BTC '}</Text>
              <Text bold color={WHITE}>{`${price(btc.price)} $  `}</Text>
              {chg('BTC') !== null && <Text color={signColor(chg('BTC'))}>{`${pct1(chg('BTC'))} jour  `}</Text>}
              <Text color={signColor(btc.m1)}>{`${frac(btc.m1)} sur 30 j  `}</Text>
              <Text color={trendColor(btc.vote, 6)}>{`trend ${btc.vote}/6  `}</Text>
              <Text color={WHITE}>{`revient ${fixed(btc.mvrv?.ratio, 2)} ${btc.mvrv?.zone ?? ''}`}</Text>
            </Text>
          )}
          {btcChart?.lines.map((l, r) => (
            <Text key={`ch${r}`} backgroundColor={BLACK} wrap="truncate-end">
              {colorRuns(l.text, l.isLevel).map((run, i) => (
                <Text key={String(i)} color={run.isLevel ? NEON_AMBER : trendColor(btc?.vote, 6)}>{run.text}</Text>
              ))}
              <Text dimColor>{r === 0 ? `  ${price(btcChart.hi)}` : r === btcChart.lines.length - 1 ? `  ${price(btcChart.lo)}` : ''}</Text>
            </Text>
          ))}
          {btc && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text color={NEON_AMBER}>{'┄ '}</Text>
              <Text dimColor>{btc.level ? `${btc.state === 'dehors' ? 'entrée de la règle au-dessus de' : 'sortie sous'} ${price(btc.level)} (${frac(btc.gap)})` : ''}</Text>
              {avg ? <Text color={NEON_AMBER}>{'   ┄ '}</Text> : null}
              <Text dimColor>{avg ? `ton prix de revient ${price(avg)}, frais compris` : ''}</Text>
              <Text dimColor>{'  ·  120 jours'}</Text>
            </Text>
          )}
          {c && c.inside.length > 0 && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text dimColor>{'dedans   '}</Text>
              {c.inside.map((x, i) => <Text key={x.coin} color={NEON_GREEN}>{`${i ? '  ' : ''}${x.coin} ${x.vote}/6`}</Text>)}
            </Text>
          )}
          {c && c.near.length > 0 && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text dimColor>{'proches  '}</Text>
              {c.near.map((x, i) => <Text key={x.coin} color={NEON_AMBER}>{`${i ? '  ' : ''}${x.coin} ${frac(x.gap)}`}</Text>)}
            </Text>
          )}
          {c?.portfolio && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text color={accent}>{'Kraken   '}</Text>
              <Text bold color={WHITE}>{money(c.portfolio.worth)}</Text>
              <Text dimColor>{'  ·  '}</Text>
              <Text color={WHITE}>{c.portfolio.assets.map(a => `${a.asset} ${money(a.value)}`).join('  ·  ')}</Text>
            </Text>
          )}
          {plan && (
            <Text backgroundColor={BLACK} wrap="truncate-end">
              <Text color={accent}>{'tranches '}</Text>
              <Text color={WHITE}>{`${'■'.repeat(plan.tranches)}${'□'.repeat(Math.max(0, 4 - plan.tranches))} ${plan.tranches}/4  ${money(plan.invested)}`}</Text>
              {btc && plan.qty > 0 && <Text color={signColor(btc.price * plan.qty - plan.invested)}>{`  ${frac((btc.price * plan.qty) / plan.invested - 1)}`}</Text>}
              <Text dimColor>{`  ·  sortie ${plan.armed ? 'armée' : 'non armée'}`}</Text>
              {plan.pending && <Text color={NEON_AMBER}>{`  ·  ${plan.pending === 'buy' ? 'tranche proposée' : 'signal de sortie'}, réponds au bot`}</Text>}
            </Text>
          )}
          {gap('g4')}
          <T k="foot" dim>{'lecture seule · des règles mesurées, pas des prévisions'}</T>
        </Box>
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
    if (args === 'debug') {
      const d = await read($, desk), q = await read($, live)
      const btc = d.crypto?.btc
      return { text: [
        `market7 debug`,
        `écrans lus : ${d.at ? new Date(d.at).toISOString() : 'jamais'}${d.busy ? ' (lecture en cours)' : ''}; erreurs : ${d.errors.join(' | ') || 'aucune'}`,
        `actions : ${d.stocks ? `${d.stocks.candidates.length} candidates, ${d.stocks.positions.length} positions` : 'absentes'}`,
        `crypto : ${d.crypto ? `${d.crypto.n} lues, btc ${btc ? `prix ${btc.price}, courbe ${btc.spark?.length ?? 0} points` : 'absent'}` : 'absente'}`,
        `serveur : ${d.server ? `${d.server.books.length} livres, plan ${d.server.plan ? 'lu' : 'absent'}` : 'absent'}`,
        `cours en direct : ${runs.coins} lectures crypto, ${runs.stocks} actions${coinsBusy ? ' (crypto en cours)' : ''}${stocksBusy ? ' (actions en cours)' : ''}, dernière ${q.at ? new Date(q.at).toISOString() : 'jamais'}, ${Object.keys(q.quotes).length} cotes (${Object.entries(q.quotes).slice(0, 6).map(([k, v]) => `${k} ${v.price}`).join(', ')}), échecs ${q.failed.join(' ') || 'aucun'}, dernière erreur ${lastQuoteError || 'aucune'}`,
        `minuteries : écrans ${tick ? 'oui' : 'non'}, crypto ${quick ? 'oui' : 'non'}, actions ${slow ? 'oui' : 'non'}`,
        `panneau : ${lastPane || 'jamais dessiné'}`,
      ].join('\n') }
    }
    if (args !== '' && args !== 'refresh') return { text: 'market7: /market opens the pane, /market refresh reads again, /market off closes it.' }
    void show($, o, args === 'refresh')
    return { text: args === 'refresh' ? 'market7: reading the screens again (about a minute).' : 'market7: pane opened.' }
  })
}
