import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { samplePayment } from './sample-payment.mjs';

const page = readFileSync(new URL('./web.html', import.meta.url), 'utf8');
const maxRunsPerSecond = 10;
let windowStart = performance.now();
let runs = 0;

function resultPanel(payment) {
  // All interpolated values come from the local ledger and signature lengths.
  return `<section class="receipt" aria-labelledby="receipt"><h2 id="receipt">Payment accepted</h2>
  <dl><div><dt>Recipient</dt><dd>${payment.received} units</dd></div>
  <div><dt>Change</dt><dd>${payment.change} units</dd></div>
  <div><dt>Fee</dt><dd>${payment.fee} units</dd></div></dl>
  <h3>Verified signatures</h3><ul><li>Schnorr · ${payment.schnorrBytes} bytes</li>
  <li>ML-DSA-44 · ${payment.pqBytes} bytes</li></ul>
  <h3>Transaction ID</h3><code>${payment.txid}</code></section>`;
}

const server = createServer({ headersTimeout: 10000, requestTimeout: 15000 }, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  function send(status, type, body) {
    res.writeHead(status, { 'Content-Type': type + '; charset=utf-8' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  if (req.url === '/' || req.url === '/healthz') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return send(405, 'text/plain', 'Method not allowed');
    }
    if (req.url === '/healthz') return send(200, 'application/json', '{"service":"ml-dsa-44-web","ok":true}');
    return send(200, 'text/html', page.replace('<!--RESULT-->', ''));
  }
  if (req.url !== '/demo') return send(404, 'text/plain', 'Not found');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(405, 'text/plain', 'Use POST to run the demo');
  }
  // The form accepts no input; each request creates its own disposable ledger.
  if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] || 0) !== 0) {
    res.setHeader('Connection', 'close');
    return send(413, 'text/plain', 'Send an empty request');
  }
  const now = performance.now();
  if (now - windowStart >= 1000) { windowStart = now; runs = 0; }
  if (runs >= maxRunsPerSecond) {
    res.setHeader('Retry-After', '1');
    return send(429, 'text/plain', 'Please try again in one second.');
  }
  runs += 1;
  try {
    return send(200, 'text/html', page.replace('<!--RESULT-->', resultPanel(samplePayment())));
  } catch (error) {
    console.error('Sample payment failed:', error.message);
    return send(500, 'text/plain', 'The payment could not be verified.');
  }
});

const port = Number(process.env.PORT ?? 3003);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT');
const host = process.env.HOST ?? '0.0.0.0';
server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
server.listen(port, host, () => console.log(`Listening on http://${host}:${port}`));
