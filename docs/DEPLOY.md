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
