// What the pane shows, read from two screens on this machine and one server. Every number is as the screens
// printed it; nothing here is computed beyond a sum or a ratio.

// One stock as the valuation screen sees it (run_valuation.py --json). `rel` is the forward P/E over its sector's
// median, `rg` the revenue growth in %, `trend` the moving averages under the price out of those computable,
// `buy` how many whole shares one line of the portfolio buys and for how much.
export type Pick = {
  ticker: string; name?: string; sector?: string; price?: number | null; fpe?: number | null; rel?: number | null
  rg?: number | null; direction?: string; flags?: string[]; trend?: [number, number] | null; buy?: [number, number] | null
  spark?: number[] | null   // the last daily closes, oldest first
}
export type Position = Pick & { qty: number; cost: number; currency: string; pnl_pct: number | null }
export type Stocks = {
  date: string; slot: number | null; n_candidates: number; n_promising: number
  candidates: Pick[]; promising: Pick[]; positions: Position[]
}

// One coin as the crypto screen sees it (tools/trend_screen.py --json). `level` is the price that fires the
// entry (out) or the exit (in), `gap` its distance from the price; `mvrv` the cost-basis ratio, whose zone is a
// verdict for Bitcoin only.
export type Coin = {
  coin: string; price: number; vote: number; m1: number; hi: number; state: string; since: string
  level: number | null; gap: number | null; mvrv: { ratio: number; zone: string; pctile: number } | null
  spark?: number[] | null
}
export type Asset = { asset: string; qty: number; price: number; value: number; cash: boolean; vote: number | null; state: string | null }
export type Crypto = { date: string; n: number; inside: Coin[]; near: Coin[]; btc: Coin | null; portfolio: { worth: number; assets: Asset[] } | null }

// The server's side: each shadow book (its value now and at its start, the equal-weight S&P 500 over the same
// span), and the Bitcoin tranche plan (what the owner confirmed buying).
export type Book = { name: string; value: number; start: number; since: string; lines: number; cash: number; pending: string[]; ref: number | null; missed: number }
export type Plan = { tranches: number; invested: number; qty: number; armed: boolean; pending: string | null }
export type Server = { books: Book[]; plan: Plan | null }

// Live quotes, read straight from the exchanges between two readings of the screens: Kraken's public ticker for
// coins (every 20 s), Yahoo's quotes for stocks (every minute). `chg` is the change over the day in %, `at` the
// quote's own time in milliseconds (a closed market keeps its last close).
export type Quote = { price: number; chg: number | null; at: number }
export type Live = { quotes: Record<string, Quote>; at: number; failed: string[] }

export type Desk = { stocks: Stocks | null; crypto: Crypto | null; server: Server | null; errors: string[]; at: number; busy: boolean }

declare module 'claude-code' {
  interface PluginState {
    market7: { desk: Shaped<Desk>; live: Shaped<Live> }
    // Read only: avatar7 owns it and says which face is on duty; the frame takes its color, as the other panes do.
    avatar7: { color: string }
  }
}
