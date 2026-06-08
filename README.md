# Wallet Auditor

Ethereum wallet auditor for checking mainnet activity, NFT mint history, current NFT holdings, holding rate, and sybil-style pass/fail scoring.

It is designed for reviewing wallet lists before allowlists, raffles, mints, campaigns, community checks, or internal wallet hygiene reviews.

## Features

- Reads wallet addresses from plain text, CSV, or messy exported files
- Checks Ethereum mainnet transaction history with Etherscan API V2
- Calculates wallet age from the first successful mainnet transaction
- Counts active transaction days
- Detects NFT mint events from ERC-721 and ERC-1155 zero-address transfers
- Checks current NFT holdings with Alchemy, when an Alchemy key is configured
- Calculates holding rate for NFTs minted by the wallet
- Produces rule-based sybil scores with pass/fail results
- Writes both CSV and JSON reports

## Quick Start

Use `npm.cmd` on Windows PowerShell if `npm` is blocked by execution policy.

```bash
cd C:\Users\adeye\Documents\Bots\cBot\wallet-auditor
npm.cmd start
```

If you are using a shell where `npm` works normally:

```bash
npm start
```

## Setup

1. Copy the example config if `config.json` does not already exist:

```bash
copy config.example.json config.json
```

2. Add your Etherscan API key to `config.json`. Ethereum mainnet uses `etherscanChainId: "1"`:

```json
"etherscanApiKey": "YOUR_ETHERSCAN_KEY"
```

3. Optional but recommended: add an Alchemy API key. A raw key or full Alchemy URL is accepted:

```json
"alchemyApiKey": "YOUR_ALCHEMY_KEY"
```

4. Add wallet addresses to:

```text
data/wallets.txt
```

One wallet per line is best, but the script can extract `0x...` addresses from CSV or messy text.

## Config

Main settings live in `config.json`.

```json
{
  "walletsFile": "./data/wallets.txt",
  "outputDir": "./results",
  "concurrency": 2,
  "requestDelayMs": 450,
  "etherscanDelayMs": 450,
  "etherscanMaxRetries": 4,
  "apis": {
    "etherscanApiKey": "YOUR_ETHERSCAN_KEY",
    "etherscanChainId": "1",
    "alchemyApiKey": "YOUR_ALCHEMY_KEY"
  },
  "filters": {
    "minMainnetTx": 5,
    "minWalletAgeDays": 30,
    "minActiveDays": 3,
    "minMintedNfts": 1,
    "minHoldingRate": 0.5,
    "requireCurrentNftHolding": false,
    "requireHoldingsCheck": false,
    "maxSybilScore": 45
  },
  "nftContracts": []
}
```

## Filter Meaning

- `minMainnetTx`: minimum successful Ethereum mainnet transactions
- `minWalletAgeDays`: minimum age since first successful mainnet transaction
- `minActiveDays`: minimum number of unique days with successful transactions
- `minMintedNfts`: minimum NFT mint count detected from zero-address transfers
- `minHoldingRate`: minimum percentage of minted NFTs still held, from `0` to `1`
- `requireCurrentNftHolding`: fail wallets with no current NFT holdings when enabled
- `requireHoldingsCheck`: when `true`, fail/score holding-rate rules even if Alchemy holdings are unavailable
- `maxSybilScore`: maximum score allowed for a wallet to pass

## NFT Contract Filter

Leave `nftContracts` empty to evaluate all detected NFT mint events.

Add contract addresses to only count mints and holdings from specific collections:

```json
"nftContracts": [
  "0x1234567890abcdef1234567890abcdef12345678"
]
```

## Output

Each run writes timestamped reports to `results/`:

```text
results/wallet_report_<timestamp>.json
results/wallet_report_<timestamp>.csv
results/passed_wallets_<timestamp>.txt
results/passed_wallets_<timestamp>.csv
```

`passed_wallets_<timestamp>.txt` contains only wallet addresses that passed, one per line. It is useful when you want to feed the approved wallets into another script.

CSV columns include:

```text
wallet, pass, sybilScore, mainnetTxCount, walletAgeDays, activeDays, mintedNftCount, holdingsChecked, currentNftHoldingCount, heldMintedNftCount, holdingRate, reasons, errors
```

The JSON report also includes detailed minted NFT records.

## Sybil Scoring

The sybil filter is a configurable heuristic, not an official universal sybil detector.

The score starts at `0`. The script adds points from `sybilWeights` whenever a wallet fails a matching rule:

```json
{
  "lowTxCount": 20,
  "newWallet": 20,
  "lowActiveDays": 15,
  "noMintedNfts": 15,
  "lowHoldingRate": 20,
  "noCurrentNftHolding": 10
}
```

Scoring rules:

- Add `lowTxCount` when `mainnetTxCount < minMainnetTx`
- Add `newWallet` when `walletAgeDays < minWalletAgeDays`
- Add `lowActiveDays` when `activeDays < minActiveDays`
- Add `noMintedNfts` when `mintedNftCount < minMintedNfts`
- Add `lowHoldingRate` when holdings are checked and `holdingRate < minHoldingRate`
- Add `noCurrentNftHolding` when holdings are checked, `requireCurrentNftHolding` is `true`, and `currentNftHoldingCount` is `0`

A wallet passes only when both are true:

- It satisfies the hard minimums: tx count, wallet age, active days, minted NFT count, and holding rules when enabled.
- Its `sybilScore` is less than or equal to `maxSybilScore`.

Example with default weights: if a wallet has too few transactions and no detected NFT mints, its score is `20 + 15 = 35`.

If Alchemy holdings are unavailable, holding-rate scoring is skipped unless `requireHoldingsCheck` is `true`.

## Scripts

```bash
npm.cmd start
```

Runs the auditor with `config.json`.

```bash
npm.cmd run check
```

Alias for the same wallet audit command.

```bash
npm.cmd run validate
```

Checks JavaScript syntax only. It does not call APIs or audit wallets.

## Safety

The `.gitignore` keeps local secrets and generated data out of Git:

- `config.json`
- `data/wallets.txt`
- `results/`
- `.env` files
- `node_modules/`

Do not commit API keys, private keys, or private wallet lists.

## Limitations

- Etherscan API rate limits can slow large wallet lists. The auditor serializes Etherscan calls and retries rate-limit responses.
- Alchemy is recommended for current NFT holdings and holding-rate accuracy. If Alchemy is missing or invalid, holding-rate scoring is skipped unless `requireHoldingsCheck` is enabled.
- NFT mint detection is based on zero-address transfer events, which covers standard mints but may miss unusual contract behavior.
- Current scoring is rule-based. It should be treated as a filter signal, not proof that a wallet is or is not sybil.
- Etherscan requests now use API V2 and default to Ethereum mainnet with `etherscanChainId: "1"`. Alchemy holdings are still Ethereum-mainnet only in this version.

## Improvement Ideas

- Extend full multi-chain support for Base, Arbitrum, Optimism, Polygon, and BNB Chain, including matching NFT holdings providers
- Add retry/backoff handling for API rate limits
- Add cache files so repeated wallet checks are faster and cheaper
- Add richer sybil signals, such as funding source clustering and repeated behavior patterns
- Add ENS lookup and wallet balance checks
- Add a web dashboard for uploading wallet lists and viewing reports
- Add collection-specific holding duration, not just current holding rate
- Add CLI flags for quick overrides, such as `--min-tx 10` or `--contracts file.txt`
- Add tests for scoring, wallet parsing, and report generation

## GitHub Description

```text
Ethereum wallet auditor for tx activity, NFT mints, holdings, holding rate, and sybil-style scoring.
```

Suggested topics:

```text
ethereum, wallets, nft, sybil-detection, etherscan, alchemy, wallet-analysis, nodejs
```
