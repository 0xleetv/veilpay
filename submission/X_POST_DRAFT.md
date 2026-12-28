# Draft X Post — VeilPay (BNB Privacy Hackathon · AnomaPay Track)

## Single-Post Version (Recommended)

Paying someone once onchain shouldn't expose your entire wallet balance and payment history to the world.

Built **VeilPay** for the @BNBCHAIN Privacy Hackathon (@anoma AnomaPay track):

One 4-step USDC flow on BNB Smart Chain — Connect, Shield, Send, Unshield — paired with a live Proof Panel showing side-by-side what a stranger sees on BscScan vs. what you see.

- Powered by `@anomaorg/anoma-app-sdk` Rust/WASM + Permit2 on BSC
- 0 BNB gas management (relayer-abstracted)
- Side-by-side cryptographic proof at every step

Live app: https://0xleetv.github.io/veilpay/
Code: https://github.com/0xleetv/veilpay
Demo video: [PASTE VIDEO LINK HERE]

Built for anyone who doesn't want their payment history public.

---

## Optional Follow-Up Reply (Thread Tweet 2)

Why the side-by-side Proof Panel matters:

Most people don't trust "private transactions" when privacy is a black box.

In VeilPay, every step exposes the real Anoma Resource Machine commitments, nullifier tags, and encrypted notes right next to the public BscScan view:
1. Shield: USDC enters the shared forwarder pool via Permit2
2. Send: BscScan sees only a Risc0 ZK proof on ProtocolAdapter (`0x96F7…053b`) — sender, recipient & amount stay hidden
3. Unshield: Clean payout to any normal BSC wallet, unlinked from prior history
