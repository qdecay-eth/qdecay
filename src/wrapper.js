// JS helpers for contracts/WrappedQDCY.sol: scaling, deposit ids,
// function selectors and ABI calldata encoding. 1 inscription unit =
// 10^18 wrapped token units (ERC20 decimals = 18).

import { keccak256Hex } from './keccak.js';

export const WRAPPER_DECIMALS = 18;
export const WRAPPER_SCALE = 10n ** 18n;

export function inscriptionToWrapped(amount) {
  return BigInt(amount) * WRAPPER_SCALE;
}

export function wrappedToInscription(tokenAmount) {
  const value = BigInt(tokenAmount);
  if (value % WRAPPER_SCALE !== 0n) {
    throw new Error('wrapped amount is not a whole number of inscription units');
  }
  return value / WRAPPER_SCALE;
}

/** bytes32 deposit id used by the wrapper: keccak256(utf8(depositId)). */
export function depositIdHash(depositId) {
  return keccak256Hex(String(depositId));
}

export function functionSelector(signature) {
  return keccak256Hex(signature).slice(0, 10);
}

function word(value) {
  const hex = BigInt(value).toString(16);
  if (hex.length > 64) throw new Error('value exceeds uint256');
  return hex.padStart(64, '0');
}

function addressWord(address) {
  const body = String(address).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(body)) throw new Error(`invalid address: ${address}`);
  return body.padStart(64, '0');
}

function bytes32Word(value) {
  const body = String(value).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{64}$/.test(body)) throw new Error(`invalid bytes32: ${value}`);
  return body;
}

export const WRAPPER_SIGNATURES = Object.freeze({
  totalSupply: 'totalSupply()',
  balanceOf: 'balanceOf(address)',
  transfer: 'transfer(address,uint256)',
  approve: 'approve(address,uint256)',
  mintForDeposit: 'mintForDeposit(bytes32,address,uint256)',
  burnToRedeem: 'burnToRedeem(uint256,address)',
  processedDeposits: 'processedDeposits(bytes32)',
});

export function encodeTotalSupplyCall() {
  return functionSelector(WRAPPER_SIGNATURES.totalSupply);
}

export function encodeBalanceOfCall(address) {
  return functionSelector(WRAPPER_SIGNATURES.balanceOf) + addressWord(address);
}

export function encodeMintForDepositCall(depositId, recipient, inscriptionAmount) {
  return (
    functionSelector(WRAPPER_SIGNATURES.mintForDeposit) +
    bytes32Word(depositIdHash(depositId)) +
    addressWord(recipient) +
    word(inscriptionAmount)
  );
}

export function encodeBurnToRedeemCall(tokenAmount, inscriptionRecipient) {
  return (
    functionSelector(WRAPPER_SIGNATURES.burnToRedeem) +
    word(tokenAmount) +
    addressWord(inscriptionRecipient)
  );
}

export function encodeProcessedDepositCall(depositId) {
  return (
    functionSelector(WRAPPER_SIGNATURES.processedDeposits) +
    bytes32Word(depositIdHash(depositId))
  );
}

/** Decode a uint256 eth_call result (0x-prefixed 32-byte hex). */
export function decodeUint256(hex) {
  if (typeof hex !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`invalid uint256 result: ${hex}`);
  }
  return BigInt(hex);
}
