const {
  Contract,
  Interface,
  JsonRpcProvider,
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
  "event PHRecipientPaid(bytes32 indexed phRequestId,address indexed sender,address indexed recipient,uint256 amount,uint8 splitIndex)",
  "event PHPaymentExecuted(bytes32 indexed phRequestId,address indexed sender,address recipientA,address recipientB,uint256 totalAmount)",
];
const factoryInterface = new Interface(FACTORY_ABI);
const tokenInterface = new Interface(TOKEN_ABI);
const accountInterface = new Interface(ACCOUNT_ABI);

function config() {
  const chainId = Number(process.env.PEERGOLD_CHAIN_ID || 97);
  if (chainId !== 97) throw new Error("PEERGOLD test integration is restricted to BNB Testnet (chain ID 97).");
  const rpcUrl = String(process.env.PEERGOLD_RPC_URL || "https://bsc-testnet-dataseed.bnbchain.org").trim();
  const factoryAddress = String(process.env.PEERGOLD_FACTORY_ADDRESS || "").trim();
  const tokenAddress = String(process.env.PEERGOLD_TOKEN_ADDRESS || "").trim();
  if (!factoryAddress || !tokenAddress) throw new Error("Set PEERGOLD_FACTORY_ADDRESS and PEERGOLD_TOKEN_ADDRESS in backend/.env.");
  return { chainId, rpcUrl, factoryAddress: getAddress(factoryAddress), tokenAddress: getAddress(tokenAddress) };
}

let providerCache;
function getProvider() {
  const cfg = config();
  if (!providerCache || providerCache._peergoldRpcUrl !== cfg.rpcUrl) {
    providerCache = new JsonRpcProvider(cfg.rpcUrl, cfg.chainId, { staticNetwork: true });
    providerCache._peergoldRpcUrl = cfg.rpcUrl;
  }
  return providerCache;
}

async function assertNetwork(provider = getProvider()) {
  const network = await provider.getNetwork();
  if (Number(network.chainId) !== 97) throw new Error(`Connected RPC is chain ${network.chainId}; expected BNB Testnet 97.`);
  return network;
}

function getFactory(provider = getProvider()) {
  return new Contract(config().factoryAddress, FACTORY_ABI, provider);
}
function getToken(provider = getProvider()) {
  return new Contract(config().tokenAddress, TOKEN_ABI, provider);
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
    chainId: 97,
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
    throw Object.assign(new Error("PEERGOLD_ADMIN_PRIVATE_KEY is not configured for the testnet backend signer."), { status: 503 });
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
    throw Object.assign(new Error("Individual PEERGOLD account does not match the verified member wallet and configured token."), { status: 409 });
  }
  const phRequestBytes32 = keccak256(toUtf8Bytes(String(phRequestId)));
  const domain = { name: "PEERGOLD User Account", version: "1", chainId: 97, verifyingContract: getAddress(accountAddress) };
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
    amountPerRecipient: 10_000_000n,
    deadline: BigInt(deadline),
  };
  const signature = await signer.signTypedData(domain, types, value);
  return { phRequestBytes32, signature, signerAddress: signer.address };
}

async function verifySystemFeeTransfer({ txHash, senderAddress, recipientAddress, amount }) {
  const provider = getProvider();
  await assertNetwork(provider);
  const cfg = config();
  const { parseUnits } = require("ethers");
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1 || receipt.to?.toLowerCase() !== cfg.tokenAddress.toLowerCase()) throw Object.assign(new Error("Restoration payment is not a successful direct USDT token transfer on BNB Testnet."), { status: 400 });
  if (receipt.from.toLowerCase() !== getAddress(senderAddress).toLowerCase()) throw Object.assign(new Error("Restoration payment sender does not match your verified wallet."), { status: 403 });
  const expectedRecipient = getAddress(recipientAddress).toLowerCase();
  const token = getToken(provider);
  const decimals = Number(await token.decimals());
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw Object.assign(new Error("Configured testnet token returned invalid decimals."), { status: 503 });
  const expectedAmount = parseUnits(String(amount), decimals);
  const matching = receipt.logs.map((log) => {
    if (log.address.toLowerCase() !== cfg.tokenAddress.toLowerCase()) return null;
    try { return tokenInterface.parseLog(log); } catch { return null; }
  }).filter((event) => event?.name === "Transfer" &&
    event.args.from.toLowerCase() === getAddress(senderAddress).toLowerCase() &&
    event.args.to.toLowerCase() === expectedRecipient && event.args.value === expectedAmount);
  if (matching.length !== 1) throw Object.assign(new Error(`Transaction must contain exactly one ${amount} token transfer to the configured PEERGOLD receiving wallet.`), { status: 400 });
  return { transactionHash: receipt.hash, blockNumber: receipt.blockNumber, senderAddress: getAddress(senderAddress), recipientAddress: getAddress(recipientAddress) };
}

async function verifyPHTransaction({ txHash, accountAddress, ownerAddress, phRequestBytes32, recipientA, recipientB }) {
  const provider = getProvider();
  await assertNetwork(provider);
  const cfg = config();
  const receipt = await provider.getTransactionReceipt(txHash);
  if (!receipt || receipt.status !== 1) throw Object.assign(new Error("PH transaction is not confirmed successfully on BNB Testnet."), { status: 400 });
  if (receipt.to?.toLowerCase() !== getAddress(accountAddress).toLowerCase() || receipt.from.toLowerCase() !== getAddress(ownerAddress).toLowerCase()) {
    throw Object.assign(new Error("Transaction sender or destination does not match this PEERGOLD PH request."), { status: 400 });
  }
  const transfers = [];
  const paidEvents = [];
  let executedEvent = null;
  for (const log of receipt.logs) {
    if (log.address.toLowerCase() === cfg.tokenAddress.toLowerCase()) {
      try {
        const parsed = tokenInterface.parseLog(log);
        if (parsed?.name === "Transfer" && parsed.args.from.toLowerCase() === getAddress(ownerAddress).toLowerCase()) {
          transfers.push({ to: parsed.args.to, amount: parsed.args.value });
        }
      } catch { /* Ignore unrelated token logs. */ }
    }
    if (log.address.toLowerCase() === getAddress(accountAddress).toLowerCase()) {
      try {
        const parsed = accountInterface.parseLog(log);
        if (parsed?.name === "PHRecipientPaid") paidEvents.push(parsed);
        if (parsed?.name === "PHPaymentExecuted") executedEvent = parsed;
      } catch { /* Ignore unrelated account logs. */ }
    }
  }
  const expectedA = getAddress(recipientA).toLowerCase();
  const expectedB = getAddress(recipientB).toLowerCase();
  const expectedRecipients = [expectedA, expectedB];
  if (transfers.length !== 2 || transfers.some((item, index) =>
    item.to.toLowerCase() !== expectedRecipients[index] || item.amount !== 10_000_000n)) {
    throw Object.assign(new Error("Transaction does not contain the two expected 10 mUSDT transfers in order."), { status: 400 });
  }
  if (paidEvents.length !== 2 || paidEvents.some((event, index) =>
    event.args.phRequestId.toLowerCase() !== phRequestBytes32.toLowerCase() ||
    event.args.sender.toLowerCase() !== getAddress(ownerAddress).toLowerCase() ||
    event.args.recipient.toLowerCase() !== expectedRecipients[index] ||
    event.args.amount !== 10_000_000n || Number(event.args.splitIndex) !== index + 1)) {
    throw Object.assign(new Error("PEERGOLD account payment events do not match the approved PH instruction."), { status: 400 });
  }
  if (!executedEvent || executedEvent.args.phRequestId.toLowerCase() !== phRequestBytes32.toLowerCase() ||
      executedEvent.args.sender.toLowerCase() !== getAddress(ownerAddress).toLowerCase() ||
      executedEvent.args.recipientA.toLowerCase() !== expectedA || executedEvent.args.recipientB.toLowerCase() !== expectedB ||
      executedEvent.args.totalAmount !== 20_000_000n) {
    throw Object.assign(new Error("PEERGOLD payment completion event is missing or does not match this PH request."), { status: 400 });
  }
  const account = new Contract(getAddress(accountAddress), ACCOUNT_ABI, provider);
  if (!(await account.executedPH(phRequestBytes32))) throw Object.assign(new Error("The PH request reference is not marked executed by the account."), { status: 400 });
  return { blockNumber: receipt.blockNumber, transactionHash: receipt.hash };
}

module.exports = {
  config,
  getProvider,
  assertNetwork,
  getFactory,
  getToken,
  getAccountForWallet,
  getWalletIntelligence,
  verifyAccountCreation,
  signPHAuthorization,
  verifyPHTransaction,
  verifySystemFeeTransfer,
  FACTORY_ABI,
  TOKEN_ABI,
  ACCOUNT_ABI,
};
