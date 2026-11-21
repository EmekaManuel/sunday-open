# Deploying to Fly.io

One machine runs the web page, the recorder and the publisher in a single process (they share each state read, so RPC use stays low). It must not sleep: `fly.toml` keeps one machine running.

## One-time setup (you run these; nothing here needs a key pasted into chat)

```bash
brew install flyctl
fly auth login
fly launch --no-deploy --copy-config --name sunday-open     # keeps fly.toml; pick the name/region you want
fly volumes create sunday_open_data --size 3 --region iad   # SQLite + indexes + publisher state; ~0.35 GB/day of snapshots at 5-minute cycles
```

## Secrets (read from your local .env without printing them)

```bash
fly secrets set "$(grep '^BASE_RPC_URL=' .env)"
# optional but recommended for the 60s refresh: a paid RPC for BASE_BULK_RPC_URL (publicnode is the default)
```

Each state read is roughly 1,500 RPC calls (positions, quoter ladder, feeds). At a 60-second refresh that exceeds most free tiers; use a paid plan or raise `STATE_REFRESH_MS`.

## Deploy

```bash
fly deploy
fly logs          # expect: "seeded data/spoke_index.json", then "recorded 273 positions ..." every 5 minutes
```

## After the contracts are on mainnet (only after your go-ahead and funding)

```bash
fly secrets set "$(grep '^PUBLISHER_PRIVATE_KEY=' .env)" WEEKEND_PRICE_ADDRESS=0x... PREDICTION_LEDGER_ADDRESS=0x... WEEKEND_GUARD_ADDRESS=0x...
# first run as a dry run (PUBLISHER_SEND unset): the log shows the exact transactions it would send
fly secrets set PUBLISHER_SEND=1      # go live once the dry run looks right
fly secrets set BUILDER_CODE=...      # once registered and the encoding is verified
```

The publisher key is a hot key that only signs `post`, `commit` and `reveal`; it holds a few cents of ETH. Rotate it with `WeekendPrice.transferPublisher` if it is ever exposed.

## Move the local recorder over

The local recorder stops when the laptop sleeps. Once Fly is recording, stop it (`kill $(cat data/recorder.pid)`). To keep the history from this laptop, copy `data/sunday_open_v2.db` to the volume with `fly ssh sftp shell` before the first deploy is live (optional; the TWAP only needs 30 minutes of history).

## Mainnet contract deploy (needs the owner's go-ahead and a funded publisher address)

Dry run done on a funded fork of Base mainnet (same bytecode, same constructor arguments): all three contracts deploy and the script's own checks pass.

| Contract | Gas | Address if deployed from the publisher at nonce 0, 1, 2 |
|---|---|---|
| `WeekendPrice` | 956,943 | `0x067e14720F9d702ad79c12EA93481390C5783Fc9` |
| `PredictionLedger` | 487,200 | `0x6347416590C2F1634e2F60616911514fA1f541f7` |
| `WeekendGuard` | 708,732 | `0x47836d9C5650c130b578F1b731E34640069dBF83` |
| **Total** | **2,152,875** | about 0.000013 ETH (about $0.02) at 0.006 gwei; about $0.21 if gas spikes 10x; plus a Base data fee under $0.001 |

Settings baked into the script: staleness 6 hours for both `WeekendPrice` and `PredictionLedger`; ledger reference feed is the NVDAc feed; the guard needs a weekend price under 30 minutes old and at least 2 sources, and pauses borrowing at a 5% gap. `DemoMarket` is not deployed (fork/demo only). The addresses above only hold if the publisher address has made no other transactions first.

```bash
# 1. check the balance (should be at least 0.0005 ETH; 0.003 ETH recommended for the first live weekend)
set -a; . ./.env; set +a
cast balance "$PUBLISHER_ADDRESS" --rpc-url "$BASE_RPC_URL"

# 2. deploy (broadcasts three transactions; the key is read from the environment and never printed)
/opt/homebrew/bin/forge script contracts/script/Deploy.s.sol --rpc-url "$BASE_RPC_URL" --private-key "$PUBLISHER_PRIVATE_KEY" --broadcast

# 3. record the printed addresses in .env as WEEKEND_PRICE_ADDRESS, PREDICTION_LEDGER_ADDRESS, WEEKEND_GUARD_ADDRESS,
#    then put them on Fly and start the publisher as a dry run
fly secrets set "$(grep '^PUBLISHER_PRIVATE_KEY=' .env)" "$(grep '^WEEKEND_PRICE_ADDRESS=' .env)" "$(grep '^PREDICTION_LEDGER_ADDRESS=' .env)" "$(grep '^WEEKEND_GUARD_ADDRESS=' .env)"

# 4. when the dry-run log looks right, go live
fly secrets set PUBLISHER_SEND=1
```

Verifying the source on Basescan needs an Etherscan API key (a free one works for Base): add `--verify --etherscan-api-key "$ETHERSCAN_API_KEY"` to step 2.
