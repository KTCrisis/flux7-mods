# market7

The day's market reading in a pane: the best stock candidates of the valuation screen, the crypto trend signals, your positions, the shadow books and the Bitcoin tranche plan. It reads; it never trades and never writes to the tools it reads.

## Sources

| Section | Read from |
|---|---|
| Stocks: undervalued candidates, promising stocks, your positions | `<stocks_dir>/run_valuation.py --json` (valuation screen, run on this machine) |
| Crypto: coins inside the trend rule, coins near their entry signal, Bitcoin with its cost-basis ratio, the exchange account | `<crypto_dir>/tools/trend_screen.py --json` (crypto screen, run on this machine) |
| Shadow books, Bitcoin tranche plan | the server named in `server_env`, by `ssh` and `cat`, read-only |

A source that fails keeps its last reading and is named in amber at the top.

## Use

- The pane opens at session start (from 144 columns wide when nobody asked for it) and reads again every `refresh_minutes`.
- `/market` opens it, `/market refresh` reads the sources again (about a minute), `/market off` closes it.

## Settings

| Option | Default | Meaning |
|---|---|---|
| `stocks_dir` | `~/trading/ibkr` | folder of the valuation screen; empty skips the stocks |
| `crypto_dir` | `~/trading/kraken` | folder of the crypto screen; empty skips the crypto |
| `server_env` | `~/.config/flux7/market7.env` | a file holding `SERVER=user@host`; missing, the server section is skipped |
| `refresh_minutes` | `60` | reading interval while the pane is open |

The server's address stays in that file, out of the repository. The ssh key must work without a passphrase prompt (`BatchMode`).

## Reading it

The screens apply rules measured on past data (`docs/PORTFOLIO-RULES.md` in the stock screen's repository, `docs/decisions/` in the crypto one). They follow trends and valuations; they do not forecast, and the pane says nothing the screens do not.
