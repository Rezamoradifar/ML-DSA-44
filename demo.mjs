import { newWallet, newLedger } from './payments.mjs';

const sender = newWallet();
const recipient = newWallet();
const ledger = newLedger(sender.address, 1000n);
const tx = { ...ledger.genesis, to: recipient.address, amount: 700n, fee: 5n };
const proof = sender.sign(ledger.network, tx, ledger.coin(ledger.genesis));
const txid = ledger.apply(tx, proof);

console.log('Payment accepted:', txid);
console.log('Recipient units:', ledger.coin({ prevTxId: txid, prevIndex: 0 }).value.toString());
console.log('Change units:', ledger.coin({ prevTxId: txid, prevIndex: 1 }).value.toString());
console.log('Fee units:', tx.fee.toString());
console.log('Signature sizes:', proof.schnorrSignature.length, '+', proof.pqSignature.length, 'bytes');
