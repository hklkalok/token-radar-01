# Token Radar, radar-2

This page is a plain static document, built with no framework and no network calls: once it is built it asks for nothing from outside. Its four files — the page itself, the stylesheet, the dashboard script, and this note — all draw on the same data script the entry program writes out, so the figures you see here and the figures in the board file come from one shared source.

## The model

Every ranked row is priced with one shared calculation:

```text
implied value = round(tvl_usd × 0.25 × (1 + clamp(change_7d, -60, 120) / 100 × 0.5) × (0.6 + min(age_days, 1095) / 1095 × 0.4) × (1 + 0.02 × min(chains, 5)))
```

Four things feed into that figure. The first is the locked value the protocol already holds. The second is how that locked value moved over the past seven days, held inside a band so a single wild week cannot take over the result. The third is how long the protocol has run without a token, with the benefit levelling off after three years. The fourth is how widely it spreads across chains, worth two per cent a chain and stopping at five. A single scoring routine applies this arithmetic to every row, and the page works each row through the same arithmetic again, so any figure carried in the board file gets checked against a fresh calculation before it is shown.

## What ranks, and what is set aside

A protocol only earns a place on the ranked board when its record shows no token of its own, and when it is not simply a wrapped, staked, or bridged version of a token that is already trading. Anything failing that test is left off the ranking, and 144 protocols are set aside in that way, each one with its own reason recorded alongside it. The other side of the picture is kept visible too: 416 protocols whose token already trades appear in the live view, together with their market caps, so the ranked names can be read against the market as it stands.

## The farm plan

Each ranked protocol carries six steps, and those steps are shaped by that protocol's own record — its category, the chains it runs on, its locked value, and its age. Every step spells out what to do, what it is likely to cost, and how much time it should take. The sequence finishes with two habits that matter more than any single move: claim only through the protocol's own published link, and keep a farm log of everything you did.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

Open the built dashboard page to browse the board. The three screenshots in the screenshots folder were taken from this build at 1440 by 900 pixels.
