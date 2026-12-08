import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encodeConstructorArgs } from '../scripts/deploy-wrapper.mjs';

test('wrapper deployment artifact + constructor encoding', () => {
  const artifact = JSON.parse(
    readFileSync(new URL('../contracts/artifacts/WrappedQDCY.json', import.meta.url), 'utf8')
  );
  assert.equal(artifact.contractName, 'WrappedQDCY');
  assert.ok(artifact.bytecode.startsWith('0x'));
  assert.ok(artifact.abi.some((e) => e.type === 'constructor'));
  assert.equal(artifact.constructorDefaults.symbol, 'wQDCY');
  assert.equal(artifact.constructorDefaults.maxInscriptionSupply, '21000000000');

  const encoded = encodeConstructorArgs(artifact.constructorDefaults);
  // head: offset(name)=160, offset(symbol)=160+64, owner, attester, cap
  assert.equal(encoded.slice(0, 64), (160).toString(16).padStart(64, '0'));
  assert.equal(encoded.slice(64, 128), (224).toString(16).padStart(64, '0'));
  assert.ok(encoded.includes('dAc3322Ad33dc5C6573005644A938041aa557dc2'.toLowerCase()));
  // name tail length + utf8
  assert.ok(encoded.includes(Buffer.from('Wrapped QDECAY', 'utf8').toString('hex')));
  assert.ok(encoded.includes(Buffer.from('wQDCY', 'utf8').toString('hex')));
});
