import { samplePayment } from './sample-payment.mjs';

const result = samplePayment();
console.log('Payment accepted:', result.txid);
console.log('Recipient units:', result.received);
console.log('Change units:', result.change);
console.log('Fee units:', result.fee);
console.log('Signature sizes:', result.schnorrBytes, '+', result.pqBytes, 'bytes');
