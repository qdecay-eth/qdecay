import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_TOKEN,
  buildDeployInscription,
  buildMintInscription,
  buildTransferInscription,
  encodeInscription,
  inscriptionToCalldataHex,
  parseInscriptionText,
  parseInscriptionCalldata,
  difficultyBits,
  checkSubProof,
  verifyMintProof,
  leadingZeroBits,
} from '../src/protocol.js';

test('inscription encode/parse round-trip', () => {
  const deploy = buildDeployInscription();
  assert.deepEqual(parseInscriptionText(encodeInscription(deploy)), deploy);
  assert.deepEqual(parseInscriptionCalldata(inscriptionToCalldataHex(deploy)), deploy);

  const mint = buildMintInscription({
    tick: 'TEST',
    amt: '1000',
    anchor: 123,
    anchorHash: '0x' + 'ab'.repeat(32),
    qnonces: [1, 2, 3, 4],
  });
  assert.deepEqual(parseInscriptionText(encodeInscription(mint)), mint);

  const transfer = buildTransferInscription({
    tick: 'TEST',
    amt: '500',
    to: '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf',
  });
  assert.deepEqual(parseInscriptionText(encodeInscription(transfer)), transfer);
});

test('parser rejects malformed inscriptions', () => {
  assert.equal(parseInscriptionText('hello'), null);
  assert.equal(parseInscriptionText('data:,not json'), null);
  assert.equal(parseInscriptionText('data:,{"p":"other","op":"deploy","tick":"TEST"}'), null);
  assert.equal(
    parseInscriptionText('data:,{"p":"qdecay","op":"mint","tick":"TEST","amt":"0","anchor":1,"ah":"0x' + '11'.repeat(32) + '","qn":[1]}'),
    null
  );
  assert.equal(
    parseInscriptionText('data:,{"p":"qdecay","op":"mint","tick":"TEST","amt":"1000","anchor":1,"ah":"0x1234","qn":[1]}'),
    null
  );
  assert.equal(
    parseInscriptionText('data:,{"p":"qdecay","op":"transfer","tick":"TEST","amt":"5","to":"0x123"}'),
    null
  );
  assert.equal(parseInscriptionCalldata('0xzz'), null);
});

test('difficulty curve rises with minted supply', () => {
  const token = { ...DEFAULT_TOKEN };
  assert.equal(difficultyBits(0n, token), 16);
  assert.equal(difficultyBits(10500000000n, token), 17); // 50%: 16 + floor(4*0.25)
  assert.equal(difficultyBits(21000000000n, token), 20);
  let previous = 0;
  for (let pct = 0; pct <= 100; pct += 5) {
    const bits = difficultyBits((21000000000n * BigInt(pct)) / 100n, token);
    assert.ok(bits >= previous, 'monotonic');
    previous = bits;
  }
});

test('leading zero bits counting', () => {
  assert.equal(leadingZeroBits(Buffer.from([0xff])), 0);
  assert.equal(leadingZeroBits(Buffer.from([0x0f])), 4);
  assert.equal(leadingZeroBits(Buffer.from([0x00, 0x80])), 8);
  assert.equal(leadingZeroBits(Buffer.from([0x00, 0x01])), 15);
});

test('proof generate and verify at low difficulty', () => {
  const ctx = {
    chainId: 11155111,
    tick: 'TEST',
    amt: '1000',
    miner: '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf',
    anchor: 100,
    anchorHash: '0x' + '11'.repeat(32),
    txNonce: 0,
  };
  const bits = 8;
  const subs = 4;
  const qnonces = [];
  let candidate = 0;
  while (qnonces.length < subs) {
    if (checkSubProof(ctx, qnonces.length, candidate, bits)) qnonces.push(candidate);
    candidate++;
  }
  assert.equal(verifyMintProof(ctx, qnonces, bits, subs), true);
  // Bound to miner: same proof fails for another address.
  assert.equal(verifyMintProof({ ...ctx, miner: '0x0000000000000000000000000000000000000001' }, qnonces, bits, subs), false);
  // Wrong count / duplicates fail.
  assert.equal(verifyMintProof(ctx, qnonces.slice(0, 3), bits, subs), false);
  assert.equal(verifyMintProof(ctx, [qnonces[0], qnonces[0], qnonces[2], qnonces[3]], bits, subs), false);
});
