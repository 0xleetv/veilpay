import React, { useEffect, useMemo, useState } from 'react';
import {
  useAccount,
  useConnect,
  useDisconnect,
  useReadContract,
  useSignMessage,
  useSignTypedData,
  useSwitchChain,
  useWriteContract,
} from 'wagmi';
import { bsc } from 'wagmi/chains';
import { erc20Abi, formatUnits, isAddress, maxUint256, parseUnits, type Address } from 'viem';
import {
  createUserKeyring,
  getPayAddressFromKeyring,
  isValidPayAddress,
  type AppResource,
  type SupportedChainConfig,
  type TokenRegistry,
} from '@anomaorg/anoma-app-sdk';
import {
  BSC_USDC,
  DEFAULT_BSC_CHAIN_CONFIG,
  KEYRING_SIGN_MESSAGE,
  PERMIT2_ADDRESS,
} from './config';
import { useKeyring } from './hooks/useKeyring';
import {
  ensureAnomaWasm,
  executeShieldMint,
  executeShieldedSend,
  executeUnshieldBurn,
  fetchIndexerHealth,
  fetchLiveBscConfig,
  fetchShieldedResources,
  registerDiscoveryKeys,
  type ProofEvidence,
  type StepId,
} from './lib/anomaService';
import { ProofPanel } from './components/ProofPanel';

const STEPS: Array<{ id: StepId; num: string; label: string }> = [
  { id: 'connect', num: '01', label: 'Connect' },
  { id: 'shield', num: '02', label: 'Shield' },
  { id: 'send', num: '03', label: 'Send' },
  { id: 'unshield', num: '04', label: 'Unshield' },
];

export function App() {
  const { address, chainId, isConnected } = useAccount();
  const { connectors, connectAsync, isPending: isConnecting } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChainAsync } = useSwitchChain();
  const { signMessageAsync } = useSignMessage();
  const { signTypedDataAsync } = useSignTypedData();
  const { writeContractAsync } = useWriteContract();

  const {
    keyring,
    payAddress,
    derivationMethod,
    deriveFromWalletSignature,
    deriveWithPasskey,
    createInstantKeyring,
    clearKeyring,
  } = useKeyring();

  const [activeStep, setActiveStep] = useState<StepId>('connect');
  const [chainConfig, setChainConfig] = useState<SupportedChainConfig>(DEFAULT_BSC_CHAIN_CONFIG);
  const [usdcToken, setUsdcToken] = useState<TokenRegistry>(BSC_USDC);
  const [networkHealth, setNetworkHealth] = useState<{
    backendLive: boolean;
    indexerOk: boolean;
    bscBlock?: number;
  }>({ backendLive: false, indexerOk: false });

  const [resources, setResources] = useState<AppResource[]>([]);
  const [localInspectorNotes, setLocalInspectorNotes] = useState<AppResource[]>([]);
  const [evidenceByStep, setEvidenceByStep] = useState<Partial<Record<StepId, ProofEvidence>>>({});

  const [shieldAmount, setShieldAmount] = useState('0.10');
  const [sendAmount, setSendAmount] = useState('0.05');
  const [recipientPayAddr, setRecipientPayAddr] = useState('');
  const [unshieldAmount, setUnshieldAmount] = useState('0.05');
  const [withdrawWallet, setWithdrawWallet] = useState('');

  const [busy, setBusy] = useState(false);
  const [statusLine, setStatusLine] = useState('');
  const [errorLine, setErrorLine] = useState('');
  const [copied, setCopied] = useState(false);

  // Boot WASM + live BNB Smart Chain AnomaPay config & indexer health
  useEffect(() => {
    let mounted = true;
    ensureAnomaWasm().catch(() => {});
    Promise.all([fetchLiveBscConfig(), fetchIndexerHealth()]).then(([cfg, idx]) => {
      if (!mounted) return;
      setChainConfig(cfg.chain);
      setUsdcToken(cfg.usdc);
      setNetworkHealth({
        backendLive: cfg.liveConnected,
        indexerOk: idx.ok,
        bscBlock: idx.bscBlock,
      });
    });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (address && !withdrawWallet) {
      setWithdrawWallet(address);
    }
  }, [address, withdrawWallet]);

  // Register discovery key with AnomaPay Galileo indexer & poll shielded resources
  useEffect(() => {
    if (!keyring) {
      setResources([]);
      return;
    }
    let cancelled = false;
    const sync = async () => {
      await registerDiscoveryKeys(keyring);
      const notes = await fetchShieldedResources(keyring, chainConfig);
      if (!cancelled) setResources(notes);
    };
    sync().catch(() => {});
    const timer = setInterval(() => {
      fetchShieldedResources(keyring, chainConfig)
        .then((notes) => {
          if (!cancelled) setResources(notes);
        })
        .catch(() => {});
    }, 12_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [keyring, chainConfig]);

  // Public BSC USDC balance & Permit2 allowance
  const { data: rawPublicUsdc, refetch: refetchPublicUsdc } = useReadContract({
    address: usdcToken.address,
    abi: erc20Abi,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: bsc.id,
    query: { enabled: Boolean(address) },
  });

  const { data: permit2Allowance, refetch: refetchAllowance } = useReadContract({
    address: usdcToken.address,
    abi: erc20Abi,
    functionName: 'allowance',
    args: address ? [address, PERMIT2_ADDRESS] : undefined,
    chainId: bsc.id,
    query: { enabled: Boolean(address) },
  });

  const activeNotes = resources.length > 0 ? resources : localInspectorNotes;
  const isInspectorPool = resources.length === 0 && localInspectorNotes.length > 0;

  const shieldedTotalRaw = useMemo(
    () => activeNotes.reduce((sum, r) => sum + BigInt(r.quantity), 0n),
    [activeNotes]
  );

  const publicBalanceFormatted = useMemo(() => {
    if (!rawPublicUsdc) return '0.00 USDC';
    return `${Number(formatUnits(rawPublicUsdc, usdcToken.decimals)).toFixed(2)} USDC`;
  }, [rawPublicUsdc, usdcToken.decimals]);

  const shieldedBalanceFormatted = useMemo(() => {
    const num = Number(formatUnits(shieldedTotalRaw, usdcToken.decimals)).toFixed(2);
    return isInspectorPool ? `${num} USDC (Inspector)` : `${num} USDC`;
  }, [shieldedTotalRaw, usdcToken.decimals, isInspectorPool]);

  const clearFeedback = () => {
    setErrorLine('');
    setStatusLine('');
  };

  const handleConnectWallet = async () => {
    clearFeedback();
    try {
      const injectedConnector = connectors[0];
      if (!injectedConnector) {
        throw new Error('No browser wallet detected. Install MetaMask, Rabby, or Binance Wallet, or unlock a local keyring below to test ARM proofs.');
      }
      await connectAsync({ connector: injectedConnector, chainId: bsc.id });
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Wallet connection cancelled.');
    }
  };

  const ensureBscChain = async () => {
    if (chainId !== bsc.id) {
      await switchChainAsync({ chainId: bsc.id });
    }
  };

  const handleUnlockWithWallet = async () => {
    if (!address) return;
    clearFeedback();
    setBusy(true);
    setStatusLine('Sign message in wallet to derive your 4-key Anoma keyring…');
    try {
      await ensureBscChain();
      await deriveFromWalletSignature(() =>
        signMessageAsync({ message: KEYRING_SIGN_MESSAGE(address) })
      );
      setStatusLine('Private Anoma keyring active. Ready to shield USDC.');
      setActiveStep('shield');
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Keyring signature declined.');
      setStatusLine('');
    } finally {
      setBusy(false);
    }
  };

  const handleUnlockPasskey = async () => {
    clearFeedback();
    setBusy(true);
    setStatusLine('Creating WebAuthn PRF passkey keyring…');
    try {
      await deriveWithPasskey();
      setStatusLine('Passkey keyring active.');
      setActiveStep('shield');
    } catch (err) {
      setErrorLine(
        err instanceof Error
          ? `${err.message} (If your device lacks WebAuthn PRF, use Wallet Signature or Instant Keyring.)`
          : 'Passkey derivation unavailable on this authenticator.'
      );
      setStatusLine('');
    } finally {
      setBusy(false);
    }
  };

  const handleInstantKeyring = async () => {
    clearFeedback();
    setBusy(true);
    try {
      await createInstantKeyring();
      setStatusLine('Session keyring generated via @anomaorg/anoma-app-sdk.');
      setActiveStep('shield');
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Could not initialize ARM WASM.');
    } finally {
      setBusy(false);
    }
  };

  const handleShield = async (dryRunLocalArm: boolean) => {
    if (!keyring) {
      setErrorLine('Unlock your Anoma keyring in Step 1 first.');
      setActiveStep('connect');
      return;
    }
    clearFeedback();
    let parsed: bigint;
    try {
      parsed = parseUnits(shieldAmount.trim(), usdcToken.decimals);
      if (parsed <= 0n) throw new Error();
    } catch {
      setErrorLine('Enter a valid positive USDC amount (e.g. 0.10).');
      return;
    }

    const depositor: Address =
      address ?? ('0x000000000000000000000000000000000000dEaD' as Address);

    if (!dryRunLocalArm) {
      if (!isConnected || !address) {
        setErrorLine('Connect a BNB Smart Chain wallet for live deposit, or run the 0-Fund ARM Proof Inspector below.');
        return;
      }
      if ((rawPublicUsdc ?? 0n) < parsed) {
        setErrorLine(
          `Wallet holds ${publicBalanceFormatted} on BNB Smart Chain (needs ${shieldAmount} USDC). Use "Inspect Real ARM Proof" below to run the exact WASM cryptography with 0 funds.`
        );
        return;
      }
    }

    setBusy(true);
    try {
      if (!dryRunLocalArm && address) {
        await ensureBscChain();
        if ((permit2Allowance ?? 0n) < parsed) {
          setStatusLine('Approving Permit2 once for BNB Smart Chain USDC…');
          await writeContractAsync({
            address: usdcToken.address,
            abi: erc20Abi,
            functionName: 'approve',
            args: [PERMIT2_ADDRESS, maxUint256],
            chainId: bsc.id,
          });
          await refetchAllowance();
        }
      }

      const result = await executeShieldMint({
        keyring,
        chain: chainConfig,
        token: usdcToken,
        amount: parsed,
        walletAddress: depositor,
        dryRunLocalArm,
        onProgress: setStatusLine,
        signTypedData: (td) =>
          signTypedDataAsync({
            domain: td.domain,
            types: td.types,
            primaryType: td.primaryType,
            message: td.message,
          }),
      });

      setEvidenceByStep((prev) => ({ ...prev, shield: result.evidence }));
      if (dryRunLocalArm) {
        setLocalInspectorNotes((prev) => [...prev, result.createdNote]);
        setStatusLine('Real ARM WASM mint resource & ActionTree built locally. Inspect Proof Panel →');
      } else {
        const refreshed = await fetchShieldedResources(keyring, chainConfig);
        setResources(refreshed.length ? refreshed : [result.createdNote]);
        await refetchPublicUsdc();
        setStatusLine('USDC shielded on BNB Smart Chain via AnomaPay.');
      }
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Shield operation failed.');
      setStatusLine('');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateTestRecipient = async () => {
    await ensureAnomaWasm();
    const receiverKr = createUserKeyring();
    setRecipientPayAddr(getPayAddressFromKeyring(receiverKr));
    clearFeedback();
  };

  const handleSend = async (dryRunLocalArm: boolean) => {
    if (!keyring) {
      setErrorLine('Unlock your Anoma keyring in Step 1 first.');
      return;
    }
    clearFeedback();
    const target = recipientPayAddr.trim();
    if (!isValidPayAddress(target)) {
      setErrorLine('Enter a valid 135-byte Anoma Pay Address (or tap "Generate Test Recipient").');
      return;
    }

    let parsed: bigint;
    try {
      parsed = parseUnits(sendAmount.trim(), usdcToken.decimals);
      if (parsed <= 0n) throw new Error();
    } catch {
      setErrorLine('Enter a valid positive USDC amount.');
      return;
    }

    if (!dryRunLocalArm && isInspectorPool) {
      setErrorLine('Current notes were created in 0-Fund Inspector mode; run "Inspect Real ARM Send" or shield live BSC USDC first.');
      return;
    }

    setBusy(true);
    try {
      const result = await executeShieldedSend({
        keyring,
        senderPayAddress: payAddress,
        availableResources: activeNotes,
        receiverPayAddress: target,
        chain: chainConfig,
        token: usdcToken,
        amount: parsed,
        dryRunLocalArm,
        onProgress: setStatusLine,
      });

      setEvidenceByStep((prev) => ({ ...prev, send: result.evidence }));
      if (dryRunLocalArm) {
        setLocalInspectorNotes(result.remainingNotes);
        setStatusLine('Real ARM WASM shielded transfer & nullifier signed locally. Inspect Proof Panel →');
      } else {
        const refreshed = await fetchShieldedResources(keyring, chainConfig);
        setResources(refreshed);
        setStatusLine('Private transfer proven and settled via AnomaPay Relayer.');
      }
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Shielded send failed.');
      setStatusLine('');
    } finally {
      setBusy(false);
    }
  };

  const handleUnshield = async (dryRunLocalArm: boolean) => {
    if (!keyring) {
      setErrorLine('Unlock your Anoma keyring in Step 1 first.');
      return;
    }
    clearFeedback();
    const dest = withdrawWallet.trim();
    if (!isAddress(dest)) {
      setErrorLine('Enter a valid BNB Smart Chain 0x… address.');
      return;
    }

    let parsed: bigint;
    try {
      parsed = parseUnits(unshieldAmount.trim(), usdcToken.decimals);
      if (parsed <= 0n) throw new Error();
    } catch {
      setErrorLine('Enter a valid positive USDC amount.');
      return;
    }

    if (!dryRunLocalArm && isInspectorPool) {
      setErrorLine('Current notes were created in 0-Fund Inspector mode; run "Inspect Real ARM Unshield" or shield live BSC USDC first.');
      return;
    }

    setBusy(true);
    try {
      const result = await executeUnshieldBurn({
        keyring,
        senderPayAddress: payAddress,
        availableResources: activeNotes,
        withdrawToAddress: dest as Address,
        chain: chainConfig,
        token: usdcToken,
        amount: parsed,
        dryRunLocalArm,
        onProgress: setStatusLine,
      });

      setEvidenceByStep((prev) => ({ ...prev, unshield: result.evidence }));
      if (dryRunLocalArm) {
        setLocalInspectorNotes(result.remainingNotes);
        setStatusLine('Real ARM WASM burn payload signed locally. Inspect Proof Panel →');
      } else {
        const refreshed = await fetchShieldedResources(keyring, chainConfig);
        setResources(refreshed);
        await refetchPublicUsdc();
        setStatusLine('USDC unshielded back to destination wallet on BNB Smart Chain.');
      }
    } catch (err) {
      setErrorLine(err instanceof Error ? err.message : 'Unshield withdrawal failed.');
      setStatusLine('');
    } finally {
      setBusy(false);
    }
  };

  const copyPayAddr = () => {
    if (!payAddress) return;
    navigator.clipboard.writeText(payAddress);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="veil-root">
      {/* Ambient quiet motion field */}
      <div className="ambient-field" aria-hidden="true">
        <div className="orb orb-1" />
        <div className="orb orb-2" />
      </div>

      <header className="topbar">
        <div className="brand">
          <span className="brand-glyph" aria-hidden="true">
            <span className="glyph-core" />
          </span>
          <span className="brand-name">VeilPay</span>
          <span className="chain-pill">BNB Chain · AnomaPay</span>
        </div>

        <div className="status-cluster">
          <span className={`net-dot ${networkHealth.backendLive ? 'on' : ''}`} />
          <span className="net-text">
            {networkHealth.indexerOk && networkHealth.bscBlock
              ? `BSC #${networkHealth.bscBlock.toLocaleString()}`
              : 'BSC Mainnet (56)'}
          </span>
        </div>
      </header>

      <main className="main-wrap">
        <section className="hero-line">
          <h1>Private USDC on BNB Smart Chain.</h1>
          <p className="target-user">
            For anyone who doesn&apos;t want their payment history public.
          </p>
        </section>

        {/* 4-Step Segmented Navigation */}
        <nav className="step-rail" aria-label="VeilPay 4-step flow">
          {STEPS.map((st) => {
            const done = Boolean(
              st.id === 'connect' ? keyring : evidenceByStep[st.id]
            );
            return (
              <button
                key={st.id}
                type="button"
                className={`step-tab ${activeStep === st.id ? 'active' : ''} ${done ? 'done' : ''}`}
                onClick={() => {
                  clearFeedback();
                  setActiveStep(st.id);
                }}
              >
                <span className="step-num">{st.num}</span>
                <span className="step-lbl">{st.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="workspace-grid">
          {/* LEFT: ACTIVE STEP CARD */}
          <section className="action-card flow-border">
            <div className="balance-strip">
              <div className="bal-box">
                <span className="bal-k">PUBLIC WALLET</span>
                <strong className="bal-v mono">{publicBalanceFormatted}</strong>
              </div>
              <div className="bal-divider" />
              <div className="bal-box">
                <span className="bal-k blue">SHIELDED POOL</span>
                <strong className="bal-v mono blue">{shieldedBalanceFormatted}</strong>
              </div>
            </div>

            {/* STEP 1: CONNECT */}
            {activeStep === 'connect' && (
              <div className="step-body">
                <div className="step-head">
                  <span className="eyebrow">STEP 01</span>
                  <h2>Connect &amp; unlock private keyring</h2>
                </div>

                {!isConnected ? (
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={isConnecting}
                    onClick={handleConnectWallet}
                  >
                    {isConnecting ? 'Connecting…' : 'Connect BNB Chain Wallet'}
                  </button>
                ) : (
                  <div className="connected-box">
                    <div>
                      <span className="tiny-k">EVM WALLET (BSC)</span>
                      <div className="mono addr-line">
                        {address?.slice(0, 10)}…{address?.slice(-6)}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn-text"
                      onClick={() => disconnect()}
                    >
                      Disconnect
                    </button>
                  </div>
                )}

                {!keyring ? (
                  <div className="keyring-actions">
                    {isConnected && (
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={busy}
                        onClick={handleUnlockWithWallet}
                      >
                        Derive Anoma Keyring from Wallet
                      </button>
                    )}
                    <div className="split-btns">
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={handleUnlockPasskey}
                      >
                        Use WebAuthn Passkey
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={busy}
                        onClick={handleInstantKeyring}
                      >
                        Instant Session Keyring
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="payaddr-box">
                    <div className="payaddr-top">
                      <span className="tiny-k blue">
                        YOUR ANOMA PAY ADDRESS ({derivationMethod?.toUpperCase()})
                      </span>
                      <button type="button" className="btn-copy" onClick={copyPayAddr}>
                        {copied ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <div className="mono payaddr-code">{payAddress}</div>
                    <div className="split-btns">
                      <button
                        type="button"
                        className="btn-primary"
                        onClick={() => setActiveStep('shield')}
                      >
                        Continue to Shield →
                      </button>
                      <button
                        type="button"
                        className="btn-secondary"
                        onClick={clearKeyring}
                      >
                        Lock Keyring
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* STEP 2: SHIELD */}
            {activeStep === 'shield' && (
              <div className="step-body">
                <div className="step-head">
                  <span className="eyebrow">STEP 02</span>
                  <h2>Shield USDC into AnomaPay</h2>
                </div>

                <label className="field">
                  <span className="field-k">AMOUNT (BSC USDC)</span>
                  <div className="input-wrap">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={shieldAmount}
                      onChange={(e) => setShieldAmount(e.target.value)}
                      placeholder="0.10"
                      className="mono"
                    />
                    <span className="unit-tag">USDC</span>
                  </div>
                </label>

                <div className="preset-row">
                  {['0.10', '0.25', '1.00'].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      className={`chip ${shieldAmount === amt ? 'on' : ''}`}
                      onClick={() => setShieldAmount(amt)}
                    >
                      {amt} USDC
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => handleShield(false)}
                >
                  {busy ? 'Processing…' : `Shield ${shieldAmount || '0'} USDC on BNB Chain`}
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => handleShield(true)}
                >
                  Inspect Real ARM Proof (0-Fund Local WASM)
                </button>
              </div>
            )}

            {/* STEP 3: SEND */}
            {activeStep === 'send' && (
              <div className="step-body">
                <div className="step-head">
                  <span className="eyebrow">STEP 03</span>
                  <h2>Send shielded USDC privately</h2>
                </div>

                <label className="field">
                  <div className="field-row">
                    <span className="field-k">RECIPIENT ANOMA PAY ADDRESS</span>
                    <button
                      type="button"
                      className="btn-inline"
                      onClick={handleGenerateTestRecipient}
                    >
                      Generate Test Recipient
                    </button>
                  </div>
                  <input
                    type="text"
                    value={recipientPayAddr}
                    onChange={(e) => setRecipientPayAddr(e.target.value)}
                    placeholder="Base58 135-byte Anoma Pay Address…"
                    className="mono"
                  />
                </label>

                <label className="field">
                  <span className="field-k">AMOUNT</span>
                  <div className="input-wrap">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={sendAmount}
                      onChange={(e) => setSendAmount(e.target.value)}
                      placeholder="0.05"
                      className="mono"
                    />
                    <span className="unit-tag">USDC</span>
                  </div>
                </label>

                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => handleSend(false)}
                >
                  {busy ? 'Proving…' : `Send ${sendAmount || '0'} Shielded USDC`}
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => handleSend(true)}
                >
                  Inspect Real ARM Send (0-Fund Local WASM)
                </button>
              </div>
            )}

            {/* STEP 4: UNSHIELD */}
            {activeStep === 'unshield' && (
              <div className="step-body">
                <div className="step-head">
                  <span className="eyebrow">STEP 04</span>
                  <h2>Unshield back to a normal wallet</h2>
                </div>

                <label className="field">
                  <span className="field-k">DESTINATION BNB CHAIN WALLET</span>
                  <input
                    type="text"
                    value={withdrawWallet}
                    onChange={(e) => setWithdrawWallet(e.target.value)}
                    placeholder="0x…"
                    className="mono"
                  />
                </label>

                <label className="field">
                  <span className="field-k">AMOUNT</span>
                  <div className="input-wrap">
                    <input
                      type="text"
                      inputMode="decimal"
                      value={unshieldAmount}
                      onChange={(e) => setUnshieldAmount(e.target.value)}
                      placeholder="0.05"
                      className="mono"
                    />
                    <span className="unit-tag">USDC</span>
                  </div>
                </label>

                <button
                  type="button"
                  className="btn-primary"
                  disabled={busy}
                  onClick={() => handleUnshield(false)}
                >
                  {busy ? 'Proving…' : `Unshield ${unshieldAmount || '0'} USDC`}
                </button>

                <button
                  type="button"
                  className="btn-secondary"
                  disabled={busy}
                  onClick={() => handleUnshield(true)}
                >
                  Inspect Real ARM Unshield (0-Fund Local WASM)
                </button>
              </div>
            )}

            {statusLine && <div className="banner status-banner">{statusLine}</div>}
            {errorLine && <div className="banner error-banner">{errorLine}</div>}
          </section>

          {/* RIGHT: SIDE-BY-SIDE PROOF PANEL */}
          <ProofPanel
            activeStep={activeStep}
            walletAddress={address}
            payAddress={payAddress}
            publicBalanceFormatted={publicBalanceFormatted}
            shieldedBalanceFormatted={shieldedBalanceFormatted}
            protocolAdapter={chainConfig.protocolAdapterAddress}
            forwarder={chainConfig.forwarderAddress}
            evidenceByStep={evidenceByStep}
          />
        </div>
      </main>
    </div>
  );
}
