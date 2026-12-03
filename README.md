# Hybrid payment authorization demo

A local Node.js reference for engineers reviewing a Bitcoin-inspired spending rule. A payment must carry a valid BIP-340 Schnorr signature and a valid FIPS 204 ML-DSA-44 signature from the keys committed by the spent output. Both sign the same domain-separated digest.

## Run

Use the standard Node.js 24.22.3 distribution or a compatible later release with built-in ML-DSA-44 and TypeScript stripping. All dependencies used by the demo are included. From this directory run:

```sh
node --test payments.test.mjs
node demo.mjs
```

The example funds a local wallet with 1,000 test units, pays 700 units, charges a 5-unit fee and returns 295 units in change. The transaction ID varies on each run because the wallets are generated afresh.

## What to inspect

- `payments.mjs` generates independent keys, constructs address commitments, signs payments, checks both signatures and updates a single-process unspent output set.
- `payments.test.mjs` exercises valid transfers, unauthorized signatures, changed transaction fields, network separation, conservation of value, duplicate spends and recovery.
- `demo.mjs` runs one payment and prints only public results.

Addresses are lowercase hex commitments to a fixed protocol tag, the 32-byte x-only Schnorr public key and the 1,334-byte DER SubjectPublicKeyInfo for ML-DSA-44. The validator takes the previous amount and address from its own ledger. The signed digest binds the network, previous transaction ID, output index, previous amount and address, destination, amount and fee. All integers use unsigned big-endian encoding. Each transaction has one input, a recipient output at index 0 and optional change at index 1. Fees leave this model. The two signatures alone occupy 64 and 2,420 bytes, excluding both public keys and transaction data.

## Scope

All balances exist in memory and disappear at exit. This is a signing and validation prototype for review, with its own transaction format. Bitcoin mainnet integration, peer consensus, durable storage, encrypted wallet backups and mobile clients are outside this demo. The recovery test copies plaintext secret bytes in memory. Private keys are never printed or written to disk by the example. Independent protocol and implementation review would be needed before using real assets.

## Dependencies and specifications

- BIP-340 Schnorr: https://bips.dev/340/
- FIPS 204 ML-DSA: https://csrc.nist.gov/pubs/fips/204/final
- Node.js crypto: https://nodejs.org/docs/latest-v24.x/api/crypto.html
- The unmodified TypeScript source for @noble/secp256k1 3.2.0 is bundled as `vendor/noble-secp256k1.ts` under the MIT license. The upstream Git blob is `84f5792773b045792c3605551a92c502438064c9`. See `vendor/LICENSE-noble.txt` and https://github.com/paulmillr/noble-secp256k1/tree/3.2.0.

## Web demo on port 3003

Run `node server.mjs` to serve the demo on all IPv4 interfaces. Open
`http://SERVER_IP:3003/` and select **Run test payment**. The response includes
a newly verified transaction ID and the amount received, change and fee.
Each request uses fresh test wallets and a disposable ledger. Use
`GET /healthz` for liveness. The form uses `POST /demo` with an empty body.

On a systemd-based Linux VPS, run the repository's `scripts/install-linux.sh --web`
as root to install the `ml-dsa-44-web.service` boot service on TCP port 3003.
The installer also allows 3003/tcp if UFW is active. The VPS provider controls
any additional external firewall. Check the service with
`systemctl status ml-dsa-44-web --no-pager`.
