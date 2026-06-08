# Wallet Auditor

Standalone Ethereum wallet auditor for:

- mainnet transaction count
- wallet age and active days
- NFT mint history
- current NFT holdings
- holding rate for minted NFTs
- rule-based sybil score and pass/fail result

This folder is independent from the other projects in `cBot`.

## Setup

1. Copy the example config:

```bash
copy config.example.json config.json
```

2. Add your Etherscan API key in `config.json`.

3. Optional but recommended: add an Alchemy API key. Without Alchemy, current NFT holdings and holding rate are limited because Etherscan is better for transfer history than complete current NFT inventory.

4. Create `data/wallets.txt` with one wallet per line. The script can also extract wallets from messy text/CSV lines.

## Run

```bash
npm run check
```

Or directly:

```bash
node src/check-wallets.js --config config.json
```

## Outputs

Each run writes:

- `results/wallet_report_<timestamp>.json`
- `results/wallet_report_<timestamp>.csv`

## Sybil Filter

This is a configurable heuristic, not an official universal sybil detector. A wallet receives sybil score points for weak signals such as:

- too few mainnet transactions
- new wallet age
- too few active transaction days
- no NFT mints
- low holding rate
- no current NFT holdings, if required

A wallet passes when it satisfies the configured minimums and its `sybilScore` is less than or equal to `maxSybilScore`.

## NFT Contract Filter

Leave `nftContracts` empty to evaluate all detected NFT mint events. Add contract addresses to only count mints and holdings from specific collections.
