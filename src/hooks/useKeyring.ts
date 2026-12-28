import { useState, useEffect, useCallback } from 'react';
import {
  createUserKeyring,
  createUserKeyringFromIkm,
  createUserKeyringFromPasskey,
  fromUserKeyringJson,
  getPayAddressFromKeyring,
  toUserKeyringJson,
  type PrfCredential,
  type UserKeyring,
} from '@anomaorg/anoma-app-sdk';
import { fromHex } from '@anomaorg/anoma-app-sdk/primitives';
import type { Hex } from 'viem';
import { KEYRING_SALT } from '../config';
import { ensureAnomaWasm } from '../lib/anomaService';

const SESSION_STORAGE_KEY = 'veilpay:anoma-keyring:v2';

export function useKeyring() {
  const [keyring, setKeyring] = useState<UserKeyring | null>(null);
  const [payAddress, setPayAddress] = useState<string>('');
  const [derivationMethod, setDerivationMethod] = useState<'wallet' | 'passkey' | 'ephemeral' | null>(null);

  const persist = useCallback((kr: UserKeyring, method: 'wallet' | 'passkey' | 'ephemeral') => {
    const addr = getPayAddressFromKeyring(kr);
    try {
      sessionStorage.setItem(
        SESSION_STORAGE_KEY,
        JSON.stringify({ method, keyring: toUserKeyringJson(kr) })
      );
    } catch {
      // sessionStorage unavailable
    }
    setKeyring(kr);
    setPayAddress(addr);
    setDerivationMethod(method);
  }, []);

  useEffect(() => {
    let active = true;
    ensureAnomaWasm().then(() => {
      if (!active) return;
      try {
        const stored = sessionStorage.getItem(SESSION_STORAGE_KEY);
        if (stored) {
          const parsed = JSON.parse(stored);
          const restored = fromUserKeyringJson(parsed.keyring);
          setKeyring(restored);
          setPayAddress(getPayAddressFromKeyring(restored));
          setDerivationMethod(parsed.method ?? 'wallet');
        }
      } catch {
        sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const deriveFromWalletSignature = useCallback(
    async (signMessage: () => Promise<Hex>) => {
      await ensureAnomaWasm();
      const sigHex = await signMessage();
      const ikm = fromHex(sigHex);
      const kr = createUserKeyringFromIkm(ikm, KEYRING_SALT);
      persist(kr, 'wallet');
      return kr;
    },
    [persist]
  );

  const deriveWithPasskey = useCallback(async () => {
    await ensureAnomaWasm();
    const credential = (await navigator.credentials.create({
      publicKey: {
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        rp: { name: 'VeilPay (AnomaPay BSC)' },
        user: {
          id: crypto.getRandomValues(new Uint8Array(16)),
          name: 'veilpay-user',
          displayName: 'VeilPay User',
        },
        pubKeyCredParams: [{ alg: -7, type: 'public-key' }],
        extensions: {
          prf: {
            eval: { first: new TextEncoder().encode(KEYRING_SALT) },
          },
        } as AuthenticationExtensionsClientInputs,
      },
    })) as unknown as PrfCredential;

    const kr = createUserKeyringFromPasskey(credential, KEYRING_SALT);
    persist(kr, 'passkey');
    return kr;
  }, [persist]);

  const createInstantKeyring = useCallback(async () => {
    await ensureAnomaWasm();
    const kr = createUserKeyring();
    persist(kr, 'ephemeral');
    return kr;
  }, [persist]);

  const clearKeyring = useCallback(() => {
    sessionStorage.removeItem(SESSION_STORAGE_KEY);
    setKeyring(null);
    setPayAddress('');
    setDerivationMethod(null);
  }, []);

  return {
    keyring,
    payAddress,
    derivationMethod,
    deriveFromWalletSignature,
    deriveWithPasskey,
    createInstantKeyring,
    clearKeyring,
  };
}
