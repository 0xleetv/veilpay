# 3-Minute Video Pitch & Demo Script — VeilPay

**Target length:** 2:45 – 3:00  
**Screen setup:** Start with VeilPay open at `https://0xleetv.github.io/veilpay/` on desktop (or split view showing mobile responsiveness), with BscScan open in a second tab on `0x96F77C57a9fD3C3bD9fa249dEd3D81335BFD053b` (Anoma Protocol Adapter on BNB Smart Chain).

---

## 0:00 – 0:30 | The Real Problem (Real User Value)

**[On screen: VeilPay landing view, calm black/white/blue layout]**

"Every time you pay a freelancer, split a bill, or receive salary in USDC on a public chain, your counterparty gets a permanent window into your entire wallet balance and everyone else you've ever paid.

VeilPay is built for one clear user: **anyone who doesn't want their payment history public.**

We built VeilPay on **BNB Smart Chain** using **AnomaPay** and the official `@anomaorg/anoma-app-sdk` to make onchain privacy effortless — and more importantly, *visible*."

---

## 0:30 – 1:05 | Making Privacy Understandable: The Proof Panel (Ease of Use)

**[On screen: Point to the 4-step bar on the left and the Side-by-Side Proof Panel on the right]**

"Most privacy tools ask users to trust a black box. VeilPay puts one four-step flow on the left — **Connect, Shield, Send, Unshield** — and a live **Proof Panel** on the right.

At every single step, you see two columns side by side:
- Left: **what a stranger on BscScan sees**.
- Right: **what you and your counterparty see**, decrypted locally in your browser.

Let's walk through all four steps."

---

## 1:05 – 1:40 | Step 1 (Connect) & Step 2 (Shield on BNB Smart Chain)

**[On screen: Click Connect BNB Chain Wallet → Derive Anoma Keyring from Wallet (or Instant Session Keyring)]**

"Step one: Connect. With a single wallet signature — or a WebAuthn passkey — `@anomaorg/anoma-app-sdk` runs its Rust-to-WASM module in the browser to derive our four-key Anoma hierarchy: authority, nullifier, encryption, and discovery keys. Notice keys live only in `sessionStorage`, never sent over the network, and encode into this 135-byte CRC32-checked Anoma Pay Address. Meanwhile the header confirms we're synced live to AnomaPay's Galileo indexer on BNB Smart Chain."

**[On screen: Step 02 Shield → 0.10 USDC selected → Execute Shield]**

"Step two: Shield. We deposit a tiny amount — `0.10 USDC` — into the AnomaPay shielded pool on BNB Smart Chain. Under the hood, `TransferBuilder` creates our encrypted ARM resource and Merkle `ActionTree` root, binds it into an EIP-712 Permit2 witness signature, and submits it to the AnomaPay Transaction Service — with gas abstracted away.

Look at the Proof Panel now: BscScan sees `0.10 USDC` enter the shared `ERC20Forwarder`, while only our keyring can decrypt the resulting `labelRef` and `valueRef` note."

---

## 1:40 – 2:20 | Step 3 (Private Send — The Magic Moment)

**[On screen: Step 03 Send → Click 'Generate Test Recipient' → Enter 0.05 USDC → Execute Send]**

"Step three: Send. Let's generate a real second Anoma Pay Address right here via WASM and send `0.05 USDC`.

`ParametersDraftResolver` selects our unspent shielded note, automatically creates a `0.05 USDC` encrypted note for the recipient and a `0.05 USDC` change-back note for us, and signs the action tree with our secp256k1 authority key.

Now look at the Proof Panel — this is onchain privacy made easy to understand:
- On **BscScan**, a stranger sees only the Relayer calling `ProtocolAdapter.execute()` with a Risc0 ZK proof and a 32-byte nullifier tag. **Sender: HIDDEN. Recipient: HIDDEN. Token and Amount: HIDDEN.**
- On **Your View**, you and your recipient see the exact `0.05 USDC` payment and automatic change note."

---

## 2:20 – 2:45 | Step 4 (Unshield) & Zero-Fund Judge Inspector

**[On screen: Step 04 Unshield → 0.05 USDC to 0x wallet → Execute Unshield]**

"Step four: Unshield. Whenever you need public liquidity back in a regular wallet, `ParametersDraftResolver` builds an `EvmAddress` burn intent. `ERC20Forwarder` releases `0.05 USDC` cleanly to the destination wallet on BNB Smart Chain — with zero on-chain link back to who paid you inside the pool.

And for judges reviewing in a browser without funded mainnet USDC, we didn't mock a single line: our **0-Fund Local ARM Inspector** runs the exact same `@anomaorg/anoma-app-sdk` WASM resource creation, nullifier derivation, and action-tree signing client-side so you can verify every cryptographic proof firsthand."

---

## 2:45 – 3:00 | Close

**[On screen: Resize window briefly to mobile width to show mobile-first responsiveness, then back to full view]**

"Mobile-first, zero BNB gas headaches, real AnomaPay integration on BNB Smart Chain, and privacy you can actually see.

That's **VeilPay** — onchain privacy made easy."
