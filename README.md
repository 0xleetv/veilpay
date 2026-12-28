# VeilPay — Private USDC on BNB Smart Chain via AnomaPay

> **For anyone who doesn't want their payment history public.**

Built for the **BNB Privacy Hackathon — AnomaPay Track (Onchain Privacy Made Easy)**.

VeilPay turns shielded ERC-20 payments on **BNB Smart Chain** into one calm, four-step flow powered by the official `@anomaorg/anoma-app-sdk` Rust/WASM cryptographic engine and live AnomaPay infrastructure — paired with a live **Side-by-Side Proof Panel** showing **what a stranger sees on BscScan** vs. **what you see** at every step.

- **Live App:** https://0xleetv.github.io/veilpay/
- **Repository:** https://github.com/0xleetv/veilpay
- **Draft X Post:** [`submission/X_POST_DRAFT.md`](./submission/X_POST_DRAFT.md)
- **3-Minute Video Pitch Script:** [`submission/VIDEO_SCRIPT_3MIN.md`](./submission/VIDEO_SCRIPT_3MIN.md)

---

## Why VeilPay

On BNB Smart Chain, paying someone once exposes your wallet balance, past counterparties, and future transfers to anyone with your `0x` address on BscScan. AnomaPay solves this with a shielded resource pool, gas abstraction, and 4-key Pay Addresses — but most users only trust privacy when they can **see** what is hidden versus what is revealed.

VeilPay pairs the complete four-step AnomaPay lifecycle (**Connect → Shield → Send → Unshield**) with a real-time **Proof Panel** displaying the exact cryptographic commitments, nullifiers, and encrypted notes produced by `@anomaorg/anoma-app-sdk`.

---

## Real AnomaPay Integration on BNB Smart Chain (`chainId: 56`)

VeilPay integrates `@anomaorg/anoma-app-sdk` (`v2.0.1` + `@anomaorg/arm-bindings` Rust/WASM) with `wagmi` and `viem` on BNB Smart Chain Mainnet:

| Component | Address / Endpoint |
| --- | --- |
| **Network** | BNB Smart Chain (`chainId: 56`, `bsc`) |
| **Anoma Protocol Adapter** | `0x96F77C57a9fD3C3bD9fa249dEd3D81335BFD053b` |
| **ERC20 Forwarder** | `0x4902fdf89caa9f5957892367fe6ef2fa65daa607` |
| **Permit2** | `0x000000000022D473030F116dDEE9F6B43aC78BA3` |
| **BSC USDC** | `0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d` (`18` decimals) |
| **Transaction / Proving Service** | `https://pay.v2.prod.heliax.app` |
| **Galileo Resource Indexer** | `https://galileo.v2.prod.heliax.app` |

### Four-Step Architecture
1. **Connect (`useKeyring.ts`)** — Connects an EVM wallet on BNB Smart Chain and derives the 4-key Anoma hierarchy (`authorityKeyPair`, `nullifierKeyPair`, `encryptionKeyPair`, `discoveryKeyPair`) via `createUserKeyringFromIkm` (wallet signature), `createUserKeyringFromPasskey` (WebAuthn PRF), or `createUserKeyring`. Registers the discovery key with the Galileo Indexer (`/add_key`), fetches encrypted tags (`/tags`), decrypts notes locally (`deserializeResourcesPayload`), and encodes your 135-byte CRC32-checked **Anoma Pay Address** (`getPayAddressFromKeyring`). Key material stays strictly in `sessionStorage`.
2. **Shield (`executeShieldMint`)** — Initializes `TransferBuilder.init(transferLogicVerifyingKey)` in WASM, creates the consumed ephemeral + persistent encrypted resource pair (`createMintResources`), computes the `ActionTree` Merkle root, signs an EIP-712 `PermitWitnessTransferFrom` authorization via Permit2 (0 BNB gas needed from the user for proving/settlement), and submits `buildMintParameters` to `/transactions/bsc`.
3. **Send (`executeShieldedSend`)** — Validates the recipient's Pay Address (`isValidPayAddress` + `decodePayAddress`), selects unspent resources and computes change-back notes automatically via `ParametersDraftResolver`, signs the action tree with `PayloadBuilder.withAuthorization(authorityKeyPair.privateKey)`, and relays through AnomaPay so BscScan sees **zero** sender, receiver, token, or amount.
4. **Unshield (`executeUnshieldBurn`)** — Resolves an `EvmAddress` burn intent via `ParametersDraftResolver` + `PayloadBuilder`, releasing clean USDC from `ERC20Forwarder` to any normal BNB Chain `0x` wallet with zero on-chain link to prior counterparties.

### Live Broadcast + Honest 0-Fund ARM WASM Inspector
- **Funded BSC Wallet (e.g. `0.10 USDC`):** Every step routes live through Permit2, the AnomaPay Proving/Transaction Service, and BNB Smart Chain Mainnet.
- **Unfunded Judge / Browser Session (`0 USDC`):** Nothing is mocked. If a wallet holds `0 USDC` on BSC Mainnet, VeilPay states so plainly and offers **Inspect Real ARM Proof (0-Fund Local WASM)** on Steps 2–4 — running the **exact** `@anomaorg/anoma-app-sdk` Rust/WASM `TransferBuilder`, `ActionTree`, `ParametersDraftResolver`, `NullifierKey`, and `PayloadBuilder` cryptography in-browser without broadcasting, clearly labeled `REAL ARM WASM PROOF` in the Proof Panel.

---

## Run Locally

Requires **Node.js 22+**.

```bash
git clone https://github.com/0xleetv/veilpay.git
cd veilpay
npm install
npm run dev
```

Open `http://localhost:5173`. Note that `vite.config.ts` excludes `@anomaorg/arm-bindings` from `optimizeDeps` as required by the Anoma App SDK so the WebAssembly binary loads cleanly in dev mode.

### Build for Production

```bash
npm run build
npm run preview
```

---

## Demo Walkthrough (Under 90 Seconds)

1. Open **https://0xleetv.github.io/veilpay/** on mobile or desktop.
2. **Step 01 — Connect:** Connect your BNB Smart Chain wallet and click **Derive Anoma Keyring from Wallet** (or click **Instant Session Keyring** if testing without a browser wallet). Watch the Proof Panel show your 135-byte Anoma Pay Address.
3. **Step 02 — Shield:** Keep the tiny `0.10 USDC` preset. Click **Shield 0.10 USDC on BNB Chain** for a live mainnet Permit2 deposit (or **Inspect Real ARM Proof** if testing with 0 funds). Compare the opaque `ActionTree` root on BscScan vs. your decrypted `labelRef` / `valueRef` note.
4. **Step 03 — Send:** Tap **Generate Test Recipient** (creates a real second Anoma keyring + Pay Address via WASM) and send `0.05 USDC`. Notice the Proof Panel: BscScan shows `Sender: HIDDEN`, `Recipient: HIDDEN`, `Amount: HIDDEN` — while your private view shows the exact `0.05 USDC` payment plus your `0.05 USDC` auto-change note.
5. **Step 04 — Unshield:** Withdraw `0.05 USDC` to any normal `0x` wallet on BNB Smart Chain. BscScan sees only `ERC20Forwarder → 0xWallet` with zero link back to prior counterparties.
