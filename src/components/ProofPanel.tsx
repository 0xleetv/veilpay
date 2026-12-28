import React from 'react';
import type { ProofEvidence, StepId } from '../lib/anomaService';

interface ProofPanelProps {
  activeStep: StepId;
  walletAddress?: string;
  payAddress?: string;
  publicBalanceFormatted: string;
  shieldedBalanceFormatted: string;
  protocolAdapter: string;
  forwarder: string;
  evidenceByStep: Partial<Record<StepId, ProofEvidence>>;
}

function shortHex(val: string, head = 10, tail = 6): string {
  if (!val || val.includes(' ') || val.length <= head + tail + 3) return val;
  return `${val.slice(0, head)}…${val.slice(-tail)}`;
}

export const ProofPanel: React.FC<ProofPanelProps> = ({
  activeStep,
  walletAddress,
  payAddress,
  publicBalanceFormatted,
  shieldedBalanceFormatted,
  protocolAdapter,
  forwarder,
  evidenceByStep,
}) => {
  const liveEvidence = evidenceByStep[activeStep];

  const defaultViews: Record<
    StepId,
    {
      pubHeadline: string;
      pubRows: Array<{ label: string; value: string; hidden?: boolean }>;
      privHeadline: string;
      privRows: Array<{ label: string; value: string; accent?: boolean }>;
    }
  > = {
    connect: {
      pubHeadline: 'Every balance and past transfer is public on BscScan',
      pubRows: [
        { label: 'Wallet', value: walletAddress ? shortHex(walletAddress, 10, 6) : 'Not connected' },
        { label: 'Public USDC', value: `${publicBalanceFormatted} (Visible to anyone)` },
        { label: 'History', value: 'All past counterparties exposed' },
        { label: 'Shielded Pool', value: '0x… (Cannot link you to pool notes)', hidden: true },
      ],
      privHeadline: '4-key Anoma keyring derived locally in your browser',
      privRows: [
        {
          label: 'Pay Address',
          value: payAddress ? shortHex(payAddress, 12, 8) : 'Unlock keyring in Step 1',
          accent: true,
        },
        { label: 'Shielded USDC', value: shieldedBalanceFormatted, accent: true },
        { label: 'Key Storage', value: 'Client-side sessionStorage only' },
        { label: 'Gas Required', value: '0 BNB (Relayer abstracts gas)' },
      ],
    },
    shield: {
      pubHeadline: 'Pool total increases; future spends cannot be linked',
      pubRows: [
        { label: 'From', value: walletAddress ? shortHex(walletAddress, 10, 6) : '0xYourWallet' },
        { label: 'To', value: `ERC20Forwarder (${shortHex(forwarder, 8, 4)})` },
        { label: 'Pool Anchor', value: `ProtocolAdapter (${shortHex(protocolAdapter, 8, 4)})` },
        { label: 'Note Owner', value: 'HIDDEN (32-byte commitment)', hidden: true },
      ],
      privHeadline: 'Encrypted ARM resource minted to your keyring',
      privRows: [
        { label: 'Owner', value: payAddress ? shortHex(payAddress, 12, 8) : 'Your Keyring', accent: true },
        { label: 'Shielded Balance', value: shieldedBalanceFormatted, accent: true },
        { label: 'Authorization', value: 'EIP-712 Permit2 Witness (ActionTree)' },
        { label: 'Spend Linkability', value: 'Severed inside shielded pool' },
      ],
    },
    send: {
      pubHeadline: 'Stranger sees only a ZK proof — no sender, receiver, or amount',
      pubRows: [
        { label: 'Sender', value: 'HIDDEN (Relayer submits tx)', hidden: true },
        { label: 'Recipient', value: 'HIDDEN (Encrypted note)', hidden: true },
        { label: 'Token & Amount', value: 'HIDDEN (Risc0 ZK proof)', hidden: true },
        { label: 'Contract Called', value: `ProtocolAdapter (${shortHex(protocolAdapter, 8, 4)})` },
      ],
      privHeadline: 'Only sender and receiver decrypt the payment',
      privRows: [
        { label: 'Sender', value: payAddress ? shortHex(payAddress, 12, 8) : 'Your Keyring', accent: true },
        { label: 'Recipient', value: '135-byte Anoma Pay Address', accent: true },
        { label: 'Amount & Token', value: 'Decrypted locally via ECDH key', accent: true },
        { label: 'Change Note', value: 'Auto-returned to your keyring' },
      ],
    },
    unshield: {
      pubHeadline: 'Forwarder releases USDC with zero link to prior senders',
      pubRows: [
        { label: 'From', value: `ERC20Forwarder (${shortHex(forwarder, 8, 4)})` },
        { label: 'To', value: walletAddress ? shortHex(walletAddress, 10, 6) : '0xDestination' },
        { label: 'Prior History', value: 'UNLINKABLE (Nullifier proof only)', hidden: true },
        { label: 'Gas Payer', value: 'AnomaPay Relayer' },
      ],
      privHeadline: 'Shielded note burned; clean USDC lands in wallet',
      privRows: [
        { label: 'Burned Note', value: 'Authorized by secp256k1 authority key', accent: true },
        { label: 'Payout Wallet', value: walletAddress ? shortHex(walletAddress, 10, 6) : 'Target EVM wallet' },
        { label: 'Remaining Pool', value: shieldedBalanceFormatted, accent: true },
        { label: 'Privacy Trail', value: 'No link to previous counterparties' },
      ],
    },
  };

  const stepLabels: Record<StepId, string> = {
    connect: '01 · CONNECT',
    shield: '02 · SHIELD',
    send: '03 · PRIVATE SEND',
    unshield: '04 · UNSHIELD',
  };

  const fallback = defaultViews[activeStep];

  return (
    <section className="proof-shell flow-border" aria-label="Side by side privacy proof">
      <div className="inner-orbit" aria-hidden="true" />

      <div className="proof-top">
        <div>
          <span className="eyebrow">PROOF PANEL · {stepLabels[activeStep]}</span>
          <h2 className="proof-title">What BscScan sees vs. what you see</h2>
        </div>

        {liveEvidence ? (
          <span className="proof-badge live">
            {liveEvidence.mode === 'live' ? 'LIVE ANOMAPAY PROOF' : 'REAL ARM WASM PROOF'}
          </span>
        ) : (
          <span className="proof-badge">LIVE VIEW</span>
        )}
      </div>

      {/* Animated cryptographic stream divider */}
      <div className="veil-stream" aria-hidden="true">
        <div className="stream-line" />
        <span className="stream-pill">ANOMA RESOURCE MACHINE · ZK SHIELD</span>
        <div className="stream-line" />
      </div>

      <div className="proof-grid">
        {/* LEFT: STRANGER ON BSCSCAN */}
        <div className="lens-card lens-public">
          <div className="lens-header">
            <span className="lens-dot pub" />
            <span className="lens-tag">STRANGER ON BSCSCAN</span>
          </div>
          <p className="lens-headline">
            {liveEvidence ? liveEvidence.publicView.headline : fallback.pubHeadline}
          </p>

          <div className="lens-rows">
            {liveEvidence ? (
              <>
                <div className="lens-row">
                  <span className="lr-k">From</span>
                  <span className="lr-v mono">{shortHex(liveEvidence.publicView.from, 14, 6)}</span>
                </div>
                <div className="lens-row">
                  <span className="lr-k">To</span>
                  <span className="lr-v mono">{liveEvidence.publicView.to}</span>
                </div>
                <div className="lens-row">
                  <span className="lr-k">Amount</span>
                  <span
                    className={`lr-v mono ${
                      liveEvidence.publicView.amountVisible.includes('HIDDEN') ? 'tag-hidden' : ''
                    }`}
                  >
                    {liveEvidence.publicView.amountVisible}
                  </span>
                </div>
                {liveEvidence.publicView.onchainData.map((item) => (
                  <div className="lens-row" key={item.label}>
                    <span className="lr-k">{item.label}</span>
                    <span
                      className={`lr-v mono ${
                        /HIDDEN|NONE|UNLINKABLE/.test(item.value) ? 'tag-hidden' : ''
                      }`}
                    >
                      {shortHex(item.value, 14, 8)}
                    </span>
                  </div>
                ))}
              </>
            ) : (
              fallback.pubRows.map((row) => (
                <div className="lens-row" key={row.label}>
                  <span className="lr-k">{row.label}</span>
                  <span className={`lr-v mono ${row.hidden ? 'tag-hidden' : ''}`}>{row.value}</span>
                </div>
              ))
            )}
          </div>

          <a
            className="explorer-link"
            href={
              liveEvidence?.explorerLink ?? `https://bscscan.com/address/${protocolAdapter}`
            }
            target="_blank"
            rel="noreferrer"
          >
            Verify Protocol Adapter on BscScan →
          </a>
        </div>

        {/* RIGHT: YOU & COUNTERPARTY */}
        <div className="lens-card lens-private">
          <div className="inner-glow" aria-hidden="true" />
          <div className="lens-header">
            <span className="lens-dot priv" />
            <span className="lens-tag blue">YOU SEE (DECRYPTED KEYRING)</span>
          </div>
          <p className="lens-headline">
            {liveEvidence ? liveEvidence.privateView.headline : fallback.privHeadline}
          </p>

          <div className="lens-rows">
            {liveEvidence ? (
              <>
                <div className="lens-row">
                  <span className="lr-k">Sender</span>
                  <span className="lr-v mono">{liveEvidence.privateView.sender}</span>
                </div>
                <div className="lens-row">
                  <span className="lr-k">Recipient</span>
                  <span className="lr-v mono">{liveEvidence.privateView.recipient}</span>
                </div>
                <div className="lens-row">
                  <span className="lr-k">Decrypted</span>
                  <span className="lr-v mono tag-blue">{liveEvidence.privateView.decryptedAmount}</span>
                </div>
                {liveEvidence.privateView.shieldedNotes.map((item) => (
                  <div className="lens-row" key={item.label}>
                    <span className="lr-k">{item.label}</span>
                    <span className="lr-v mono">{shortHex(item.value, 16, 10)}</span>
                  </div>
                ))}
              </>
            ) : (
              fallback.privRows.map((row) => (
                <div className="lens-row" key={row.label}>
                  <span className="lr-k">{row.label}</span>
                  <span className={`lr-v mono ${row.accent ? 'tag-blue' : ''}`}>{row.value}</span>
                </div>
              ))
            )}
          </div>

          <div className="lens-foot-note">
            {liveEvidence
              ? liveEvidence.mode === 'live'
                ? `Settled via AnomaPay (${liveEvidence.timestamp})`
                : `Computed by @anomaorg/anoma-app-sdk ARM WASM (${liveEvidence.timestamp})`
              : 'Decrypted locally with your secp256k1 encryption key'}
          </div>
        </div>
      </div>
    </section>
  );
};
