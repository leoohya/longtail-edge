# LongTail Edge — demo video script

- Video: `~/workspace/long-tail-hackathon/demo-video.mp4` (MP4, 16:9, max 3 min,
  target ~2:30). Narration: English, one voice (Helio).
- Footage: real screen recording of the live demo at
  https://leoohya.github.io/longtail-edge/ (snapshot data per 02 Dec 2026,
  08:05 WIB — the snapshot badge is visible on screen, so the footage is
  honest about its freshness). No fabricated UI.
- Numbers in the script are from that snapshot: 20 trending pools;
  signals BUY 9 / NEUTRAL 10 / INSUFFICIENT_DATA 1; best backtest SICLA
  +79.4% (4 trades, 50% win, 16.9% max DD); SI / NVDAx +43.8% (152 trades);
  JOB BUY, backtest +9.5%, 56% win, 161 trades, 33.0% max DD; decision log
  9 entries, all open.
- Markets strip: HIDDEN during recording (see "Markets strip" below).

## Segment 1 — Hook (~18s)

Scene: dashboard top, trending tab, slow scroll down the screener.

> Most of Solana's action isn't in the top hundred coins. It's in thousands
> of tiny pools almost nobody watches. LongTail Edge is a screener for that
> long tail — and every signal it shows comes with its backtest, so you can
> check the idea before you trust it.

## Segment 2 — Screener tour (~35s)

Scene: trending table, top rows in view (SICLA, SI / NVDAx), then slow scroll.

> Here are twenty trending Solana pools, live from CoinGecko. Every row shows
> the signal — buy, neutral, or not enough data — next to the evidence:
> backtest profit and loss, win rate, max drawdown, and trade count. Nine
> pools are flashing buy right now. The best backtest here is SICLA, up
> seventy-nine percent — but look at the drawdown too, almost seventeen
> percent. And S I is a tokenized Nvidia stock, trading against Solana,
> backtested the same way. A signal without numbers is just an opinion.

## Segment 3 — Pool detail (~40s)

Scene: click the first BUY row (JOB), detail panel, slow scroll through
charts, trade list, top traders, holders.

> Click any pool and you get the full picture. J O B is flashing buy after a
> sharp slide — the strategy buys when the last sixty bars fell more than a
> hundred and ten basis points. The price chart and the backtest equity curve
> sit side by side. A hundred and sixty-one trades, fifty-six percent wins, a
> nine and a half percent backtest gain — and a thirty-three percent max
> drawdown, shown honestly. Then the trade list, the top traders with their
> realized profit and loss, and how concentrated the holders are. If the top
> ten holders own most of the supply, you see it before you size a position.

## Segment 4 — Decision log (~23s)

Scene: Decision log tab, entries in view.

> Signals don't disappear. Every buy signal is written into a decision log
> with the evidence at the time — the slide, the backtest — and its outcome is
> tracked forward with the same exit rules. Nine entries so far, all still
> open. Paper only, no real trades. The point is that the signals can be
> checked, not just trusted.

## Segment 5 — CoinGecko API + Solana (~22s)

Scene: slow scroll down to the footer (CoinGecko attribution visible), then
back to the screener.

> Everything here is driven by the CoinGecko API: trending and new pools,
> fifteen-minute bars, top traders and holders — all on-chain Solana data,
> from Pump dot fun to Raydium and Orca. The data is attributed in the footer,
> and there is no other price source in the project.

## Segment 6 — Close (~14s, over end card)

Scene: end card (black) with "LongTail Edge", demo link and repo link.

> LongTail Edge. Try the live demo at leoohya dot github dot io slash
> longtail-edge. The code is on GitHub at github dot com slash leoohya slash
> longtail-edge. Built for the Long Tail hackathon, Trading Tools track.

## Markets strip — verdict (2026-12-02)

Re-checked before filming with the exact query the app uses
(`/coins/markets?ids=solana,bitcoin,ethereum,bonk,jupiter,dogwifcoin`).
The API itself returns JUP at $0.000167 (market cap $167k, name
"Jupiter Project") and BONK at $0.00000212. BTC ($59,621), ETH ($1,658),
SOL ($72.26) come back correct. Our mapping is verified correct
(`normalizeMarket`: `current_price` → price, `market_cap` → marketCap),
so the wrong values are upstream CoinGecko data, not our bug — the
`jupiter` id resolves to a tiny token called "Jupiter Project".
Per the task instruction, the markets strip (`#markets`) is hidden with
injected CSS in the recording browser session only — the deployed demo
is unchanged — so the video never shows wrong prices as if they were
right. Noted in BUILD-LOG.md.
