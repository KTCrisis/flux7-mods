// Pure: what the server prints, turned into the pane's values; the formats the pane draws with.
// No engine call here (the validator wants `$` in register.tsx only).

import type { Book, Plan, Quote, Server } from '../types'

// The server prints each file after a line `@@@ <path>`; a missing file prints nothing after its marker.
export const sections = (text: string): Record<string, string> => {
  const out: Record<string, string> = {}
  for (const part of text.split(/^@@@ /m).slice(1)) {
    const nl = part.indexOf('\n')
    const path = (nl < 0 ? part : part.slice(0, nl)).trim()
    out[path] = nl < 0 ? '' : part.slice(nl + 1).trim()
  }
  return out
}

const json = (text: string | undefined): any => {
  if (!text) return null
  try { return JSON.parse(text) } catch { return null }
}

// First and last data rows of a small CSV, as objects.
const ends = (text: string | undefined): [Record<string, string>, Record<string, string>] | null => {
  const lines = (text ?? '').split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length < 2) return null
  const head = (lines[0] ?? '').split(',')
  const row = (l: string) => Object.fromEntries(l.split(',').map((v, i) => [head[i] ?? String(i), v]))
  return [row(lines[1] ?? ''), row(lines[lines.length - 1] ?? '')]
}

const num = (v: string | undefined): number | null => {
  const n = Number(v)
  return v === undefined || v === '' || !Number.isFinite(n) ? null : n
}

export const BOOKS: { name: string; dir: string }[] = [
  { name: 'portefeuille', dir: 'shadow' },
  { name: 'écran seul', dir: 'shadow-screen' },
  { name: 'croissance', dir: 'shadow-growth' },
]
export const PLAN_FILE = 'kraken-bot/alert_state/btc_tranches.json'
export const bookFile = (dir: string, file: string) => `ibkr-bot/data/valuation/${dir}/${file}`

// The remote command: every file the pane needs, each after its marker. Read-only.
export const remoteCommand = (): string => {
  const files = [...BOOKS.flatMap(b => [bookFile(b.dir, 'state.json'), bookFile(b.dir, 'equity.csv')]), PLAN_FILE]
  return `cd ~ && for f in ${files.join(' ')}; do echo "@@@ $f"; cat "$f" 2>/dev/null; echo; done`
}

export const server = (text: string): Server => {
  const s = sections(text)
  const books: Book[] = []
  for (const b of BOOKS) {
    const state = json(s[bookFile(b.dir, 'state.json')])
    const eq = ends(s[bookFile(b.dir, 'equity.csv')])
    if (!state || !eq) continue
    const [first, last] = eq
    const start = num(first.value_usd) ?? state.capital ?? 0
    const r0 = num(first.spx_ew), r1 = num(last.spx_ew)
    books.push({
      name: b.name, value: num(last.value_usd) ?? start, start, since: String(state.started ?? first.session ?? ''),
      lines: Array.isArray(state.lines) ? state.lines.length : 0, cash: Number(state.cash ?? 0),
      pending: Array.isArray(state.pending) ? state.pending.map((o: any) => `${o.side === 'SELL' ? '−' : '+'}${o.ticker}`) : [],
      ref: r0 && r1 ? r1 / r0 - 1 : null, missed: Number(state.missed_sessions ?? 0),
    })
  }
  const p = json(s[PLAN_FILE])
  const tr: any[] = p && Array.isArray(p.tranches) ? p.tranches : []
  const plan: Plan | null = p ? {
    tranches: tr.length,
    invested: tr.reduce((a, t) => a + Number(t.amount ?? 0), 0),
    qty: tr.reduce((a, t) => a + Number(t.qty ?? (t.amount && t.price ? t.amount / t.price : 0)), 0),
    armed: Boolean(p.armed), pending: p.pending ? String(p.pending.kind) : null,
  } : null
  return { books, plan }
}

// ── Formats ──────────────────────────────────────────────────────

const group = (s: string) => s.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')

// 59342.64 -> "59 343", 42.76 -> "42.76", 0.01518 -> "0.0152"
export const price = (x: number | null | undefined): string => {
  if (x === null || x === undefined || !Number.isFinite(x)) return '-'
  if (x >= 1000) return group(Math.round(x).toString())
  if (x >= 1) return x.toFixed(2)
  return x.toPrecision(3)
}
export const money = (x: number | null | undefined): string =>
  x === null || x === undefined || !Number.isFinite(x) ? '-' : `${group(Math.round(x).toString())} $`
// a fraction (0.245) or a percent (24.5) as "+25%"
export const frac = (x: number | null | undefined): string =>
  x === null || x === undefined || !Number.isFinite(x) ? '-' : `${x >= 0 ? '+' : ''}${Math.round(x * 100)}%`
export const pct = (x: number | null | undefined): string =>
  x === null || x === undefined || !Number.isFinite(x) ? '-' : `${x >= 0 ? '+' : ''}${Math.round(x)}%`
export const fixed = (x: number | null | undefined, d = 1): string =>
  x === null || x === undefined || !Number.isFinite(x) ? '-' : x.toFixed(d)
export const pad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length))
export const lpad = (s: string, n: number) => (s.length >= n ? s.slice(0, n) : ' '.repeat(n - s.length) + s)

export const clock = (ms: number): string => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

// "~/trading/ibkr" -> "$HOME/trading/ibkr" inside double quotes, for `sh -c`; a quote in the setting is refused.
export const shellDir = (dir: string): string | null => {
  const d = dir.trim()
  if (d === '' || /["`\\$]/.test(d.replace(/^~/, ''))) return null
  return `"${d.replace(/^~(?=\/|$)/, '$HOME')}"`
}

// ── Curves ───────────────────────────────────────────────────────

const BLOCKS = '▁▂▃▄▅▆▇█'
// A series squeezed into `cells` block characters, the newest on the right.
export const spark = (series: readonly number[] | null | undefined, cells: number): string => {
  const xs = (series ?? []).filter(Number.isFinite)
  if (xs.length < 2 || cells < 2) return ''
  const pts = Array.from({ length: cells }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (cells - 1))] ?? 0)
  const lo = Math.min(...pts), hi = Math.max(...pts)
  return pts.map(v => BLOCKS[hi === lo ? 3 : Math.round(((v - lo) / (hi - lo)) * 7)] ?? ' ').join('')
}

// braille dot bits by [row in the cell 0..3 from the top][column 0..1]
const DOT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]]
export type Chart = { lines: { text: string; isLevel: boolean[] }[]; lo: number; hi: number }

// A price line in braille dots, two points to a cell, `rows` cells high; each level (a price the plan cares
// about) is a dotted line across, marked so the pane can tint the cells it holds alone.
export const chart = (series: readonly number[], cells: number, rows: number, levels: readonly number[] = []): Chart => {
  const xs = series.filter(Number.isFinite)
  const w = cells * 2, h = rows * 4
  const pts = xs.length < 2 ? [] : Array.from({ length: w }, (_, i) => xs[Math.round((i * (xs.length - 1)) / (w - 1))] ?? 0)
  const shown = levels.filter(Number.isFinite)
  const lo = Math.min(...pts, ...shown), hi = Math.max(...pts, ...shown)
  const y = (v: number) => (hi === lo ? Math.floor(h / 2) : Math.round(((hi - v) / (hi - lo)) * (h - 1)))
  const line = Array.from({ length: rows }, () => new Array<number>(cells).fill(0))
  const lvl = Array.from({ length: rows }, () => new Array<number>(cells).fill(0))
  const set = (grid: number[][], px: number, py: number) => {
    const row = grid[py >> 2]
    if (row !== undefined) row[px >> 1] = (row[px >> 1] ?? 0) | (DOT[py & 3]?.[px & 1] ?? 0)
  }
  let prev: number | undefined
  pts.forEach((v, px) => {
    const py = y(v)
    // join to the previous point so a jump stays a line, not two dots
    const from = prev === undefined ? py : prev
    for (let k = Math.min(from, py); k <= Math.max(from, py); k++) set(line, px, k)
    prev = py
  })
  for (const v of shown) for (let px = 0; px < w; px += 2) set(lvl, px, y(v))
  return {
    lo, hi,
    lines: line.map((row, r) => ({
      text: row.map((v, c) => String.fromCharCode(0x2800 + (v | (lvl[r]?.[c] ?? 0)))).join(''),
      isLevel: row.map((v, c) => v === 0 && (lvl[r]?.[c] ?? 0) !== 0),
    })),
  }
}

// ── Live quotes ──────────────────────────────────────────────────


// Kraken names Bitcoin XBT and prefixes its oldest assets: BTC/USD answers as XXBTZUSD, SOL/USD as SOLUSD.
export const krakenPair = (coin: string): string => `${coin === 'BTC' ? 'XBT' : coin}USD`
export const krakenQuote = (coin: string, text: string, now: number): Quote | null => {
  let body: any
  try { body = JSON.parse(text) } catch { return null }
  if (!body || (body.error ?? []).length || !body.result) return null
  const k = coin === 'BTC' ? 'XBT' : coin
  const t = body.result[`${k}USD`] ?? body.result[`X${k}ZUSD`] ?? Object.values(body.result)[0]
  const last = Number(t?.c?.[0]), open = Number(t?.o)
  if (!Number.isFinite(last) || last <= 0) return null
  return { price: last, chg: Number.isFinite(open) && open > 0 ? (last / open - 1) * 100 : null, at: now }
}

// Yahoo's spark answer: one quote per symbol found, the market's own time.
export const yahooQuotes = (text: string): Record<string, Quote> => {
  let body: any
  try { body = JSON.parse(text) } catch { return {} }
  const out: Record<string, Quote> = {}
  for (const r of body?.spark?.result ?? []) {
    const m = r?.response?.[0]?.meta
    const price = Number(m?.regularMarketPrice)
    if (!r?.symbol || !Number.isFinite(price)) continue
    const chg = Number(m?.regularMarketChangePercent)
    out[String(r.symbol)] = { price, chg: Number.isFinite(chg) ? chg : null, at: Number(m?.regularMarketTime ?? 0) * 1000 }
  }
  return out
}
