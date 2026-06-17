#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000';
const ADDRESS_RE = /0x[a-fA-F0-9]{40}/g;

function parseArgs(argv) {
  const args = { config: 'config.json' };
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--config' || arg === '-c') {
      if (!argv[i + 1]) throw new Error(`${arg} requires a file path`);
      args.config = argv[i + 1];
      i += 1;
    } else if (arg === '--wallets' || arg === '-w') {
      if (!argv[i + 1]) throw new Error(`${arg} requires a file path`);
      args.walletsFile = argv[i + 1];
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function printHelp() {
  console.log(`Usage: node src/check-wallets.js [options]

Options:
  -c, --config <file>   Config JSON path. Default: config.json
  -w, --wallets <file>  Wallet list path. Overrides config.walletsFile
  -h, --help            Show this help message`);
}

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Config file not found: ${filePath}`);
    throw new Error(`Failed to read config ${filePath}: ${error.message}`);
  }
}
function resolveFrom(baseDir, maybeRelative) {
  if (!maybeRelative) return maybeRelative;
  return path.isAbsolute(maybeRelative) ? maybeRelative : path.resolve(baseDir, maybeRelative);
}

function normalizeAddress(address) {
  return String(address || '').trim().toLowerCase();
}

function uniq(values) {
  return [...new Set(values.filter(Boolean))];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRateLimitError(error) {
  return /rate limit|too many requests|max calls per sec/i.test(String(error && error.message ? error.message : error));
}

function normalizeAlchemyApiKey(apiKey) {
  const value = String(apiKey || '').trim();
  if (!value) return '';

  try {
    const url = new URL(value);
    const parts = url.pathname.split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
  } catch (_) {
    return value;
  }
}

function loadWallets(walletsFile) {
  let text;
  try {
    text = fs.readFileSync(walletsFile, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Wallet file not found: ${walletsFile}`);
    throw error;
  }
  const matches = text.match(ADDRESS_RE) || [];
  return uniq(matches.map(normalizeAddress));
}
function toNumber(value, fallback = 0) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function asNonNegativeNumber(value, fallback, name) {
  const number = toNumber(value, fallback);
  if (number < 0) throw new Error(`${name} must be 0 or greater`);
  return number;
}

function normalizeContractFilter(contracts) {
  return uniq((contracts || []).map(normalizeAddress)).filter(Boolean);
}

function assertAddressList(addresses, name) {
  const invalid = addresses.filter((address) => !/^0x[a-f0-9]{40}$/.test(address));
  if (invalid.length) throw new Error(`${name} contains invalid address(es): ${invalid.join(', ')}`);
}

function validateConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('Config must be a JSON object');
  if (!config.apis || typeof config.apis !== 'object') config.apis = {};
  if (!config.filters || typeof config.filters !== 'object') config.filters = {};
  if (!config.sybilWeights || typeof config.sybilWeights !== 'object') config.sybilWeights = {};

  const filters = config.filters;
  filters.minMainnetTx = asNonNegativeNumber(filters.minMainnetTx, 5, 'filters.minMainnetTx');
  filters.minWalletAgeDays = asNonNegativeNumber(filters.minWalletAgeDays, 30, 'filters.minWalletAgeDays');
  filters.minActiveDays = asNonNegativeNumber(filters.minActiveDays, 3, 'filters.minActiveDays');
  filters.minMintedNfts = asNonNegativeNumber(filters.minMintedNfts, 1, 'filters.minMintedNfts');
  filters.minHoldingRate = asNonNegativeNumber(filters.minHoldingRate, 0.5, 'filters.minHoldingRate');
  if (filters.minHoldingRate > 1) throw new Error('filters.minHoldingRate must be between 0 and 1');
  filters.maxSybilScore = asNonNegativeNumber(filters.maxSybilScore, 45, 'filters.maxSybilScore');
  filters.requireCurrentNftHolding = Boolean(filters.requireCurrentNftHolding);
  filters.requireHoldingsCheck = Boolean(filters.requireHoldingsCheck);

  const weights = config.sybilWeights;
  weights.lowTxCount = asNonNegativeNumber(weights.lowTxCount, 20, 'sybilWeights.lowTxCount');
  weights.newWallet = asNonNegativeNumber(weights.newWallet, 20, 'sybilWeights.newWallet');
  weights.lowActiveDays = asNonNegativeNumber(weights.lowActiveDays, 15, 'sybilWeights.lowActiveDays');
  weights.noMintedNfts = asNonNegativeNumber(weights.noMintedNfts, 15, 'sybilWeights.noMintedNfts');
  weights.lowHoldingRate = asNonNegativeNumber(weights.lowHoldingRate, 20, 'sybilWeights.lowHoldingRate');
  weights.noCurrentNftHolding = asNonNegativeNumber(weights.noCurrentNftHolding, 10, 'sybilWeights.noCurrentNftHolding');

  config.concurrency = Math.max(1, Math.floor(asNonNegativeNumber(config.concurrency, 2, 'concurrency')));
  config.requestDelayMs = asNonNegativeNumber(config.requestDelayMs, 450, 'requestDelayMs');
  config.etherscanDelayMs = asNonNegativeNumber(config.etherscanDelayMs || config.requestDelayMs, config.requestDelayMs, 'etherscanDelayMs');
  config.alchemyDelayMs = asNonNegativeNumber(config.alchemyDelayMs || config.requestDelayMs, config.requestDelayMs, 'alchemyDelayMs');
  config.etherscanMaxRetries = Math.floor(asNonNegativeNumber(config.etherscanMaxRetries, 4, 'etherscanMaxRetries'));
  config.nftContracts = normalizeContractFilter(config.nftContracts);
  assertAddressList(config.nftContracts, 'nftContracts');

  return config;
}
function dayKey(timestampSeconds) {
  return new Date(timestampSeconds * 1000).toISOString().slice(0, 10);
}

function tokenKey(contractAddress, tokenId) {
  return `${normalizeAddress(contractAddress)}:${String(tokenId || '0').toLowerCase()}`;
}

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  if (!/[",\n\r]/.test(text)) return text;
  return `"${text.replace(/"/g, '""')}"`;
}

function writeCsv(filePath, rows) {
  const headers = [
    'wallet',
    'pass',
    'sybilScore',
    'mainnetTxCount',
    'walletAgeDays',
    'activeDays',
    'mintedNftCount',
    'holdingsChecked',
    'currentNftHoldingCount',
    'heldMintedNftCount',
    'holdingRate',
    'reasons',
    'errors'
  ];
  const lines = [headers.join(',')];
  for (const row of rows) {
    lines.push(headers.map((header) => csvEscape(Array.isArray(row[header]) ? row[header].join('; ') : row[header])).join(','));
  }
  fs.writeFileSync(filePath, `${lines.join('\n')}\n`, 'utf8');
}

function writePassedWallets(txtPath, csvPath, rows) {
  const passedRows = rows.filter((row) => row.pass);
  const addresses = passedRows.map((row) => row.wallet);
  fs.writeFileSync(txtPath, addresses.length ? `${addresses.join('\n')}\n` : '', 'utf8');

  const headers = ['wallet', 'sybilScore', 'mainnetTxCount', 'walletAgeDays', 'activeDays', 'mintedNftCount', 'holdingRate'];
  const lines = [headers.join(',')];
  for (const row of passedRows) {
    lines.push(headers.map((header) => csvEscape(row[header])).join(','));
  }
  fs.writeFileSync(csvPath, `${lines.join('\n')}\n`, 'utf8');

  return passedRows.length;
}

class EtherscanClient {
  constructor(apiKey, delayMs, chainId = '1', maxRetries = 4) {
    this.apiKey = apiKey;
    this.delayMs = delayMs;
    this.chainId = String(chainId || '1');
    this.maxRetries = maxRetries;
    this.lastRequestAt = 0;
    this.queue = Promise.resolve();
  }

  async request(params) {
    const task = this.queue.then(() => this.requestWithRetries(params));
    this.queue = task.catch(() => {});
    return task;
  }

  async requestWithRetries(params) {
    let lastError = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt += 1) {
      try {
        return await this.requestOnce(params);
      } catch (error) {
        lastError = error;
        if (!isRateLimitError(error) || attempt === this.maxRetries) break;
        const backoffMs = Math.min(15000, 1500 * (attempt + 1));
        await sleep(backoffMs);
      }
    }

    throw lastError;
  }

  async requestOnce(params) {
    if (!this.apiKey || this.apiKey.includes('PUT_')) {
      throw new Error('Missing Etherscan API key. Set apis.etherscanApiKey in config.json.');
    }

    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.delayMs) await sleep(this.delayMs - elapsed);

    const url = new URL('https://api.etherscan.io/v2/api');
    for (const [key, value] of Object.entries({ chainid: this.chainId, ...params, apikey: this.apiKey })) {
      url.searchParams.set(key, value);
    }

    this.lastRequestAt = Date.now();
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Etherscan HTTP ${response.status}`);
    const data = await response.json();

    if (data.status === '0' && data.message !== 'No transactions found') {
      throw new Error(`Etherscan ${data.message || 'error'}: ${data.result || 'unknown error'}`);
    }

    return Array.isArray(data.result) ? data.result : [];
  }

  async requestAllPages(params, pageSize = 10000) {
    const all = [];
    for (let page = 1; ; page += 1) {
      const batch = await this.request({ ...params, page, offset: pageSize });
      all.push(...batch);
      if (batch.length < pageSize) break;
    }
    return all;
  }

  async getNormalTxs(wallet) {
    return this.requestAllPages({
      module: 'account',
      action: 'txlist',
      address: wallet,
      startblock: 0,
      endblock: 99999999,
      sort: 'asc'
    });
  }

  async getErc721Transfers(wallet) {
    return this.requestAllPages({
      module: 'account',
      action: 'tokennfttx',
      address: wallet,
      startblock: 0,
      endblock: 99999999,
      sort: 'asc'
    });
  }

  async getErc1155Transfers(wallet) {
    return this.requestAllPages({
      module: 'account',
      action: 'token1155tx',
      address: wallet,
      startblock: 0,
      endblock: 99999999,
      sort: 'asc'
    });
  }
}

class AlchemyClient {
  constructor(apiKey, delayMs) {
    this.apiKey = normalizeAlchemyApiKey(apiKey);
    this.delayMs = delayMs;
    this.lastRequestAt = 0;
    this.authFailed = false;
  }

  get enabled() {
    return Boolean(this.apiKey && !this.apiKey.includes('PUT_') && !this.authFailed);
  }

  async request(pathname, searchParams) {
    if (!this.enabled) return null;

    const elapsed = Date.now() - this.lastRequestAt;
    if (elapsed < this.delayMs) await sleep(this.delayMs - elapsed);

    const url = new URL(`https://eth-mainnet.g.alchemy.com/nft/v3/${this.apiKey}/${pathname}`);
    for (const [key, value] of Object.entries(searchParams || {})) {
      if (value != null && value !== '') url.searchParams.set(key, value);
    }

    this.lastRequestAt = Date.now();
    const response = await fetch(url);
    if (response.status === 401 || response.status === 403) {
      this.authFailed = true;
      throw new Error(`Alchemy HTTP ${response.status}; check apis.alchemyApiKey or leave it empty to skip holdings`);
    }
    if (!response.ok) throw new Error(`Alchemy HTTP ${response.status}`);
    return response.json();
  }

  async getNftsForOwner(wallet, contractAddresses) {
    if (!this.enabled) return [];

    const all = [];
    const contractBatches = contractAddresses.length ? contractAddresses : [null];

    for (const contractAddress of contractBatches) {
      let pageKey = null;
      do {
        const params = { owner: wallet, withMetadata: 'false', pageSize: 100, pageKey };
        if (contractAddress) params.contractAddresses = [contractAddress];
        const data = await this.request('getNFTsForOwner', params);
        const owned = Array.isArray(data && data.ownedNfts) ? data.ownedNfts : [];
        all.push(...owned);
        pageKey = data && data.pageKey ? data.pageKey : null;
      } while (pageKey);
    }

    return all.filter((nft) => {
      const contract = normalizeAddress(nft.contract && nft.contract.address);
      return contractAddresses.length === 0 || contractAddresses.includes(contract);
    });
  }
}

function summarizeNormalTxs(txs) {
  const successful = txs.filter((tx) => String(tx.isError || '0') === '0');
  const timestamps = successful.map((tx) => toNumber(tx.timeStamp)).filter(Boolean);
  const activeDays = new Set(timestamps.map(dayKey)).size;
  const firstSeenAt = timestamps.length ? Math.min(...timestamps) : null;
  const lastSeenAt = timestamps.length ? Math.max(...timestamps) : null;
  const walletAgeDays = firstSeenAt ? Math.floor((Date.now() - firstSeenAt * 1000) / 86400000) : 0;

  return {
    mainnetTxCount: successful.length,
    walletAgeDays,
    activeDays,
    firstSeenAt: firstSeenAt ? new Date(firstSeenAt * 1000).toISOString() : null,
    lastSeenAt: lastSeenAt ? new Date(lastSeenAt * 1000).toISOString() : null
  };
}

function extractMintedNfts(wallet, transfers, contractFilter) {
  const minted = new Map();
  const normalizedWallet = normalizeAddress(wallet);

  for (const transfer of transfers) {
    const from = normalizeAddress(transfer.from);
    const to = normalizeAddress(transfer.to);
    const contractAddress = normalizeAddress(transfer.contractAddress);
    const tokenId = transfer.tokenID || transfer.tokenId;

    if (from !== ZERO_ADDRESS || to !== normalizedWallet) continue;
    if (contractFilter.length && !contractFilter.includes(contractAddress)) continue;

    minted.set(tokenKey(contractAddress, tokenId), {
      contractAddress,
      tokenId: String(tokenId || '0'),
      tokenName: transfer.tokenName || '',
      tokenSymbol: transfer.tokenSymbol || '',
      standard: transfer.tokenID ? 'ERC721' : 'ERC1155',
      timeStamp: transfer.timeStamp ? new Date(toNumber(transfer.timeStamp) * 1000).toISOString() : null
    });
  }

  return [...minted.values()];
}

function summarizeHoldings(ownedNfts, mintedNfts) {
  const holdingKeys = new Set();
  for (const nft of ownedNfts) {
    const contractAddress = normalizeAddress(nft.contract && nft.contract.address);
    const tokenId = nft.tokenId || nft.tokenID || (nft.id && nft.id.tokenId);
    if (contractAddress) holdingKeys.add(tokenKey(contractAddress, tokenId));
  }

  const mintedKeys = mintedNfts.map((nft) => tokenKey(nft.contractAddress, nft.tokenId));
  const heldMintedNftCount = mintedKeys.filter((key) => holdingKeys.has(key)).length;
  const holdingRate = mintedKeys.length ? heldMintedNftCount / mintedKeys.length : 0;

  return {
    currentNftHoldingCount: holdingKeys.size,
    heldMintedNftCount,
    holdingRate: Number(holdingRate.toFixed(4))
  };
}

function scoreWallet(summary, filters, weights) {
  const reasons = [];
  let sybilScore = 0;

  function add(condition, points, reason) {
    if (!condition) return;
    sybilScore += points;
    reasons.push(reason);
  }

  add(summary.mainnetTxCount < filters.minMainnetTx, weights.lowTxCount, `mainnet tx below ${filters.minMainnetTx}`);
  add(summary.walletAgeDays < filters.minWalletAgeDays, weights.newWallet, `wallet age below ${filters.minWalletAgeDays} days`);
  add(summary.activeDays < filters.minActiveDays, weights.lowActiveDays, `active days below ${filters.minActiveDays}`);
  const shouldScoreHoldings = summary.holdingsChecked || Boolean(filters.requireHoldingsCheck);

  add(summary.mintedNftCount < filters.minMintedNfts, weights.noMintedNfts, `minted NFTs below ${filters.minMintedNfts}`);
  add(shouldScoreHoldings && summary.holdingRate < filters.minHoldingRate, weights.lowHoldingRate, `holding rate below ${filters.minHoldingRate}`);
  add(shouldScoreHoldings && Boolean(filters.requireCurrentNftHolding) && summary.currentNftHoldingCount === 0, weights.noCurrentNftHolding, 'no current NFT holdings');

  const holdingsPass = !shouldScoreHoldings
    || (summary.holdingRate >= filters.minHoldingRate && (!filters.requireCurrentNftHolding || summary.currentNftHoldingCount > 0));

  const hardPass = summary.mainnetTxCount >= filters.minMainnetTx
    && summary.walletAgeDays >= filters.minWalletAgeDays
    && summary.activeDays >= filters.minActiveDays
    && summary.mintedNftCount >= filters.minMintedNfts
    && holdingsPass;

  return {
    sybilScore,
    reasons,
    pass: hardPass && sybilScore <= filters.maxSybilScore
  };
}

async function mapConcurrent(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await fn(items[currentIndex], currentIndex);
    }
  }

  await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
  return results;
}

async function checkWallet(wallet, clients, config) {
  const errors = [];
  const contractFilter = config.nftContracts || [];

  try {
    const [normalTxs, erc721Transfers, erc1155Transfers] = await Promise.all([
      clients.etherscan.getNormalTxs(wallet),
      clients.etherscan.getErc721Transfers(wallet),
      clients.etherscan.getErc1155Transfers(wallet)
    ]);

    const txSummary = summarizeNormalTxs(normalTxs);
    const mintedNfts = extractMintedNfts(wallet, [...erc721Transfers, ...erc1155Transfers], contractFilter);

    let ownedNfts = [];
    let holdingsChecked = false;
    if (clients.alchemy.enabled) {
      try {
        ownedNfts = await clients.alchemy.getNftsForOwner(wallet, contractFilter);
        holdingsChecked = true;
      } catch (error) {
        errors.push(`Alchemy holdings skipped: ${error.message}`);
      }
    } else if (clients.alchemy.authFailed) {
      errors.push('Alchemy holdings skipped: authentication failed earlier in this run.');
    } else {
      errors.push('Alchemy API key not set; current holdings and holding rate were skipped.');
    }

    const holdingSummary = holdingsChecked
      ? summarizeHoldings(ownedNfts, mintedNfts)
      : { currentNftHoldingCount: null, heldMintedNftCount: null, holdingRate: null };
    const summary = {
      wallet,
      ...txSummary,
      mintedNftCount: mintedNfts.length,
      holdingsChecked,
      ...holdingSummary
    };
    const scoring = scoreWallet(summary, config.filters, config.sybilWeights);

    return {
      ...summary,
      ...scoring,
      errors,
      mintedNfts
    };
  } catch (error) {
    return {
      wallet,
      pass: false,
      sybilScore: 999,
      mainnetTxCount: 0,
      walletAgeDays: 0,
      activeDays: 0,
      mintedNftCount: 0,
      holdingsChecked: false,
      currentNftHoldingCount: null,
      heldMintedNftCount: null,
      holdingRate: null,
      reasons: ['wallet check failed'],
      errors: [error.message],
      mintedNfts: []
    };
  }
}

async function main() {
  const args = parseArgs(process.argv);
  if (args.help) {
    printHelp();
    return;
  }
  const configPath = path.resolve(process.cwd(), args.config);
  const configDir = path.dirname(configPath);
  const config = validateConfig(readJson(configPath));

  const walletsFile = resolveFrom(configDir, args.walletsFile || config.walletsFile);
  const outputDir = resolveFrom(configDir, config.outputDir || './results');
  fs.mkdirSync(outputDir, { recursive: true });

  const wallets = loadWallets(walletsFile);
  if (!wallets.length) throw new Error(`No wallet addresses found in ${walletsFile}`);

  const clients = {
    etherscan: new EtherscanClient(config.apis.etherscanApiKey, config.etherscanDelayMs, config.apis.etherscanChainId || config.chainId || '1', config.etherscanMaxRetries),
    alchemy: new AlchemyClient(config.apis.alchemyApiKey, config.alchemyDelayMs)
  };

  console.log(`Checking ${wallets.length} wallet(s)...`);
  const rows = await mapConcurrent(wallets, toNumber(config.concurrency, 2), async (wallet, index) => {
    console.log(`[${index + 1}/${wallets.length}] ${wallet}`);
    return checkWallet(wallet, clients, config);
  });

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(outputDir, `wallet_report_${timestamp}.json`);
  const csvPath = path.join(outputDir, `wallet_report_${timestamp}.csv`);
  const passedTxtPath = path.join(outputDir, `passed_wallets_${timestamp}.txt`);
  const passedCsvPath = path.join(outputDir, `passed_wallets_${timestamp}.csv`);

  fs.writeFileSync(jsonPath, JSON.stringify({ generatedAt: new Date().toISOString(), config: { ...config, apis: { ...config.apis, etherscanApiKey: '***', alchemyApiKey: config.apis.alchemyApiKey ? '***' : '' } }, rows }, null, 2), 'utf8');
  writeCsv(csvPath, rows);
  const passed = writePassedWallets(passedTxtPath, passedCsvPath, rows);

  console.log(`Done. Passed: ${passed}/${rows.length}`);
  console.log(`JSON: ${jsonPath}`);
  console.log(`CSV:  ${csvPath}`);
  console.log(`Passed TXT: ${passedTxtPath}`);
  console.log(`Passed CSV: ${passedCsvPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});

