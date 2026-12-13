const CRED_PREFIX = 'recall_vault_bio_cred_';
const DECOY_PREFIX = 'recall_vault_decoy_hash_';
const CURTAIN_KEY = 'recall_vault_privacy_curtain';

function toBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function isPlatformBiometricAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential) return false;
  try {
    if (typeof PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
    }
    return true;
  } catch {
    return false;
  }
}

export function hasEnrolledVaultBiometric(userKey = 'default'): boolean {
  try {
    return Boolean(localStorage.getItem(`${CRED_PREFIX}${userKey}`));
  } catch {
    return false;
  }
}

export async function enrollVaultBiometric(userKey = 'default', displayName = 'Recall Vault'): Promise<boolean> {
  if (!(await isPlatformBiometricAvailable())) return false;
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userIdBytes = new TextEncoder().encode(`recall_${userKey}`.slice(0, 48));

  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'RECALL Private Vault' },
      user: {
        id: userIdBytes,
        name: displayName,
        displayName,
      },
      pubKeyCredParams: [
        { alg: -7, type: 'public-key' },
        { alg: -257, type: 'public-key' },
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      },
      timeout: 45000,
      attestation: 'none',
    },
  })) as PublicKeyCredential | null;

  if (!cred || !cred.rawId) return false;
  localStorage.setItem(`${CRED_PREFIX}${userKey}`, toBase64Url(cred.rawId));
  return true;
}

export async function verifyVaultBiometric(userKey = 'default', displayName = 'Recall Vault'): Promise<boolean> {
  if (!(await isPlatformBiometricAvailable())) return false;

  const stored = localStorage.getItem(`${CRED_PREFIX}${userKey}`);
  if (!stored) {
    // First-time platform biometric enrollment requires OS fingerprint/face confirmation
    return enrollVaultBiometric(userKey, displayName);
  }

  const rawId = fromBase64Url(stored);
  const challenge = crypto.getRandomValues(new Uint8Array(32));

  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [{ id: rawId.buffer as ArrayBuffer, type: 'public-key' }],
      userVerification: 'required',
      timeout: 45000,
    },
  });

  return Boolean(assertion);
}

export function getDecoyPinHash(userKey = 'default'): string | null {
  try {
    return localStorage.getItem(`${DECOY_PREFIX}${userKey}`) || null;
  } catch {
    return null;
  }
}

export function setDecoyPinHash(hash: string, userKey = 'default'): void {
  localStorage.setItem(`${DECOY_PREFIX}${userKey}`, hash);
}

export function clearDecoyPinHash(userKey = 'default'): void {
  localStorage.removeItem(`${DECOY_PREFIX}${userKey}`);
}

export function getPrivacyCurtainEnabled(): boolean {
  try {
    const val = localStorage.getItem(CURTAIN_KEY);
    return val === null ? true : val === 'true';
  } catch {
    return true;
  }
}

export function setPrivacyCurtainEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CURTAIN_KEY, String(enabled));
  } catch {}
}

