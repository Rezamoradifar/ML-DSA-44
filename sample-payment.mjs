import { newWallet, newLedger } from './payments.mjs';

export function samplePayment() {
  const sender = newWallet();
  const recipient = newWallet();
  const ledger = newLedger(sender.address, 1000n);
  const tx = { ...ledger.genesis, to: recipient.address, amount: 700n, fee: 5n };
  const proof = sender.sign(ledger.network, tx, ledger.coin(ledger.genesis));
  const txid = ledger.apply(tx, proof);
  return {
    txid,
    received: ledger.coin({ prevTxId: txid, prevIndex: 0 }).value.toString(),
    change: ledger.coin({ prevTxId: txid, prevIndex: 1 }).value.toString(),
    fee: tx.fee.toString(),
    schnorrBytes: proof.schnorrSignature.length,
    pqBytes: proof.pqSignature.length,
  };
}
