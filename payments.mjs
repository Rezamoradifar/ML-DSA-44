import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync,
  sign as signMLDSA, verify as verifyMLDSA,
} from 'node:crypto';
import { hashes, schnorr } from './vendor/noble-secp256k1.ts';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest();
hashes.sha256 = sha256;

// Each network must choose a different, fixed 32-byte identifier.
export const DEMO_NETWORK = sha256('hybrid-payment-demo/testnet').toString('hex');
const SPEND_TAG = Buffer.from('HybridPayment/Spend/Schnorr+ML-DSA-44/v1\0');
const LOCK_TAG = Buffer.from('HybridPayment/Lock/Schnorr+ML-DSA-44/v1\0');
const MAX_UNITS = (1n << 64n) - 1n;

function hex32(value) {
  if (typeof value !== 'string' || value.length !== 64 || /[^0-9a-f]/.test(value)) {
    throw new Error('Expected 32 bytes encoded as lowercase hex');
  }
  return Buffer.from(value, 'hex');
}

function u64(value) {
  if (typeof value !== 'bigint' || value < 0n || value > MAX_UNITS) {
    throw new Error('Amount outside unsigned 64-bit range');
  }
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64BE(value);
  return bytes;
}

function outputIndex(value) {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
    throw new Error('Invalid output index');
  }
  const bytes = Buffer.alloc(4);
  bytes.writeUInt32BE(value);
  return bytes;
}

function commitment(schnorrPublic, pqPublicDER) {
  if (schnorrPublic?.length !== 32 || pqPublicDER?.length !== 1334) {
    throw new Error('Incorrect public key length');
  }
  return sha256(Buffer.concat([LOCK_TAG, schnorrPublic, pqPublicDER])).toString('hex');
}

function makeWallet(schnorrSecret, pqPrivate) {
  if (pqPrivate.asymmetricKeyType !== 'ml-dsa-44') throw new Error('Wrong key type');
  const schnorrPublic = Buffer.from(schnorr.getPublicKey(schnorrSecret));
  const pqPublicDER = createPublicKey(pqPrivate).export({ type: 'spki', format: 'der' });
  return {
    address: commitment(schnorrPublic, pqPublicDER),
    sign(network, tx, coin) {
      const digest = spendDigest(network, tx, coin);
      return {
        schnorrPublic: Buffer.from(schnorrPublic), pqPublicDER: Buffer.from(pqPublicDER),
        schnorrSignature: Buffer.from(schnorr.sign(digest, schnorrSecret)),
        pqSignature: signMLDSA(null, digest, pqPrivate),
      };
    },
    // Test fixture only. The returned bytes contain both unencrypted private keys.
    copySecretsForRecoveryTest() {
      return {
        schnorrSecret: Buffer.from(schnorrSecret),
        pqPrivateDER: pqPrivate.export({ type: 'pkcs8', format: 'der' }),
      };
    },
  };
}

export function newWallet() {
  const { secretKey } = schnorr.keygen();
  return makeWallet(secretKey, generateKeyPairSync('ml-dsa-44').privateKey);
}

export function restoreTestWallet({ schnorrSecret, pqPrivateDER }) {
  const key = createPrivateKey({ key: pqPrivateDER, type: 'pkcs8', format: 'der' });
  return makeWallet(Buffer.from(schnorrSecret), key);
}

function spendDigest(network, tx, coin) {
  // All fields after the fixed tag have fixed widths. The prior value and lock
  // come from the validator's unspent output set. Change goes to that lock.
  return sha256(Buffer.concat([
    SPEND_TAG, hex32(network), hex32(tx.prevTxId), outputIndex(tx.prevIndex),
    u64(coin.value), hex32(coin.address), hex32(tx.to), u64(tx.amount), u64(tx.fee),
  ]));
}

export function validateSpend(network, tx, coin, proof) {
  try {
    if (tx.amount <= 0n || tx.amount + tx.fee > coin.value) return false;
    if (proof.schnorrSignature?.length !== 64 || proof.pqSignature?.length !== 2420) return false;
    if (commitment(proof.schnorrPublic, proof.pqPublicDER) !== coin.address) return false;
    const pqKey = createPublicKey({ key: proof.pqPublicDER, type: 'spki', format: 'der' });
    if (pqKey.asymmetricKeyType !== 'ml-dsa-44') return false;
    const digest = spendDigest(network, tx, coin);
    return schnorr.verify(proof.schnorrSignature, digest, proof.schnorrPublic)
        && verifyMLDSA(null, digest, pqKey, proof.pqSignature);
  } catch {
    return false;
  }
}

// A synchronous, single-process model of the node's unspent output set.
// The caller supplies one trusted genesis allocation when creating the ledger.
export function newLedger(address, value, network = DEMO_NETWORK) {
  hex32(network);
  hex32(address);
  u64(value);
  const genesis = { prevTxId: '00'.repeat(32), prevIndex: 0 };
  const lookup = (tx) => tx.prevTxId + ':' + tx.prevIndex;
  const coins = new Map([[lookup(genesis), { address, value }]]);
  return {
    genesis, network,
    coin(ref) {
      const coin = coins.get(lookup(ref));
      return coin && { ...coin };
    },
    apply(tx, proof) {
      const ref = lookup(tx);
      const coin = coins.get(ref);
      if (!coin) throw new Error('Unknown or already spent output');
      if (!validateSpend(network, tx, coin, proof)) throw new Error('Invalid spend');
      const txid = spendDigest(network, tx, coin).toString('hex');
      const change = coin.value - tx.amount - tx.fee;
      coins.delete(ref);
      coins.set(txid + ':0', { address: tx.to, value: tx.amount });
      if (change > 0n) coins.set(txid + ':1', { address: coin.address, value: change });
      return txid;
    },
  };
}
