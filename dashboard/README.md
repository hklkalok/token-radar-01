# Token Radar, radar-2

A token launch radar: it reads a frozen DefiLlama protocol snapshot, ranks the protocols
that can still launch a token of their own by an implied value, and shows a reader how to
farm each one. Static page, no framework, no network: `index.html`, `app.css` and `app.js`
read `data.js`, which `main.ts` writes from the same board.

## The model

```
implied = round( tvl_usd x 0.25
  x (1 + clamp(change_7d, -60, 120) / 100 x 0.5)
  x (0.6 + min(age_days, 1095) / 1095 x 0.4)
  x (1 + 0.02 x min(chains, 5)) )
```

TVL, seven-day growth, tenure with no token, and breadth (how many chains the protocol is
live on, capped at five, two per cent each). No protocol name is special-cased: one function
scores every row, and the page recomputes each row to check the number `board.json` carries.

## What ranks, and what is set aside

The board ranks a protocol only when its record carries no token (no market cap, no
CoinGecko id, no symbol) and it is not a wrapped, staked or bridged product of a token that
already trades. That is the house's own watchlist rule, applied to the whole board: WBTC is
Bitcoin on Ethereum, Binance staked ETH is ETH in a staking product, a bridge is a road
between two chains' tokens. Those 144 protocols are listed in the Set aside view with the
reason, never ranked. The 416 protocols whose token already trades are shown in the Live
token view with their market caps, which are facts, not a model.

## The farm plan

Six steps per protocol, derived from its own record (category, chains, TVL, age): the action,
what it costs and how long it takes. Nothing is a slogan: a lending protocol gets a supply
step, a DEX gets a liquidity step, a curator gets a vault step, and every plan ends with
claiming only from the protocol's own published link and keeping a farm log.

## Run it

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Then open `out/dashboard/index.html`. The board, the detail view and the filtered view are
the three screenshots in `screenshots/`, taken from this build at 1440x900.
