const {
  AbstractProvider,
  Contract,
  FetchRequest,
  Interface,
  JsonRpcProvider,
  Network,
  Wallet,
  getAddress,
  keccak256,
  toUtf8Bytes,
} = require("ethers");

const FACTORY_ABI = [
  "function token() view returns (address)",
  "function owner() view returns (address)",
  "function admin() view returns (address)",
  "function accountOf(address user) view returns (address)",
  "function isAccount(address account) view returns (bool)",
  "event AccountCreated(address indexed user, address indexed account)",
];
const TOKEN_ABI = [
  "function allowance(address owner,address spender) view returns (uint256)",
  "function balanceOf(address account) view returns (uint256)",
  "function decimals() view returns (uint8)",
  "event Transfer(address indexed from,address indexed to,uint256 value)",
];
const ACCOUNT_ABI = [
  "function owner() view returns (address)",
  "function token() view returns (address)",
  "function executedPH(bytes32) view returns (bool)",
  "function executePH(bytes32 phRequestId,address recipientA,address recipientB,uint256 deadline,bytes adminSignature)",
  "function executeBatchPH(bytes32[] phRequestIds,address[] recipients,uint256[] deadlines,bytes[] adminSignatures)",
  "event PHRecipientPaid(bytes32 indexed phRequestId,address indexed sender,address indexed recipient,uint256 amount,uint8 splitIndex)",
  "event PHPaymentExecuted(bytes32 indexed phRequestId,address indexed sender,address recipientA,address recipientB,uint256 totalAmount)",
  "event PHBatchExecuted(bytes32[] phRequestIds,address indexed sender,uint256 phCount,uint256 totalAmount)",
];
const factoryInterface = new Interface(FACTORY_ABI);
const tokenInterface = new Interface(TOKEN_ABI);
const accountInterface = new Interface(ACCOUNT_ABI);

function config() {
  const chainId = Number(process.env.PEERGOLD_CHAIN_ID || 97);
  if (chainId !== 56 && chainId !== 97) {
    throw new Error("PEERORBIT blockchain integration only supports BNB Smart Chain Mainnet (56) or Testnet (97).");
  }
  const isMainnet = chainId === 56;
  const networkName = isMainnet ? "BNB Smart Chain" : "BNB Testnet";
  const defaultRpc = isMainnet
    ? "https://bsc-dataseed.binance.org"
    : "https://bsc-testnet-dataseed.bnbchain.org";
  const defaultFallbacks = isMainnet
    ? "https://bsc-dataseed1.defibit.io,https://bsc-dataseed1.ninicoin.io,https://bsc.publicnode.com"
    : "https://bsc-testnet.bnbchain.org,https://bsc-prebsc-dataseed.bnbchain.org";
  const rpcUrl = String(process.env.PEERGOLD_RPC_URL || defaultRpc).trim();
  const fallbackUrls = String(process.env.PEERGOLD_RPC_FALLBACK_URLS || defaultFallbacks)
    .split(",").map((url) => url.trim()).filter(Boolean);
  const rpcUrls = [...new Set([rpcUrl, ...fallbackUrls])];
  const factoryAddress = String(process.env.PEERGOLD_FACTORY_ADDRESS || "").trim();
  const tokenAddress = String(process.env.PEERGOLD_TOKEN_ADDRESS || "").trim();
  if (!factoryAddress || !tokenAddress) throw new Error("Set PEERGOLD_FACTORY_ADDRESS and PEERGOLD_TOKEN_ADDRESS in backend/.env.");
  const tokenDecimals = Number(process.env.PEERGOLD_TOKEN_DECIMALS || (isMainnet ? 18 : 6));
  if (!Number.isInteger(tokenDecimals) || (tokenDecimals !== 6 && tokenDecimals !== 18)) {
    throw new Error("PEERGOLD_TOKEN_DECIMALS must be 18 (BSC Mainnet USDT) or 6 (Testnet mUSDT).");
  }
  const unitScale = 10n ** BigInt(tokenDecimals);
  const phSplitUnits = 10n * unitScale;
  const phTotalUnits = 20n * unitScale;
  return {
    chainId,
    isMainnet,
    networkName,
    rpcUrl,
    rpcUrls,
    factoryAddress: getAddress(factoryAddress),
    tokenAddress: getAddress(tokenAddress),
    tokenDecimals,
    phSplitUnits,
    phTotalUnits,
  };
}

class FailoverJsonRpcProvider extends AbstractProvider {
  constructor(urls, chainId) {
    super(chainId);
    this.rpcChainId = Number(chainId);
    this.activeIndex = 0;
    this.checkedEndpoints = new Set();
    this.invalidEndpoints = new Set();
    this.failedUntil = new Map();
    this.cooldownMs = 30_000;
    const configuredTimeout=Number(process.env.PEERGOLD_RPC_TIMEOUT_MS || 4_500);
    const timeout=Number.isFinite(configuredTimeout)?Math.max(3_500,Math.min(60_000,configuredTimeout)):4_500;
    this.rpcProviders = urls.map((url) => {
      const request = new FetchRequest(url);
      request.timeout = timeout;
      return new JsonRpcProvider(request, chainId, { staticNetwork: true, batchMaxCount: 10 });
    });
  }

  async _detectNetwork() {
    return Network.from(this.rpcChainId);
  }

  async _perform(request) {
    let lastError = null;
    const now=Date.now();
    const allIndexes=this.rpcProviders.map((_,index)=>index).filter((index)=>!this.invalidEndpoints.has(index));
    const readyIndexes=allIndexes.filter((index)=>(this.failedUntil.get(index)||0)<=now);
    const candidates=readyIndexes.length?readyIndexes:allIndexes.sort((a,b)=>(this.failedUntil.get(a)||0)-(this.failedUntil.get(b)||0));
    const order=[this.activeIndex,...candidates.filter((index)=>index!==this.activeIndex)];
    for (const index of [...new Set(order)].filter((index)=>candidates.includes(index))) {
      const provider = this.rpcProviders[index];
      try {
        if (!this.checkedEndpoints.has(index)) {
          const chainIdHex = await provider.send('eth_chainId', []);
          if (Number(BigInt(chainIdHex)) !== this.rpcChainId) {
            const mismatch = Object.assign(new Error(`RPC endpoint ${index + 1} is on chain ${Number(BigInt(chainIdHex))}, not ${this.rpcChainId}.`), { code: 'UNSUPPORTED_NETWORK' });
            lastError = mismatch;
            this.invalidEndpoints.add(index);
            continue;
          }
          this.checkedEndpoints.add(index);
        }
        const result = await provider._perform(request);
        this.activeIndex = index;
        this.failedUntil.delete(index);
        return result;
      } catch (error) {
        lastError = error;
        const transient = ['TIMEOUT','ETIMEDOUT','ECONNRESET','ECONNREFUSED','ENOTFOUND','NETWORK_ERROR','SERVER_ERROR'].includes(String(error?.code || '')) ||
          /request timeout|fetch failed|network error|socket hang up|econnreset|econnrefused|enotfound|rate limit/i.test(String(error?.message || ''));
        if (!transient) throw error;
        this.failedUntil.set(index,Date.now()+this.cooldownMs);
      }
    }
    if(this.invalidEndpoints.size===this.rpcProviders.length && lastError?.code==='UNSUPPORTED_NETWORK') throw lastError;
    const unavailable=Object.assign(new Error(`All configured ${this.rpcChainId === 56 ? 'BNB Smart Chain' : 'BNB Testnet'} RPC endpoints are unavailable.`), {
      code:'BLOCKCHAIN_RPC_UNAVAILABLE',status:503,cause:lastError||undefined
    });
    throw unavailable;
  }

  destroy() {
    for (const provider of this.rpcProviders) provider.destroy();
    return super.destroy();
  }
}

let providerCache;
function getProvider() {
  const cfg = config();
  const cacheKey = cfg.rpcUrls.join('|');
  if (!providerCache || providerCache._peergoldRpcKey !== cacheKey) {
    providerCache = new FailoverJsonRpcProvider(cfg.rpcUrls, cfg.chainId);
    providerCache._peergoldRpcKey = cacheKey;
  }
  return providerCache;
}

async function assertNetwork(provider = getProvider()) {
  const cfg = config();
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== cfg.chainId) throw new Error(`Connected RPC is chain ${network.chainId}; expected ${cfg.networkName} (${cfg.chainId}).`);
  return network;
}

function getFactory(provider = getProvider()) {
  return new Contract(config().factoryAddress, FACTORY_ABI, provider);
}
function getToken(provider = getProvider(), tokenAddress = config().tokenAddress) {
  return new Contract(getAddress(tokenAddress), TOKEN_ABI, provider);
}

// Used by PIN checkout recovery to distinguish an abandoned wallet prompt from
// a transaction that may already have been broadcast without its hash reaching us.
async function getPendingTransactionCount(walletAddress, { minResponses = 1 } = {}) {
  const provider = getProvider();
  const cfg = config();
  const address = getAddress(walletAddress);
  // Use the highest pending nonce from the configured endpoints. Recovery/release
  // callers require a two-endpoint quorum so one lagging RPC cannot free a payment.
  const checks = await Promise.allSettled(provider.rpcProviders.map(async (endpoint) => {
    const chainIdHex = await endpoint.send('eth_chainId', []);
    if (Number(BigInt(chainIdHex)) !== cfg.chainId) throw Object.assign(new Error(`A configured RPC endpoint is not on ${cfg.networkName} (${cfg.chainId}).`), { code: 'UNSUPPORTED_NETWORK' });
    return Number(await endpoint.getTransactionCount(address, 'pending'));
  }));
  const valid = checks.filter((result) => result.status === 'fulfilled').map((result) => result.value);
  const requiredResponses = Math.max(1, Math.min(3, Number(minResponses) || 1));
  if (valid.length < requiredResponses) {
    const failed = checks.find((result) => result.status === 'rejected');
    throw Object.assign(new Error(`Unable to verify the wallet pending nonce on the required ${requiredResponses}-endpoint ${cfg.networkName} RPC quorum. Keep the PIN checkout locked and retry.`), {
      code: 'BLOCKCHAIN_RPC_UNAVAILABLE', status: 503, cause: failed?.reason
    });
  }
  return Math.max(...valid);
}

async function validateAccountConfiguration({ ownerAddress, accountAddress }) {
  const provider=getProvider();
  await assertNetwork(provider);
  const cfg=config();
  const factory=getFactory(provider);
  const account=new Contract(getAddress(accountAddress),ACCOUNT_ABI,provider);
  const [factoryToken,factoryAdmin,mappedAccount,accountOwner,accountToken]=await Promise.all([
    factory.token(),factory.admin(),factory.accountOf(getAddress(ownerAddress)),account.owner(),account.token()
  ]);
  if(getAddress(factoryToken).toLowerCase()!==cfg.tokenAddress.toLowerCase())
    throw Object.assign(new Error('The deployed Factory is configured with a different token than backend PEERGOLD_TOKEN_ADDRESS.'),{status:409});
  const privateKey=String(process.env.PEERGOLD_ADMIN_PRIVATE_KEY||process.env.PEERGOLD_SIGNER_PRIVATE_KEY||'').trim();
  if(!privateKey) throw Object.assign(new Error('PEERGOLD_ADMIN_PRIVATE_KEY is not configured on the backend.'),{status:503});
  let signerAddress;
  try { signerAddress=new Wallet(privateKey).address; }
  catch { throw Object.assign(new Error('The backend PEERORBIT admin signing key is invalid.'),{status:503}); }
  if(getAddress(factoryAdmin).toLowerCase()!==getAddress(signerAddress).toLowerCase())
    throw Object.assign(new Error('The backend admin signing wallet does not match the deployed Factory admin. No payment approval should be made.'),{status:409});
  if(getAddress(mappedAccount).toLowerCase()!==getAddress(accountAddress).toLowerCase())
    throw Object.assign(new Error('The individual account is not mapped to this wallet by the configured Factory.'),{status:409});
  if(getAddress(accountOwner).toLowerCase()!==getAddress(ownerAddress).toLowerCase())
    throw Object.assign(new Error('The individual account owner does not match the verified member wallet.'),{status:403});
  if(getAddress(accountToken).toLowerCase()!==cfg.tokenAddress.toLowerCase())
    throw Object.assign(new Error('The individual account was deployed with a different token contract.'),{status:409});
  return {chainId:cfg.chainId,factoryAddress:cfg.factoryAddress,tokenAddress:cfg.tokenAddress,accountAddress:getAddress(accountAddress),ownerAddress:getAddress(ownerAddress),signerReady:true};
}

async function getWalletIntelligence(walletAddress) {
  const provider = getProvider();
  await assertNetwork(provider);
  const cfg = config();
  const wallet = getAddress(walletAddress);
  const token = getToken(provider);
  const [rawToken, decimals, rawGas, blockNumber] = await Promise.all([
    token.balanceOf(wallet),
    token.decimals(),
    provider.getBalance(wallet),
    provider.getBlockNumber(),
  ]);
  const { formatUnits } = require("ethers");
  return {
    walletAddress: wallet,
    chainId: cfg.chainId,
    tokenAddress: cfg.tokenAddress,
    tokenBalance: Number(formatUnits(rawToken, decimals)),
    nativeBnbBalance: Number(formatUnits(rawGas, 18)),
    blockNumber,
    observedAt: new Date().toISOString(),
  };
}

async function getAccountForWallet(walletAddress) {
  const provider = getProvider();
  await assertNetwork(provider);
  const factory = getFactory(provider);
  const accountAddress = await factory.accountOf(getAddress(walletAddress));
  return accountAddress === "0x0000000000000000000000000000000000000000" ? null : getAddress(accountAddress);
}

async function verifyAccountCreation({ walletAddress, txHash }) {
  const provider = getProvider();
  await assertNetwork(provider);
  const cfg = config();
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1 || receipt.to?.toLowerCase() !== cfg.factoryAddress.toLowerCase() || receipt.from.toLowerCase() !== getAddress(walletAddress).toLowerCase()) {
    throw Object.assign(new Error("Account creation transaction is not a successful Factory transaction."), { status: 400 });
  }
  const expectedUser = getAddress(walletAddress);
  const created = receipt.logs.map((log) => {
    if (log.address.toLowerCase() !== cfg.factoryAddress.toLowerCase()) return null;
    try { return factoryInterface.parseLog(log); } catch { return null; }
  }).find((event) => event?.name === "AccountCreated" && event.args.user.toLowerCase() === expectedUser.toLowerCase());
  if (!created) throw Object.assign(new Error("Factory AccountCreated event does not match the linked wallet."), { status: 400 });
  const accountAddress = getAddress(created.args.account);
  const factory = getFactory(provider);
  const [mapped, isAccount] = await Promise.all([factory.accountOf(expectedUser), factory.isAccount(accountAddress)]);
  if (mapped.toLowerCase() !== accountAddress.toLowerCase() || !isAccount) {
    throw Object.assign(new Error("Factory account mapping verification failed."), { status: 400 });
  }
  return { accountAddress, blockNumber: receipt.blockNumber };
}

async function signPHAuthorization({ accountAddress, ownerAddress, phRequestId, recipientA, recipientB, deadline }) {
  const provider = getProvider();
  await assertNetwork(provider);
  const cfg = config();
  const privateKey = String(process.env.PEERGOLD_ADMIN_PRIVATE_KEY || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw Object.assign(new Error(`PEERGOLD_ADMIN_PRIVATE_KEY is not configured for the ${cfg.networkName} backend signer.`), { status: 503 });
  }
  const signer = new Wallet(privateKey, provider);
  const factory = getFactory(provider);
  const currentAdmin = await factory.admin();
  if (signer.address.toLowerCase() !== currentAdmin.toLowerCase()) {
    throw Object.assign(new Error("Backend PH signer does not match the current Factory admin. Check PEERGOLD_ADMIN_PRIVATE_KEY."), { status: 503 });
  }
  const account = new Contract(getAddress(accountAddress), ACCOUNT_ABI, provider);
  const [chainOwner, chainToken, mappedAccount] = await Promise.all([
    account.owner(), account.token(), factory.accountOf(getAddress(ownerAddress)),
  ]);
  if (chainOwner.toLowerCase() !== getAddress(ownerAddress).toLowerCase() ||
      chainToken.toLowerCase() !== cfg.tokenAddress.toLowerCase() ||
      mappedAccount.toLowerCase() !== getAddress(accountAddress).toLowerCase()) {
    throw Object.assign(new Error("Individual PEERORBIT account does not match the verified member wallet and configured token."), { status: 409 });
  }
  const phRequestBytes32 = keccak256(toUtf8Bytes(String(phRequestId)));
  const domain = { name: "PEERGOLD User Account", version: "1", chainId: cfg.chainId, verifyingContract: getAddress(accountAddress) };
  const types = {
    PHAuthorization: [
      { name: "phRequestId", type: "bytes32" },
      { name: "owner", type: "address" },
      { name: "recipientA", type: "address" },
      { name: "recipientB", type: "address" },
      { name: "amountPerRecipient", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };
  const value = {
    phRequestId: phRequestBytes32,
    owner: getAddress(ownerAddress),
    recipientA: getAddress(recipientA),
    recipientB: getAddress(recipientB),
    amountPerRecipient: cfg.phSplitUnits,
    deadline: BigInt(deadline),
  };
  const signature = await signer.signTypedData(domain, types, value);
  return { phRequestBytes32, signature, signerAddress: signer.address };
}

async function signPHBatchAuthorizations({ accountAddress, ownerAddress, instructions }) {
  if (!Array.isArray(instructions) || instructions.length < 1 || instructions.length > 10) {
    throw Object.assign(new Error("A batch must contain between 1 and 10 fully matched PH requests."), { status: 400 });
  }
  const provider = getProvider();
  const cfg = config();
  const privateKey = String(process.env.PEERGOLD_ADMIN_PRIVATE_KEY || "").trim();
  if (!/^0x[0-9a-fA-F]{64}$/.test(privateKey)) {
    throw Object.assign(new Error(`PEERGOLD_ADMIN_PRIVATE_KEY is not configured for the ${cfg.networkName} backend signer.`), { status: 503 });
  }
  const normalizedAccount = getAddress(accountAddress);
  const normalizedOwner = getAddress(ownerAddress);
  const signer = new Wallet(privateKey, provider);
  const factory = getFactory(provider);
  const account = new Contract(normalizedAccount, ACCOUNT_ABI, provider);

  // Run all on-chain integrity checks ONCE in parallel instead of repeating 5x per PH.
  const [, currentAdmin, chainOwner, chainToken, mappedAccount] = await Promise.all([
    assertNetwork(provider),
    factory.admin(),
    account.owner(),
    account.token(),
    factory.accountOf(normalizedOwner),
  ]);
  if (signer.address.toLowerCase() !== currentAdmin.toLowerCase()) {
    throw Object.assign(new Error("Backend PH signer does not match the current Factory admin. Check PEERGOLD_ADMIN_PRIVATE_KEY."), { status: 503 });
  }
  if (chainOwner.toLowerCase() !== normalizedOwner.toLowerCase() ||
      chainToken.toLowerCase() !== cfg.tokenAddress.toLowerCase() ||
      mappedAccount.toLowerCase() !== normalizedAccount.toLowerCase()) {
    throw Object.assign(new Error("Individual PEERORBIT account does not match the verified member wallet and configured token."), { status: 409 });
  }

  const domain = { name: "PEERGOLD User Account", version: "1", chainId: cfg.chainId, verifyingContract: normalizedAccount };
  const types = {
    PHAuthorization: [
      { name: "phRequestId", type: "bytes32" },
      { name: "owner", type: "address" },
      { name: "recipientA", type: "address" },
      { name: "recipientB", type: "address" },
      { name: "amountPerRecipient", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  };

  // Sign all instructions purely in memory (0 extra RPC calls inside loop).
  const signed = [];
  for (const instruction of instructions) {
    const phRequestBytes32 = keccak256(toUtf8Bytes(String(instruction.phRequestId)));
    const recipientA = getAddress(instruction.recipientA);
    const recipientB = getAddress(instruction.recipientB);
    const signature = await signer.signTypedData(domain, types, {
      phRequestId: phRequestBytes32,
      owner: normalizedOwner,
      recipientA,
      recipientB,
      amountPerRecipient: cfg.phSplitUnits,
      deadline: BigInt(instruction.deadline),
    });
    signed.push({
      phRequestId: instruction.phRequestId,
      phRequestBytes32,
      recipientA,
      recipientB,
      deadline: Number(instruction.deadline),
      signature,
      tokenAddress: cfg.tokenAddress,
      factoryAddress: cfg.factoryAddress,
      chainId: cfg.chainId,
    });
  }
  return signed;
}

async function getSystemFeeTransferReceiptStatus(txHash) {
  const provider = getProvider();
  await assertNetwork(provider);
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt) return { found: false, status: null };
  return { found: true, status: Number(receipt.status), transactionHash: receipt.hash };
}

async function verifySystemFeeTransfer({ txHash, senderAddress, recipientAddress, amount, tokenAddress, chainId }) {
  const cfg = config();
  const expectedChainId = Number(chainId || cfg.chainId);
  const provider = getProvider();
  await assertNetwork(provider);
  if (expectedChainId !== cfg.chainId) throw Object.assign(new Error("Payment order belongs to a different blockchain network."), { status: 409 });
  const configuredToken = getAddress(tokenAddress || cfg.tokenAddress);
  const { parseUnits } = require("ethers");
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt) throw Object.assign(new Error(`The transaction is not mined on ${cfg.networkName} yet. Keep this order and retry verification; do not pay again.`), { status: 409, code: 'TX_NOT_MINED' });
  if (Number(receipt.status) !== 1) throw Object.assign(new Error(`The ${cfg.networkName} transaction reverted. The payment was not completed.`), { status: 409, code: 'TX_REVERTED' });
  if (receipt.to?.toLowerCase() !== configuredToken.toLowerCase()) throw Object.assign(new Error("Transaction destination is not the token contract saved on this PIN order."), { status: 400 });
  if (receipt.from.toLowerCase() !== getAddress(senderAddress).toLowerCase()) throw Object.assign(new Error("Payment sender does not match your verified wallet."), { status: 403 });
  const expectedRecipient = getAddress(recipientAddress).toLowerCase();
  const token = getToken(provider, configuredToken);
  const decimals = Number(await token.decimals());
  if (decimals !== cfg.tokenDecimals) throw Object.assign(new Error(`The saved USDT contract does not use the required ${cfg.tokenDecimals} decimals. This order must be reviewed; do not pay again.`), { status: 409 });
  const expectedAmount = parseUnits(String(amount), decimals);
  const matching = receipt.logs.map((log) => {
    if (log.address.toLowerCase() !== configuredToken.toLowerCase()) return null;
    try { return tokenInterface.parseLog(log); } catch { return null; }
  }).filter((event) => event?.name === "Transfer" &&
    event.args.from.toLowerCase() === getAddress(senderAddress).toLowerCase() &&
    event.args.to.toLowerCase() === expectedRecipient && event.args.value === expectedAmount);
  if (matching.length !== 1) throw Object.assign(new Error(`Transaction must contain exactly one ${amount} token transfer to the configured PEERORBIT receiving wallet.`), { status: 400 });
  return { transactionHash: receipt.hash, blockNumber: receipt.blockNumber, senderAddress: getAddress(senderAddress), recipientAddress: getAddress(recipientAddress) };
}

async function verifyPHTransaction({ txHash, accountAddress, ownerAddress, phRequestBytes32, recipientA, recipientB, tokenAddress }) {
  const provider = getProvider();
  const normalizedAccount = getAddress(accountAddress);
  const normalizedOwner = getAddress(ownerAddress);
  const account = new Contract(normalizedAccount, ACCOUNT_ABI, provider);
  // Wave 1: run network check, account checks & receipt lookup in parallel.
  const [, accountOwnerAddress, accountTokenAddress, receipt] = await Promise.all([
    assertNetwork(provider),
    account.owner(),
    account.token(),
    provider.getTransactionReceipt(txHash),
  ]);
  if (getAddress(accountOwnerAddress).toLowerCase() !== normalizedOwner.toLowerCase()) {
    throw Object.assign(new Error("The PH smart account owner does not match the verified member wallet."), { status: 403 });
  }
  const expectedTokenAddress = getAddress(tokenAddress || accountTokenAddress);
  if (getAddress(accountTokenAddress).toLowerCase() !== expectedTokenAddress.toLowerCase()) {
    throw Object.assign(new Error("The PH smart account token does not match the token used for this payment."), { status: 409 });
  }
  if (!receipt || receipt.status !== 1) throw Object.assign(new Error(`PH transaction is not confirmed successfully on ${config().networkName}.`), { status: 400 });
  if (receipt.to?.toLowerCase() !== normalizedAccount.toLowerCase() || receipt.from.toLowerCase() !== normalizedOwner.toLowerCase()) {
    throw Object.assign(new Error("Transaction sender or destination does not match this PEERORBIT PH request."), { status: 400 });
  }
  const transfers = [];
  const paidEvents = [];
  let executedEvent = null;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() === expectedTokenAddress.toLowerCase()) {
      try {
        const parsed = tokenInterface.parseLog(log);
        if (parsed?.name === "Transfer" && parsed.args.from.toLowerCase() === normalizedOwner.toLowerCase()) {
          transfers.push({ to: parsed.args.to, amount: parsed.args.value });
        }
      } catch { /* Ignore unrelated token logs. */ }
    }
    if (log.address.toLowerCase() === normalizedAccount.toLowerCase()) {
      try {
        const parsed = accountInterface.parseLog(log);
        if (parsed?.name === "PHRecipientPaid") paidEvents.push(parsed);
        if (parsed?.name === "PHPaymentExecuted") executedEvent = parsed;
      } catch { /* Ignore unrelated account logs. */ }
    }
  }
  const cfg = config();
  const expectedA = getAddress(recipientA).toLowerCase();
  const expectedB = getAddress(recipientB).toLowerCase();
  const expectedRecipients = [expectedA, expectedB];
  if (transfers.length !== 2 || transfers.some((item, index) =>
    item.to.toLowerCase() !== expectedRecipients[index] || item.amount !== cfg.phSplitUnits)) {
    throw Object.assign(new Error("Transaction does not contain the two expected 10 USDT transfers in order."), { status: 400 });
  }
  if (paidEvents.length !== 2 || paidEvents.some((event, index) =>
    event.args.phRequestId.toLowerCase() !== phRequestBytes32.toLowerCase() ||
    event.args.sender.toLowerCase() !== normalizedOwner.toLowerCase() ||
    event.args.recipient.toLowerCase() !== expectedRecipients[index] ||
    event.args.amount !== cfg.phSplitUnits || Number(event.args.splitIndex) !== index + 1)) {
    throw Object.assign(new Error("PEERORBIT account payment events do not match the approved PH instruction."), { status: 400 });
  }
  if (!executedEvent || executedEvent.args.phRequestId.toLowerCase() !== phRequestBytes32.toLowerCase() ||
      executedEvent.args.sender.toLowerCase() !== normalizedOwner.toLowerCase() ||
      executedEvent.args.recipientA.toLowerCase() !== expectedA || executedEvent.args.recipientB.toLowerCase() !== expectedB ||
      executedEvent.args.totalAmount !== cfg.phTotalUnits) {
    throw Object.assign(new Error("PEERORBIT payment completion event is missing or does not match this PH request."), { status: 400 });
  }
  // Wave 2: verify executedPH flag & block timestamp in parallel.
  const [isExecuted, minedBlock] = await Promise.all([
    account.executedPH(phRequestBytes32),
    provider.getBlock(receipt.blockNumber),
  ]);
  if (!isExecuted) throw Object.assign(new Error("The PH request reference is not marked executed by the account."), { status: 400 });
  if (!minedBlock) throw Object.assign(new Error("The confirmed PH block timestamp is not available yet. Retry verification with the same transaction hash."), { status: 503 });
  return { blockNumber: receipt.blockNumber, blockTimestamp: Number(minedBlock.timestamp), transactionHash: receipt.hash };
}

async function verifyBatchPHTransaction({ txHash, accountAddress, ownerAddress, instructions, tokenAddress }) {
  if (!Array.isArray(instructions) || instructions.length < 1 || instructions.length > 10) {
    throw Object.assign(new Error("Invalid PH batch verification instructions."), { status: 400 });
  }
  const provider = getProvider();
  const normalizedAccount = getAddress(accountAddress);
  const normalizedOwner = getAddress(ownerAddress);
  const account = new Contract(normalizedAccount, ACCOUNT_ABI, provider);
  // Wave 1: run network check, account checks & receipt lookup in parallel.
  const [, accountOwnerAddress, accountTokenAddress, receipt] = await Promise.all([
    assertNetwork(provider),
    account.owner(),
    account.token(),
    provider.getTransactionReceipt(txHash),
  ]);
  if (getAddress(accountOwnerAddress).toLowerCase() !== normalizedOwner.toLowerCase()) {
    throw Object.assign(new Error("The PH batch smart account owner does not match the verified member wallet."), { status: 403 });
  }
  const expectedTokenAddress = getAddress(tokenAddress || accountTokenAddress);
  if (getAddress(accountTokenAddress).toLowerCase() !== expectedTokenAddress.toLowerCase()) {
    throw Object.assign(new Error("The PH smart account token does not match the token used for this batch."), { status: 409 });
  }
  if (!receipt || receipt.status !== 1) throw Object.assign(new Error(`PH batch transaction is not confirmed successfully on ${config().networkName}.`), { status: 400 });
  const normalizedAccountLower = normalizedAccount.toLowerCase();
  const normalizedOwnerLower = normalizedOwner.toLowerCase();
  if (receipt.to?.toLowerCase() !== normalizedAccountLower || receipt.from.toLowerCase() !== normalizedOwnerLower) {
    throw Object.assign(new Error("Batch transaction sender or destination does not match this PEERORBIT account."), { status: 400 });
  }

  const expectedRecipients = [];
  const expectedIds = [];
  for (const item of instructions) {
    expectedIds.push(String(item.phRequestBytes32).toLowerCase());
    expectedRecipients.push(getAddress(item.recipientA).toLowerCase(), getAddress(item.recipientB).toLowerCase());
  }

  const transfers = [];
  const paidEvents = [];
  const executedEvents = [];
  const batchEvents = [];
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() === expectedTokenAddress.toLowerCase()) {
      try {
        const parsed = tokenInterface.parseLog(log);
        if (parsed?.name === "Transfer" && parsed.args.from.toLowerCase() === normalizedOwnerLower) {
          transfers.push({ to: parsed.args.to.toLowerCase(), amount: parsed.args.value });
        }
      } catch { /* Ignore unrelated token logs. */ }
    }
    if (log.address.toLowerCase() === normalizedAccountLower) {
      try {
        const parsed = accountInterface.parseLog(log);
        if (parsed?.name === "PHRecipientPaid") paidEvents.push(parsed);
        if (parsed?.name === "PHPaymentExecuted") executedEvents.push(parsed);
        if (parsed?.name === "PHBatchExecuted") batchEvents.push(parsed);
      } catch { /* Ignore unrelated account logs. */ }
    }
  }

  const cfg = config();
  const expectedTransferCount = instructions.length * 2;
  if (transfers.length !== expectedTransferCount || transfers.some((item, index) =>
    item.to !== expectedRecipients[index] || item.amount !== cfg.phSplitUnits)) {
    throw Object.assign(new Error(`Batch receipt must contain exactly ${expectedTransferCount} ordered transfers of 10 USDT to the authorized recipients.`), { status: 400 });
  }

  if (paidEvents.length !== expectedTransferCount || paidEvents.some((event, index) => {
    const phIndex = Math.floor(index / 2);
    const splitIndex = (index % 2) + 1;
    return event.args.phRequestId.toLowerCase() !== expectedIds[phIndex] ||
      event.args.sender.toLowerCase() !== normalizedOwnerLower ||
      event.args.recipient.toLowerCase() !== expectedRecipients[index] ||
      event.args.amount !== cfg.phSplitUnits || Number(event.args.splitIndex) !== splitIndex;
  })) {
    throw Object.assign(new Error("Batch recipient payment events do not match the approved PH instructions."), { status: 400 });
  }

  if (executedEvents.length !== instructions.length || executedEvents.some((event, index) =>
    event.args.phRequestId.toLowerCase() !== expectedIds[index] ||
    event.args.sender.toLowerCase() !== normalizedOwnerLower ||
    event.args.recipientA.toLowerCase() !== expectedRecipients[index * 2] ||
    event.args.recipientB.toLowerCase() !== expectedRecipients[index * 2 + 1] ||
    event.args.totalAmount !== cfg.phTotalUnits)) {
    throw Object.assign(new Error("One or more PH completion events do not match the authorized batch."), { status: 400 });
  }

  if (batchEvents.length !== 1) throw Object.assign(new Error("The PEERORBIT PHBatchExecuted event is missing or duplicated."), { status: 400 });
  const batchEvent = batchEvents[0];
  const emittedIds = Array.from(batchEvent.args.phRequestIds, (id) => id.toLowerCase());
  if (emittedIds.length !== expectedIds.length || emittedIds.some((id, index) => id !== expectedIds[index]) ||
      batchEvent.args.sender.toLowerCase() !== normalizedOwnerLower ||
      Number(batchEvent.args.phCount) !== instructions.length ||
      batchEvent.args.totalAmount !== BigInt(instructions.length) * cfg.phTotalUnits) {
    throw Object.assign(new Error("The PH batch summary event does not match the requested PH count and total."), { status: 400 });
  }

  // Wave 2: verify all executedPH flags & block timestamp in parallel.
  const [executed, minedBlock] = await Promise.all([
    Promise.all(instructions.map((item) => account.executedPH(item.phRequestBytes32))),
    provider.getBlock(receipt.blockNumber),
  ]);
  if (executed.some((value) => !value)) throw Object.assign(new Error("One or more PH request references are not marked executed by the account."), { status: 400 });
  if (!minedBlock) throw Object.assign(new Error("The confirmed PH batch block timestamp is not available yet. Retry verification with the same transaction hash."), { status: 503 });
  return { blockNumber: receipt.blockNumber, blockTimestamp: Number(minedBlock.timestamp), transactionHash: receipt.hash, phCount: instructions.length, recipientCount: expectedTransferCount, totalAmount: instructions.length * 20 };
}

module.exports = {
  config,
  getProvider,
  assertNetwork,
  getFactory,
  getToken,
  getPendingTransactionCount,
  getAccountForWallet,
  validateAccountConfiguration,
  getWalletIntelligence,
  verifyAccountCreation,
  signPHAuthorization,
  signPHBatchAuthorizations,
  verifyPHTransaction,
  verifyBatchPHTransaction,
  verifySystemFeeTransfer,
  getSystemFeeTransferReceiptStatus,
  FACTORY_ABI,
  TOKEN_ABI,
  ACCOUNT_ABI,
};
