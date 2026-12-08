# token-radar-01

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hklkalok/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hklkalok/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

This tool starts from a DefiLlama protocol snapshot taken at one fixed moment, so every run looks at the same picture. It picks out the projects that have not put a token into circulation yet, works out what such a launch might be worth for each of them, orders them from the largest figure downwards, and then lays out a practical farming route for every name on the list.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input path/to/snapshot.json
```

Point the input flag at your own snapshot file, and the finished board lands in the output folder.

<small>Entered on [make.fun](https://make.fun/?ref=475k4jnb&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</small>
