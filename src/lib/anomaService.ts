import {
  initSdk,
  TransferBuilder,
  ParametersDraftResolver,
  PayloadBuilder,
  NullifierKey,
  decodePayAddress,
  isValidPayAddress,
  extractUserPublicKeys,
  deserializeResourcesPayload,
  pickNonEphemeralResources,
  attachNullifiers,
  getConsumedResources,
  getCreatedResources,
  InsufficientResourcesError,
  type AppResource,
  type EncodedResource,
  type Parameters,
  type SupportedChainConfig,
  type TokenRegistry,
  type UserKeyring,
} from '@anomaorg/anoma-app-sdk';
import {
  bigIntReplacer,
  fromHex,
  normalizeHex,
  toHex,
} from '@anomaorg/anoma-app-sdk/primitives';
import { type Address, type Hex, formatUnits } from 'viem';
import {
  ANOMA_ENDPOINTS,
  BSC_USDC,
  DEFAULT_BSC_CHAIN_CONFIG,
  PERMIT2_ADDRESS,
  PERMIT2_DEADLINE_MS,
} from '../config';

let wasmReadyPromise: Promise<void> | null = null;
const builderCache = new Map<string, Promise<TransferBuilder>>();

export function ensureAnomaWasm(): Promise<void> {
  if (!wasmReadyPromise) {
    wasmReadyPromise = Promise.resolve(initSdk()).then(() => undefined);
  }
  return wasmReadyPromise;
}

export async function getTransferBuilder(verifyingKey: string): Promise<TransferBuilder> {
  await ensureAnomaWasm();
  let cached = builderCache.get(verifyingKey);
  if (!cached) {
    cached = TransferBuilder.init(verifyingKey);
    builderCache.set(verifyingKey, cached);
  }
  return cached;
}

function camelToSnake(key: string): string {
  return key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`).replace(/^_/, '');
}

export function formatWireParameters(params: Parameters) {
  const fmtResource = (res: EncodedResource) =>
    Object.fromEntries(
      Object.entries(res as unknown as Record<string, unknown>).map(([k, v]) => [camelToSnake(k), v])
    );

  return {
    resources: params.resources.map((entry) =>
      'consumed' in entry
        ? {
            consumed: {
              ...entry.consumed,
              resource: fmtResource(entry.consumed.resource),
            },
          }
        : {
            created: {
              ...entry.created,
              resource: fmtResource(entry.created.resource),
            },
          }
    ),
  };
}

export async function fetchLiveBscConfig(): Promise<{
  chain: SupportedChainConfig;
  usdc: TokenRegistry;
  liveConnected: boolean;
}> {
  try {
    const res = await fetch(`${ANOMA_ENDPOINTS.backendUrl}/configuration/all`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    const raw = (json.configurations || []).find(
      (c: { chain?: string; chainId?: number }) => c.chain === 'bsc' || c.chainId === 56
    );
    if (!raw) throw new Error('BSC configuration missing');

    const tokens: TokenRegistry[] = (raw.tokens || []).map(
      (t: {
        symbol: string;
        name: string;
        decimals: number;
        address: Address;
        feeEnabled: boolean;
      }) => ({
        symbol: t.symbol,
        name: t.name,
        decimals: t.decimals,
        address: t.address,
        network: 'bsc',
        feeEnabled: Boolean(t.feeEnabled),
      })
    );

    const usdc =
      tokens.find((t) => t.symbol.toUpperCase() === 'USDC') ?? BSC_USDC;

    const chain: SupportedChainConfig = {
      chainId: 56,
      enabled: Boolean(raw.enabled),
      testnet: Boolean(raw.testnet),
      network: 'bsc',
      networkName: 'BNB Smart Chain',
      explorerUrl: 'https://bscscan.com',
      explorerName: 'BscScan',
      protocolAdapterAddress: raw.protocolAdapterAddress,
      forwarderAddress: raw.forwarderAddress,
      genericCallForwarderAddress: raw.genericCallForwarderAddress,
      transferLogicVerifyingKey: raw.transferLogicVerifyingKey,
      genericCallLogicVerifyingKey: raw.genericCallLogicVerifyingKey,
      percentageFee: Number(raw.percentageFee ?? 0),
      baseFee: 0,
      resourceFee: 0,
      tokens,
      feePublicKeys: {
        authorityPublicKey: fromHex(`0x${normalizeHex(raw.feeAuthorityPk)}`),
        discoveryPublicKey: fromHex(`0x${normalizeHex(raw.feeDiscoveryPk)}`),
        encryptionPublicKey: fromHex(`0x${normalizeHex(raw.feeEncryptionPk)}`),
        nullifierKeyCommitment: fromHex(`0x${normalizeHex(raw.feeNullifierKeyCommitment)}`),
      },
    };

    return { chain, usdc, liveConnected: true };
  } catch {
    return {
      chain: DEFAULT_BSC_CHAIN_CONFIG,
      usdc: BSC_USDC,
      liveConnected: false,
    };
  }
}

export async function fetchIndexerHealth(): Promise<{ ok: boolean; bscBlock?: number }> {
  try {
    const res = await fetch(`${ANOMA_ENDPOINTS.indexerUrl}/health`);
    if (!res.ok) return { ok: false };
    const data = await res.json();
    const bsc = (data.indexing_progress || data.indexed_chains || []).find(
      (c: { chain_id: number }) => c.chain_id === 56
    );
    return {
      ok: data.status === 'ok',
      bscBlock: bsc?.latest_processed_block ?? bsc?.last_block,
    };
  } catch {
    return { ok: false };
  }
}

export async function registerDiscoveryKeys(keyring: UserKeyring): Promise<boolean> {
  try {
    const res = await fetch(`${ANOMA_ENDPOINTS.indexerUrl}/add_key`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        public_key: normalizeHex(toHex(keyring.discoveryKeyPair.publicKey)),
        secret_key: normalizeHex(toHex(keyring.discoveryKeyPair.privateKey)),
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchShieldedResources(
  keyring: UserKeyring,
  chain: SupportedChainConfig
): Promise<AppResource[]> {
  await ensureAnomaWasm();
  const discoveryPriv = normalizeHex(toHex(keyring.discoveryKeyPair.privateKey));
  const tagsRes = await fetch(`${ANOMA_ENDPOINTS.indexerUrl}/tags`, {
    headers: { 'x-discovery-key': discoveryPriv },
  });
  if (!tagsRes.ok) return [];
  const tagsJson = await tagsRes.json();

  const encrypted = (tagsJson.resources || []).flatMap(
    (group: {
      chain: number;
      resources: Array<{
        resource_payload: { blob: string };
        transaction_hash: string;
        transaction_timestamp: number;
      }>;
    }) =>
      (group.resources || []).map((item) => ({
        payload: `0x${normalizeHex(item.resource_payload.blob)}` as Hex,
        transactionHash: item.transaction_hash,
        transactionTimestamp: item.transaction_timestamp,
        chainId: group.chain,
      }))
  );

  if (!encrypted.length) return [];

  const decrypted = await deserializeResourcesPayload(
    keyring.encryptionKeyPair.privateKey,
    encrypted
  );
  const persistent = pickNonEphemeralResources(decrypted);
  const nk = new NullifierKey(keyring.nullifierKeyPair.nk);
  const withNullifiers = attachNullifiers(persistent, nk);

  const bscOnly = withNullifiers.filter((r) => r.chainId === chain.chainId);
  if (!bscOnly.length) return [];

  const allTags = bscOnly.map((r) => normalizeHex(r.nullifierHex));
  let spentSet = new Set<string>();
  try {
    const nullRes = await fetch(`${ANOMA_ENDPOINTS.indexerUrl}/nullifying-transactions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nullifiers: allTags }),
    });
    if (nullRes.ok) {
      const nullJson = await nullRes.json();
      for (const tx of nullJson || []) {
        for (const n of tx.nullifiers || []) {
          spentSet.add(normalizeHex(n.tag));
        }
      }
    }
  } catch {
    // Keep unspent set empty if check fails
  }

  return bscOnly
    .filter((r) => !spentSet.has(normalizeHex(r.nullifierHex)))
    .map((r) => ({
      ...r.encoded,
      chainId: r.chainId,
      network: chain.network,
      erc20TokenAddress: r.erc20TokenAddress,
      forwarder: r.forwarder,
    }));
}

export function buildPermit2TypedData(params: {
  token: Address;
  amount: bigint;
  spender: Address;
  nonce: bigint;
  deadline: number;
  chainId: number;
  actionTreeRootHex: string;
}) {
  const rootBytes32 = `0x${normalizeHex(params.actionTreeRootHex).padStart(64, '0')}` as Hex;
  return {
    domain: {
      name: 'Permit2',
      chainId: params.chainId,
      verifyingContract: PERMIT2_ADDRESS,
    },
    types: {
      PermitWitnessTransferFrom: [
        { name: 'permitted', type: 'TokenPermissions' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
        { name: 'witness', type: 'Witness' },
      ],
      TokenPermissions: [
        { name: 'token', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
      Witness: [{ name: 'actionTreeRoot', type: 'bytes32' }],
    } as const,
    primaryType: 'PermitWitnessTransferFrom' as const,
    message: {
      permitted: {
        token: params.token,
        amount: params.amount,
      },
      spender: params.spender,
      nonce: params.nonce,
      deadline: BigInt(params.deadline),
      witness: {
        actionTreeRoot: rootBytes32,
      },
    },
  };
}

export type StepId = 'connect' | 'shield' | 'send' | 'unshield';

export interface ProofEvidence {
  step: StepId;
  mode: 'live' | 'arm-local';
  timestamp: string;
  txIdOrHash?: string;
  explorerLink?: string;
  publicView: {
    headline: string;
    from: string;
    to: string;
    amountVisible: string;
    gasPayer: string;
    onchainData: Array<{ label: string; value: string }>;
  };
  privateView: {
    headline: string;
    sender: string;
    recipient: string;
    decryptedAmount: string;
    shieldedNotes: Array<{ label: string; value: string }>;
  };
}

async function submitToAnomaBackend(
  network: string,
  parameters: Parameters,
  onProgress?: (msg: string) => void
): Promise<{ requestId: string; txHash?: string }> {
  onProgress?.('Submitting signed ARM parameters to AnomaPay Transaction Service…');
  const res = await fetch(`${ANOMA_ENDPOINTS.backendUrl}/transactions/${network}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(formatWireParameters(parameters), bigIntReplacer),
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // raw string id
  }

  if (!res.ok) {
    const detail =
      (json.message as string) ||
      (json.error as string) ||
      text ||
      `HTTP ${res.status}`;
    throw new Error(`AnomaPay backend rejected submission (${res.status}): ${detail}`);
  }

  const requestId =
    (json.transaction_hash as string) ||
    (json.id as string) ||
    (typeof text === 'string' ? text.replace(/"/g, '').trim() : '');

  if (!requestId) {
    return { requestId: 'submitted' };
  }

  onProgress?.('Generating Risc0 ZK proof via AnomaPay Proving Service…');

  // Observe status for up to 75s via polling /transactions/{id}
  const deadline = Date.now() + 75_000;
  while (Date.now() < deadline) {
    try {
      const poll = await fetch(`${ANOMA_ENDPOINTS.backendUrl}/transactions/${requestId}`);
      if (poll.ok) {
        const st = await poll.json();
        const status = String(st.status || '').toLowerCase();
        const hash = (st.hash || st.transaction_hash || st.tx_hash) as string | undefined;
        if (status === 'proven' || status === 'completed' || status === 'submitted') {
          if (hash && hash.startsWith('0x')) return { requestId, txHash: hash };
          if (status === 'completed' || status === 'proven') return { requestId, txHash: hash };
        }
        if (status === 'failed' || status === 'unprocessable') {
          throw new Error(String(st.error || `Proving ended with status: ${st.status}`));
        }
        if (st.status) {
          onProgress?.(`AnomaPay Prover status: ${st.status}…`);
        }
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith('Proving ended')) throw e;
    }
    await new Promise((r) => setTimeout(r, 4000));
  }

  return { requestId };
}

export async function executeShieldMint(params: {
  keyring: UserKeyring;
  chain: SupportedChainConfig;
  token: TokenRegistry;
  amount: bigint;
  walletAddress: Address;
  signTypedData: (typedData: ReturnType<typeof buildPermit2TypedData>) => Promise<Hex>;
  dryRunLocalArm?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<{ parameters: Parameters; createdNote: AppResource; evidence: ProofEvidence }> {
  const { keyring, chain, token, amount, walletAddress, signTypedData, dryRunLocalArm, onProgress } = params;
  onProgress?.('Initializing ARM Rust/WASM TransferBuilder…');
  const builder = await getTransferBuilder(chain.transferLogicVerifyingKey);

  onProgress?.('Creating consumed ephemeral + encrypted persistent ARM resource pair…');
  const mintResources = builder.client.createMintResources({
    userAddress: walletAddress,
    forwarderAddress: chain.forwarderAddress,
    token: token.address,
    quantity: amount,
    keyring,
  });

  const actionTreeRoot = mintResources.actionTree.root().toHex();
  const deadline = Math.floor((Date.now() + PERMIT2_DEADLINE_MS) / 1000);
  const nonce = BigInt(Date.now());

  let signature: Hex;
  if (dryRunLocalArm) {
    // Deterministic 65-byte placeholder witness signature for 0-fund local ARM inspection
    signature = (`0x${'11'.repeat(32)}${'22'.repeat(32)}1b`) as Hex;
  } else {
    onProgress?.('Requesting EIP-712 Permit2 Witness signature in wallet…');
    const typedData = buildPermit2TypedData({
      token: token.address,
      amount,
      spender: chain.forwarderAddress,
      nonce,
      deadline,
      chainId: chain.chainId,
      actionTreeRootHex: actionTreeRoot,
    });
    signature = await signTypedData(typedData);
  }

  const parameters = builder.buildMintParameters(
    mintResources,
    { deadline, nonce: nonce.toString(), signature },
    walletAddress,
    token.address,
    keyring
  );

  const createdList = getCreatedResources(parameters);
  const createdEncoded = createdList[0]?.resource ?? mintResources.createdResource.encode();

  const createdNote: AppResource = {
    ...createdEncoded,
    chainId: chain.chainId,
    network: chain.network,
    erc20TokenAddress: token.address,
    forwarder: chain.forwarderAddress,
  };

  let txIdOrHash: string | undefined;
  let mode: 'live' | 'arm-local' = 'arm-local';

  if (!dryRunLocalArm) {
    const res = await submitToAnomaBackend(chain.network, parameters, onProgress);
    txIdOrHash = res.txHash ?? res.requestId;
    mode = 'live';
  }

  const formattedAmt = `${Number(formatUnits(amount, token.decimals)).toFixed(2)} ${token.symbol}`;

  const evidence: ProofEvidence = {
    step: 'shield',
    mode,
    timestamp: new Date().toLocaleTimeString(),
    txIdOrHash,
    explorerLink:
      txIdOrHash && txIdOrHash.startsWith('0x')
        ? `${chain.explorerUrl}/tx/${txIdOrHash}`
        : `${chain.explorerUrl}/address/${chain.protocolAdapterAddress}`,
    publicView: {
      headline: 'Public deposit enters shared pool; owner commitment is opaque',
      from: walletAddress,
      to: `ERC20Forwarder (${chain.forwarderAddress.slice(0, 8)}…${chain.forwarderAddress.slice(-4)})`,
      amountVisible: `${formattedAmt} → Pool Total`,
      gasPayer: 'AnomaPay Relayer (0 BNB gas from user via Permit2)',
      onchainData: [
        { label: 'Protocol Adapter', value: chain.protocolAdapterAddress },
        { label: 'Action Tree Root', value: `0x${normalizeHex(actionTreeRoot)}` },
        { label: 'Note Commitment (cnk)', value: `0x${normalizeHex(toHex(keyring.nullifierKeyPair.cnk))}` },
        { label: 'Future Spend Link', value: 'NONE (Severed inside ARM pool)' },
      ],
    },
    privateView: {
      headline: 'Encrypted ARM Resource decrypted locally by your keyring',
      sender: `${walletAddress.slice(0, 8)}…${walletAddress.slice(-4)} (Your EVM Wallet)`,
      recipient: 'Your Shielded Anoma Keyring',
      decryptedAmount: formattedAmt,
      shieldedNotes: [
        { label: 'Resource Quantity', value: `${amount.toString()} raw (${formattedAmt})` },
        { label: 'Label Ref (BSC USDC)', value: `0x${normalizeHex(createdEncoded.labelRef)}` },
        { label: 'Value Ref (Owner Key)', value: `0x${normalizeHex(createdEncoded.valueRef)}` },
        { label: 'Resource Nonce', value: `0x${normalizeHex(createdEncoded.nonce)}` },
      ],
    },
  };

  return { parameters, createdNote, evidence };
}

export async function executeShieldedSend(params: {
  keyring: UserKeyring;
  senderPayAddress: string;
  availableResources: AppResource[];
  receiverPayAddress: string;
  chain: SupportedChainConfig;
  token: TokenRegistry;
  amount: bigint;
  dryRunLocalArm?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<{
  parameters: Parameters;
  remainingNotes: AppResource[];
  evidence: ProofEvidence;
}> {
  const {
    keyring,
    senderPayAddress,
    availableResources,
    receiverPayAddress,
    chain,
    token,
    amount,
    dryRunLocalArm,
    onProgress,
  } = params;

  if (!isValidPayAddress(receiverPayAddress)) {
    throw new Error('Invalid Anoma Pay Address (135-byte Base58 + CRC32 check failed).');
  }

  onProgress?.('Decoding 135-byte recipient Pay Address & verifying CRC32…');
  const receiverKeys = decodePayAddress(receiverPayAddress);

  onProgress?.('Selecting unspent shielded resources & computing change-back note…');
  const builder = await getTransferBuilder(chain.transferLogicVerifyingKey);
  const resolver = new ParametersDraftResolver(
    builder,
    extractUserPublicKeys(keyring),
    keyring.nullifierKeyPair.nk,
    chain
  );

  resolver.addReceiver({
    type: 'AnomaAddress',
    userPublicKeys: receiverKeys,
    quantity: amount,
    token,
  });

  let resolved;
  try {
    resolved = resolver.build(availableResources);
  } catch (err) {
    if (err instanceof InsufficientResourcesError) {
      throw new Error('Insufficient shielded USDC balance. Shield USDC in Step 2 first.');
    }
    throw err;
  }

  onProgress?.('Signing ARM action tree with secp256k1 authority key…');
  const payloadBuilder = new PayloadBuilder(resolved).withAuthorization(
    keyring.authorityKeyPair.privateKey
  );
  const parameters = payloadBuilder.build();

  const consumed = getConsumedResources(parameters);
  const created = getCreatedResources(parameters);

  let txIdOrHash: string | undefined;
  let mode: 'live' | 'arm-local' = 'arm-local';

  if (!dryRunLocalArm) {
    const res = await submitToAnomaBackend(chain.network, parameters, onProgress);
    txIdOrHash = res.txHash ?? res.requestId;
    mode = 'live';
  }

  // Compute remaining notes locally when running 0-fund ARM inspector
  const consumedNonces = new Set(consumed.map((c) => normalizeHex(c.resource.nonce)));
  const myEncPubHex = normalizeHex(toHex(keyring.encryptionKeyPair.publicKey));
  const changeNotes: AppResource[] = created
    .filter((c) => {
      const recEnc = c.witnessData?.TokenTransferPersistent?.receiverEncryptionPublicKey;
      return recEnc && normalizeHex(recEnc) === myEncPubHex;
    })
    .map((c) => ({
      ...c.resource,
      chainId: chain.chainId,
      network: chain.network,
      erc20TokenAddress: token.address,
      forwarder: chain.forwarderAddress,
    }));

  const remainingNotes = [
    ...availableResources.filter((r) => !consumedNonces.has(normalizeHex(r.nonce))),
    ...changeNotes,
  ];

  const formattedAmt = `${Number(formatUnits(amount, token.decimals)).toFixed(2)} ${token.symbol}`;
  const changeTotal = changeNotes.reduce((s, r) => s + BigInt(r.quantity), 0n);
  const authSig =
    consumed[0]?.witnessData?.TokenTransferPersistent?.senderAuthorizationSignature ?? '';

  const evidence: ProofEvidence = {
    step: 'send',
    mode,
    timestamp: new Date().toLocaleTimeString(),
    txIdOrHash,
    explorerLink:
      txIdOrHash && txIdOrHash.startsWith('0x')
        ? `${chain.explorerUrl}/tx/${txIdOrHash}`
        : `${chain.explorerUrl}/address/${chain.protocolAdapterAddress}`,
    publicView: {
      headline: 'ZERO sender, receiver, token, or amount visible on BscScan',
      from: 'AnomaPay Relayer (Hidden Sender)',
      to: `ProtocolAdapter.execute() (${chain.protocolAdapterAddress.slice(0, 8)}…${chain.protocolAdapterAddress.slice(-4)})`,
      amountVisible: 'HIDDEN (Encrypted ARM State)',
      gasPayer: 'AnomaPay Relayer (0 BNB required)',
      onchainData: [
        { label: 'Sender Wallet', value: 'HIDDEN' },
        { label: 'Recipient Wallet', value: 'HIDDEN' },
        { label: 'Token & Amount', value: 'HIDDEN (Risc0 ZK Proof Verified)' },
        {
          label: 'Consumed Nullifier Tag',
          value: payloadBuilder.nullifiers[0]
            ? `0x${normalizeHex(payloadBuilder.nullifiers[0].toHex())}`
            : '0x(derived-nullifier)',
        },
      ],
    },
    privateView: {
      headline: 'Visible only to you and your recipient’s Pay Address',
      sender: `${senderPayAddress.slice(0, 12)}…${senderPayAddress.slice(-8)}`,
      recipient: `${receiverPayAddress.slice(0, 12)}…${receiverPayAddress.slice(-8)}`,
      decryptedAmount: formattedAmt,
      shieldedNotes: [
        { label: 'Recipient Note', value: `${formattedAmt} (Encrypted to receiver ECDH key)` },
        {
          label: 'Auto Change-Back Note',
          value: `${Number(formatUnits(changeTotal, token.decimals)).toFixed(2)} ${token.symbol}`,
        },
        {
          label: 'Authority Signature',
          value: authSig ? `0x${normalizeHex(authSig).slice(0, 28)}…` : 'Signed locally',
        },
        {
          label: 'Resources Consumed / Created',
          value: `${consumed.length} consumed → ${created.length} created`,
        },
      ],
    },
  };

  return { parameters, remainingNotes, evidence };
}

export async function executeUnshieldBurn(params: {
  keyring: UserKeyring;
  senderPayAddress: string;
  availableResources: AppResource[];
  withdrawToAddress: Address;
  chain: SupportedChainConfig;
  token: TokenRegistry;
  amount: bigint;
  dryRunLocalArm?: boolean;
  onProgress?: (msg: string) => void;
}): Promise<{
  parameters: Parameters;
  remainingNotes: AppResource[];
  evidence: ProofEvidence;
}> {
  const {
    keyring,
    senderPayAddress,
    availableResources,
    withdrawToAddress,
    chain,
    token,
    amount,
    dryRunLocalArm,
    onProgress,
  } = params;

  onProgress?.('Resolving shielded resources for EVM withdrawal (Burn)…');
  const builder = await getTransferBuilder(chain.transferLogicVerifyingKey);
  const resolver = new ParametersDraftResolver(
    builder,
    extractUserPublicKeys(keyring),
    keyring.nullifierKeyPair.nk,
    chain
  );

  resolver.addReceiver({
    type: 'EvmAddress',
    address: withdrawToAddress,
    quantity: amount,
    token,
  });

  let resolved;
  try {
    resolved = resolver.build(availableResources);
  } catch (err) {
    if (err instanceof InsufficientResourcesError) {
      throw new Error('Insufficient shielded USDC balance to unshield.');
    }
    throw err;
  }

  onProgress?.('Signing ARM burn authorization with authority private key…');
  const payloadBuilder = new PayloadBuilder(resolved).withAuthorization(
    keyring.authorityKeyPair.privateKey
  );
  const parameters = payloadBuilder.build();

  const consumed = getConsumedResources(parameters);
  const created = getCreatedResources(parameters);

  let txIdOrHash: string | undefined;
  let mode: 'live' | 'arm-local' = 'arm-local';

  if (!dryRunLocalArm) {
    const res = await submitToAnomaBackend(chain.network, parameters, onProgress);
    txIdOrHash = res.txHash ?? res.requestId;
    mode = 'live';
  }

  const consumedNonces = new Set(consumed.map((c) => normalizeHex(c.resource.nonce)));
  const myEncPubHex = normalizeHex(toHex(keyring.encryptionKeyPair.publicKey));
  const changeNotes: AppResource[] = created
    .filter((c) => {
      const recEnc = c.witnessData?.TokenTransferPersistent?.receiverEncryptionPublicKey;
      return recEnc && normalizeHex(recEnc) === myEncPubHex;
    })
    .map((c) => ({
      ...c.resource,
      chainId: chain.chainId,
      network: chain.network,
      erc20TokenAddress: token.address,
      forwarder: chain.forwarderAddress,
    }));

  const remainingNotes = [
    ...availableResources.filter((r) => !consumedNonces.has(normalizeHex(r.nonce))),
    ...changeNotes,
  ];

  const formattedAmt = `${Number(formatUnits(amount, token.decimals)).toFixed(2)} ${token.symbol}`;

  const evidence: ProofEvidence = {
    step: 'unshield',
    mode,
    timestamp: new Date().toLocaleTimeString(),
    txIdOrHash,
    explorerLink:
      txIdOrHash && txIdOrHash.startsWith('0x')
        ? `${chain.explorerUrl}/tx/${txIdOrHash}`
        : `${chain.explorerUrl}/address/${chain.forwarderAddress}`,
    publicView: {
      headline: 'Fresh payout from ERC20Forwarder; prior payment history unlinked',
      from: `ERC20Forwarder (${chain.forwarderAddress.slice(0, 8)}…${chain.forwarderAddress.slice(-4)})`,
      to: withdrawToAddress,
      amountVisible: formattedAmt,
      gasPayer: 'AnomaPay Relayer (Gas abstracted)',
      onchainData: [
        { label: 'Payout Contract', value: chain.forwarderAddress },
        { label: 'Destination Wallet', value: withdrawToAddress },
        { label: 'Prior Counterparty Link', value: 'UNLINKABLE (ZK Nullifier Proof)' },
        {
          label: 'Burn Nullifier Tag',
          value: payloadBuilder.nullifiers[0]
            ? `0x${normalizeHex(payloadBuilder.nullifiers[0].toHex())}`
            : '0x(derived-nullifier)',
        },
      ],
    },
    privateView: {
      headline: 'Shielded note burned cleanly; remainder kept in private pool',
      sender: `${senderPayAddress.slice(0, 12)}…${senderPayAddress.slice(-8)}`,
      recipient: `${withdrawToAddress.slice(0, 8)}…${withdrawToAddress.slice(-4)} (Public BSC Wallet)`,
      decryptedAmount: formattedAmt,
      shieldedNotes: [
        { label: 'Unshielded Payout', value: `${formattedAmt} released on BNB Smart Chain` },
        {
          label: 'Remaining Shielded Notes',
          value: `${remainingNotes.length} unspent note(s) in keyring`,
        },
      ],
    },
  };

  return { parameters, remainingNotes, evidence };
}
