import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256, keccak256Hex } from '../src/keccak.js';
import {
  privateKeyToAddress,
  signHash,
  recoverAddress,
  rlpEncode,
  signEip1559Transaction,
} from '../src/evm.js';

// Throwaway test key only (private key = 1).
const TEST_KEY = '0x' + '0'.repeat(63) + '1';
const TEST_ADDRESS = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf';

test('keccak256 known vectors', () => {
  assert.equal(
    keccak256Hex(''),
    '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470'
  );
  assert.equal(
    keccak256Hex('abc'),
    '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45'
  );
});

test('address derivation against known vector', () => {
  assert.equal(privateKeyToAddress(TEST_KEY), TEST_ADDRESS);
});

test('sign and recover round-trip', () => {
  const hash = keccak256(Buffer.from('qdecay signer test'));
  const sig = signHash(hash, TEST_KEY);
  assert.equal(recoverAddress(hash, sig), TEST_ADDRESS);
});

test('rlp encoding basics', () => {
  assert.equal(rlpEncode(Buffer.alloc(0)).toString('hex'), '80');
  assert.equal(rlpEncode('dog').toString('hex'), '83646f67');
  assert.equal(rlpEncode(1024n).toString('hex'), '820400');
  assert.equal(rlpEncode([]).toString('hex'), 'c0');
});

test('eip-1559 signing produces typed transaction', () => {
  const signed = signEip1559Transaction(
    {
      chainId: 11155111,
      nonce: 0,
      maxPriorityFeePerGas: 1000000n,
      maxFeePerGas: 2000000000n,
      gasLimit: 30000,
      to: TEST_ADDRESS,
      value: 0n,
      dataHex: '0x646174613a2c7b7d',
    },
    TEST_KEY
  );
  assert.ok(signed.rawTransactionHex.startsWith('0x02'));
  assert.match(signed.txHash, /^0x[0-9a-f]{64}$/);
  const recovered = recoverAddress(
    Buffer.from(signed.signingHash.slice(2), 'hex'),
    signed.signature
  );
  assert.equal(recovered, TEST_ADDRESS);
});
