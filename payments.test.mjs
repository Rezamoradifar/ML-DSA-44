import test from 'node:test';
import assert from 'node:assert/strict';
import { newWallet, newLedger, restoreTestWallet } from './payments.mjs';

function fixture() {
  const sender = newWallet();
  const recipient = newWallet();
  const ledger = newLedger(sender.address, 1000n);
  const tx = { ...ledger.genesis, to: recipient.address, amount: 700n, fee: 5n };
  const sign = (t = tx, person = sender, network = ledger.network) =>
    person.sign(network, t, ledger.coin(ledger.genesis));
  return { ledger, sender, recipient, tx, sign };
}

test('accepts both signatures, preserves value and rejects a second spend', () => {
  const { ledger, tx, sign, sender, recipient } = fixture();
  const proof = sign();
  const id = ledger.apply(tx, proof);
  const payment = { prevTxId: id, prevIndex: 0 };
  const change = { prevTxId: id, prevIndex: 1 };
  assert.deepEqual(ledger.coin(payment), { address: recipient.address, value: 700n });
  assert.deepEqual(ledger.coin(change), { address: sender.address, value: 295n });
  assert.throws(() => ledger.apply(tx, proof), /already spent/);
  const onward = { ...payment, to: sender.address, amount: 699n, fee: 1n };
  const onwardId = ledger.apply(onward, recipient.sign(ledger.network, onward, ledger.coin(payment)));
  assert.equal(ledger.coin({ prevTxId: onwardId, prevIndex: 1 }), undefined);
});

for (const field of ['schnorrSignature', 'pqSignature']) {
  test('rejects a missing or altered ' + field + ' without consuming the coin', () => {
    const { ledger, tx, sign } = fixture();
    const proof = sign();
    const missing = { ...proof };
    delete missing[field];
    assert.throws(() => ledger.apply(tx, missing), /Invalid spend/);
    const changed = Buffer.from(proof[field]);
    changed[0] ^= 1;
    assert.throws(() => ledger.apply(tx, { ...proof, [field]: changed }), /Invalid spend/);
    assert.equal(ledger.coin(tx).value, 1000n);
  });
}

test('binds destination, amount, fee, network, previous outpoint and previous coin value', () => {
  const { ledger, tx, sign, sender } = fixture();
  const proof = sign();
  for (const patch of [{ to: sender.address }, { amount: 699n }, { fee: 4n }]) {
    assert.throws(() => ledger.apply({ ...tx, ...patch }, proof), /Invalid spend/);
  }
  assert.throws(() => ledger.apply(tx, sign(tx, sender, 'ff'.repeat(32))), /Invalid spend/);
  const badRef = sign({ ...tx, prevIndex: 1 });
  assert.throws(() => ledger.apply(tx, badRef), /Invalid spend/);
  const badValue = sender.sign(ledger.network, tx, { ...ledger.coin(tx), value: 1001n });
  assert.throws(() => ledger.apply(tx, badValue), /Invalid spend/);
});

test('rejects valid signatures from the wrong wallet and mixed public keys', () => {
  const { ledger, tx, sign, recipient } = fixture();
  const foreign = sign(tx, recipient);
  assert.throws(() => ledger.apply(tx, foreign), /Invalid spend/);
  const mixed = { ...sign(), pqPublicDER: foreign.pqPublicDER, pqSignature: foreign.pqSignature };
  assert.throws(() => ledger.apply(tx, mixed), /Invalid spend/);
});

test('rejects overspending and zero amounts even with two valid signatures', () => {
  const { ledger, tx, sign } = fixture();
  for (const amount of [1000n, 0n]) {
    const invalid = { ...tx, amount };
    assert.throws(() => ledger.apply(invalid, sign(invalid)), /Invalid spend/);
  }
  assert.throws(() => sign({ ...tx, fee: -1n }), /64-bit/);
  assert.throws(() => sign({ ...tx, amount: 1n << 64n }), /64-bit/);
});

test('restoring both keys in memory restores the address and spending authority', () => {
  const { ledger, tx, sign, sender } = fixture();
  const restored = restoreTestWallet(sender.copySecretsForRecoveryTest());
  assert.equal(restored.address, sender.address);
  assert.doesNotThrow(() => ledger.apply(tx, sign(tx, restored)));
});
