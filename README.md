# QDECAY (QDCY)

QDECAY is an Ethereum **inscription mining token**: QDCY itself has **no ERC-20
contract**. Deploy, mint, and transfer are 0-value self-transfers whose calldata
is a `data:,` JSON inscription. Minting requires proof-of-work bound to the
miner, an anchor block, and the transaction nonce. Balances exist only in the
indexer, which scans chain transactions, validates inscriptions and proofs,
and serves an API + dashboard.

Zero dependencies. Node.js >= 24 (plain ESM JavaScript). Live sends require an
explicit `--broadcast` flag.

- Genesis block: `26588007`
- Genesis transaction: `0xdb956eec72015f4b7e6841e5130daf8a00b57fce1ba63afb5eb7155f52d12997`
- wQDCY wrapper: `0xde667d41e83b395a29c305260abd28b7cd42db6d`
- Website: https://qdecay.com

Default token: **QDCY**, max supply 21,000,000,000, per-mint 50,000 or
100,000. 0% developer reserve, no premine: 100% mined. Minting opened
1 hour after genesis; unminted quota decays 21,000,000/hour
starting 2 hours after genesis. Tiered burn: network rate above
200/300/400/500 lots/hour burns extra 20k/30k/50k/80k quota per
100k lot, following the rolling rate up and down. Above 1,600
lots/hour each epoch also burns 5% and up, max 60% of remaining quota.
Difficulty rises with minted progress (135,000 → 200,000 ppm):
~30s/lot on GPU at start, slower later. Market opens after minting
completes (2% buy / 2% sell fee). Default proof type:
**quantum** — a classical CPU simulation of a 14-qubit interference circuit
(see below). A SHA-256 proof type is also available.

## Protocol spec

### Inscription format

Every operation is a transaction with `to == from`, `value == 0`, and calldata
equal to the UTF-8 bytes of `data:,` followed by compact JSON:

```json
{"p":"qdecay","op":"deploy","tick":"QDCY","max":"21000000000","lim":"100000","proof":"quantum","drift":32,"delay":5,"subs":128,"ppm":135000,"ppmCurve":65000,"decay":"21000000","decayDelay":7200,"mintDelay":3600,"epoch":30,"target":20,"window":10,"ppmMin":135000,"ppmMax":225000,"fomoRate":200,"fomoCap":800,"burnRate":1600,"burnBase":500,"burnSlope":1700,"burnCap":6000}
{"p":"qdecay","op":"mint","tick":"QDCY","amt":"100000","anchor":123456,"ah":"0x<anchor block hash>","qn":[101,202,"...128 nonces total..."],"pf":"quantum"}
{"p":"qdecay","op":"transfer","tick":"QDCY","amt":"500","to":"0xRecipientAddress"}
{"p":"qdecay","op":"split","tick":"QDCY","amts":["10000","20000","70000"]}
{"p":"qdecay","op":"merge","tick":"QDCY","ids":["tr_<64 hex>","tr_<64 hex>"]}
{"p":"qdecay","op":"transfer-tranche","tick":"QDCY","id":"tr_<64 hex>","to":"0xRecipientAddress"}
{"p":"qdecay","op":"deposit","tick":"QDCY","amt":"5000","to":"0xCustodyAddress","dep":"deposit-id-1"}
{"p":"qdecay","op":"deposit","tick":"QDCY","tranche":"tr_<64 hex>","to":"0xCustodyAddress","dep":"deposit-id-2"}
{"p":"qdecay","op":"redeem-release","tick":"QDCY","dep":"deposit-id-1","rid":"redeem-1","to":"0xRecipientAddress"}
{"p":"qdecay","op":"checkpoint","tick":"QDCY","height":123456,"root":"0x<state root>"}
{"p":"qdecay","op":"list","tick":"QDCY","amt":"100000","price":"2000000000000000","to":"0xMarketCustodyAddress"}
{"p":"qdecay","op":"list","tick":"QDCY","tranche":"tr_<64 hex>","price":"500000000000000","to":"0xMarketCustodyAddress","exp":123999}
{"p":"qdecay","op":"cancel-list","tick":"QDCY","listing":"lst_<64 hex>"}
{"p":"qdecay","op":"buy","tick":"QDCY","listing":"lst_<64 hex>","pay":"0x<payment tx hash>"}
```

A SHA-256 deploy instead carries `"proof":"sha256","bits":16,"curve":4`
(legacy deploys without a `proof` field are treated as sha256).

- `p` — protocol id, always `qdecay`.
- `tick` — 2–12 chars, `A-Z0-9`. **Genesis pinning:** `QDCY` can
  only be deployed by the official deployer
  `0xdAc3322Ad33dc5C6573005644A938041aa557dc2` carrying exactly the genesis
  parameters in the deploy example above; indexers reject any other QDCY
  deploy (squatting / re-parameterization / zero difficulty). Deploy
  parameters are strictly range-checked (no zero difficulty, base ppm
  inside `[ppmMin, ppmMax]`, unknown fields rejected). Pinning is
  configurable for testing via `IndexerState({ genesisPins })`,
  `QDECAY_OFFICIAL_DEPLOYER`, or `QDECAY_DISABLE_GENESIS_PINNING=1`
  (test only — never disable on mainnet). Unpinned tickers remain
  permissionless, first valid deploy wins.
- `max` / `lim` — max supply / per-mint limit, decimal strings.
- `proof` — proof type: `quantum` (default) or `sha256`.
- `ppm` / `ppmCurve` — quantum difficulty: base peak-probability threshold
  per sub-proof in parts per million, plus extra ppm added by the supply
  curve at 100% minted.
- `bits` / `curve` — sha256 difficulty: base leading zero bits per
  sub-proof, plus extra bits added by the supply curve at 100% minted.
- `pf` — optional proof type declared on a mint; the indexer rejects it if
  it does not match the token's proof type.
- `drift` — an anchor block stays valid for this many blocks.
- `delay` — an anchor must be at least this many blocks old when minted.
- `subs` — number of sub-proofs required per mint.
- `anchor` / `ah` — anchor block height and its hash.
- `qn` — the sub-proof nonces, exactly `subs` distinct values.
- `decay` — unminted quota destroyed per hour (decimal string). Optional;
  legacy deploys without it have no decay.
- `epoch` / `target` / `window` — dynamic-difficulty epoch length in
  blocks, target lots per epoch, and rolling window length in epochs.
  Optional; legacy deploys have no dynamic adjustment (or window = 1).
- `ppmMin` / `ppmMax` — bounds for the required quantum ppm after dynamic
  adjustment.
- `fomoRate` / `fomoCap` — FOMO activity-decay threshold (lots/hour) and
  alpha cap x1000. Optional; legacy deploys without them never
  activity-decay.
- `burnRate` / `burnBase` / `burnSlope` / `burnCap` — extreme-FOMO epoch
  quota burn threshold (lots/hour) and basis-point curve. Optional;
  legacy deploys without them never epoch-burn.
- `amts` — split: tranche amounts (1–100 positive integers, sum debited
  from the sender's fungible balance). Tranche ids are deterministic:
  `tr_` + sha256(`qdecay:tranche|<chainId>|<tick>|<split tx hash
  lowercase>|<index>`).
- `ids` / `id` — merge / transfer-tranche: owned tranche ids.
- `dep` — deposit: unique deposit id (1–64 chars, `[A-Za-z0-9_-]`),
  exactly one of `amt` (fungible balance) or `tranche` funds it, `to` is
  the bridge custody address. Deposited assets are **locked**:
  locked custody balance/tranches cannot be transferred, split, merged,
  or re-deposited, and custody cannot deposit to itself.
- `rid` — redeem-release: unique redeem id consumed forever; only the
  custody address can release a locked deposit, exactly once.
- `height` / `root` — checkpoint: block height and claimed state root
  (see Indexer credibility).
- `price` / `listing` / `pay` / `exp` — custodial market (see below):
  total ETH price in wei, deterministic listing id
  (`lst_` + sha256(`qdecay:listing|<chainId>|<tick>|<list tx hash>`)),
  ETH payment tx hash, optional expiry block.

### Proof of work

Both proof types bind chain, token, amount, miner address, anchor height +
hash, transaction nonce, sub-proof index, and qnonce into a preimage, so a
proof cannot be replayed by another miner, on another anchor, for another
amount, or in a second transaction. A mint needs `subs` valid sub-proofs,
one per index `0..subs-1`, with distinct qnonces.

#### Quantum proof (default)

> **Honesty note:** this is a *classical simulation* of quantum interference
> mathematics running on a CPU. No quantum hardware is involved, and there
> is no quantum speedup or quantum security. The work is searching qnonces
> until a simulated circuit's detector distribution is concentrated enough;
> verification re-runs the same simulation.

For sub-proof index `i` and qnonce `q`, the seed string is:

```
qdecay:q2|<chainId>|<tick>|<amt>|<miner lowercase>|<anchor>|<anchorHash lowercase>|<txNonce>|<i>|<q>
```

The seed (SHA-256, then an sfc32 PRNG) deterministically defines a circuit
over a simulated 14-qubit state vector (16,384 complex amplitudes):

1. `Ry` rotation on every qubit, angles uniform in `[0, pi]`.
2. Entangling CZ ring over edges `q -> q+1 (mod 14)`.
3. Fused `Rz` (angles uniform in `[0, 2pi]`) + `Ry` layer on every qubit.
4. Entangling CZ ring over edges `q -> q+2 (mod 14)`.
5. Final `Ry` layer on every qubit.

Detector probabilities are the basis-state probabilities `|amplitude|^2`.
The score is the **peak** (maximum) detector probability in parts per
million. A sub-proof is valid when `peakPpm >= thresholdPpm`.

**Determinism.** The evaluator is integer fixed-point only:
amplitudes are Int32 scaled by 2^24, gate coefficients come from an
integer CORDIC rotation with embedded constants, gate updates truncate
toward zero, and `peakPpm` is exact integer arithmetic. No
`Math.sin/cos` or other libm functions are used, so every conforming
implementation derives the identical peak ppm for the same seed.
Consensus vectors (chainId 1, tick QDCY, amt 100000, miner
`0x7e5f...95bdf`, anchor 100, anchorHash `0x1111...`, txNonce 0,
subIndex 0, qnonces 0–4): peaks `[16159, 11787, 5861, 13853, 12471]`
(asserted in `test/quantum.test.js`). A
10,000-sample resample of the fixed-point evaluator gave mean peak
10,954 ppm (float version: 10,970) with tail counts consistent with the
table below, so difficulty calibration is unchanged. CPU verification
is slower than the old float evaluator (~233 eval/s single-thread on
the dev VM; 128 sub-proofs ≈ 0.55s per mint verification).

Measured on this implementation (300,000-sample distribution): mean peak
≈ 10,970 ppm, max observed 176,442 ppm; expected tries per sub-proof
≈ 76 at 39,000 ppm, ≈ 694 at 65,000 ppm, ≈ 5,172 at 100,000 ppm,
≈ 17,647 at 120,000 ppm (17 events), ≈ 30,000 at 130,000 ppm (10 events),
≈ 60,000 at 150,000 ppm (5 events). The tail is roughly exponential in
ppm (weighted fit slope ≈ 5.9e-5 ln-tries/ppm above 65,000 ppm, flattening
at higher thresholds), so raising ppm alone to reach GPU-scale work would
push the threshold into a barely-sampled tail. Instead the default uses
**128 sub-proofs at 135,000 ppm**: ≈ 36,000 expected tries per sub-proof
(interpolated; tail-fit variants give 40,000–45,000), i.e. ≈ 4.6M expected
evaluations per mint — about **30 seconds on an GPU miner
at ~150,000 eval/s**, with only ~9% relative standard deviation because
the work is spread over 128 sub-proofs. On one CPU thread of the dev VM
(≈ 233 eval/s fixed-point) the same mint takes ≈ 5.5 hours; this difficulty is
deliberately GPU-calibrated and CPU mining is not competitive. Indexer
verification re-runs 128 simulations per mint (≈ 0.55s CPU at that rate);
the mint inscription carries 128 nonces (~0.9 KB calldata). Workers **shard sub-proof indices** and the parent merges partial
results; the CLI miner refreshes tip/difficulty/maxMintAmount
during the search, aborts and restarts before the anchor expires, binds
the exact pending tx nonce into the proof and rechecks it before
broadcast, and mines `maxMintAmount` instead of always the full lot.

#### SHA-256 proof

For sub-proof index `i` and nonce `q`, the preimage is:

```
qdecay:v1|<chainId>|<tick>|<amt>|<miner lowercase>|<anchor>|<anchorHash lowercase>|<txNonce>|<i>|<q>
```

The sub-proof is valid when `SHA-256(preimage)` has at least `bits` leading
zero bits. Expected hashes per sub-proof ≈ `2^bits`; per mint ≈
`subs * 2^bits` (≈ 262k hashes per lot at the 16-bit default).

### Difficulty curve

Difficulty rises as supply is minted, quadratically (gentle early, steep
near exhaustion):

```
quantum: ppm(minted)  = basePpm  + floor(ppmCurve * (minted / max)^2)
sha256:  bits(minted) = baseBits + floor(curve    * (minted / max)^2)
```

Defaults: quantum 135,000 ppm at 0%, 151,250 at 50%, 200,000 at 100%
(before dynamic adjustment); sha256 16 bits at 0%, 17 at 50%, 20 at 100%.

### Decay of unminted quota (time + FOMO activity + epoch burn)

Unminted quota is removed by three mechanisms:
`minted + timeDecayed + activityDecayed + epochBurned + remaining ==
maxSupply` at all times.

**1. Time decay.** Mining opens 1 hour after genesis (`mintDelay: 3600`).
Time decay starts 2 hours after genesis (`decayDelay: 7200`) and is linear
from that point:

```
rawTimeDecayed = floor(max(0, ts - deployTs - decayDelay) * decayPerHour / 3600)
```

Defaults: 21,000,000,000 max, 100,000 per lot (210,000 lots), decay
21,000,000/hour (210 lots/hour), longest possible window 1,000 hours
(≈ 41.7 days).

**2. FOMO activity decay.** Let `R` be the rolling mint rate: lots minted
in the previous `window` completed epochs (default 10 epochs of 30 blocks
≈ 1 hour; the current epoch never counts toward its own rate, and the
denominator is the full window length even in early epochs, so a
first-epoch burst is measured as lots in the trailing hour, not
annualized from 6 minutes):

```
R = windowLots * 300 / (epochBlocks * windowEpochs)   // lots/hour
R <= 200: alpha = 0
R >  200: alpha = 0.2
R >  300: alpha = 0.3
R >  400: alpha = 0.5
R >  500: alpha = 0.8
activityDecay(mint) = floor(amt * alphaMilli / 1000)
```

The tier follows the rolling rate up and down: a 100,000 mint burns an
extra 20,000 / 30,000 / 50,000 / 80,000 quota at the four tiers above.

**3. Extreme-FOMO epoch quota burn.** When `R > burnRate` (1,600
lots/hour), the first applied block of each epoch burns `p%` of the
remaining quota, once per epoch:

```
pBps = min(burnCap, burnBase + floor(burnSlope * log2(R / burnRate)))
     = min(6000, 500 + floor(1700 * log2(R / 1600)))   // defaults
epochBurn = floor(remaining * pBps / 10000)
```

i.e. ~5% of remaining per epoch just above 1,600 lots/hour, 22% at 3,200,
39% at 6,400, 56% at 12,800, 60% cap from ~15,000 lots/hour. The burn is
applied before that epoch's transactions, using the remaining quota
(minted, time decay at that block's timestamp, prior activity/epoch
burns) at that moment. Journal snapshots make burns roll back and replay
deterministically.

Epoch-burn log2 computations use deterministic integer fixed-point
(`log2Fixed(n) = floor(log2(n) * 65536)`), so independent indexers derive
identical burn values from the same epoch mint history. A mint is valid only if
`amt + floor(amt * alphaMilli / 1000) <= remaining` at its block; near
exhaustion the final partial mint is the largest amount satisfying that
(the API reports `maxMintAmount`), stranding at most a few integer units.


### Dynamic difficulty

On top of the supply curve, the required quantum ppm adjusts every epoch
(default 30 blocks ≈ 6 minutes on Ethereum) based on a rolling window of
the previous 10 epochs (≈ 1 hour) versus the target mint rate (default
20 lots/epoch = 200 lots/hour). For a mint in block `B`:

```
epoch        = floor((B - deployBlock) / epochBlocks)
windowLots   = lots minted in epochs [epoch-window, epoch-1]
windowTarget = targetLots * min(window, epoch)   (epoch 0: no adjustment)
adj          = clamp(floor(8000 * log2((windowLots + 1) / (windowTarget + 1))),
                     0, +24000)
requiredPpm  = clamp(curvePpm(mintedBefore) + adj, ppmMin, ppmMax)
```

Defaults: `ppmMin` 135,000 (= base; difficulty never eases below the
supply curve), `ppmMax` 225,000. Doubling the window target rate adds
≈ +8,000 ppm; the +24,000 cap multiplies expected work by roughly
2.8x on the measured tail table (tail-fit variants: up to ~4x), i.e.
~30s/lot at base becomes roughly 85–160s/lot for a GPU miner
when crowded, with the supply curve adding more late in the mint
(curve reaches 200,000 ppm at 100% minted). Short epochs matter: with hundreds of
such GPUs the first epoch is the only unadjusted one — 300 machines mint
≈ 3,600 lots in the first ~6 minutes (not ~36,000 over an unadjusted
hour), and the adjustment caps from epoch 1. The `log2` is
computed with deterministic integer fixed-point arithmetic (`log2Fixed`,
floor of `log2(n) * 65536`) so independent indexers derive the identical
threshold. Validation uses the epoch of the mint block; the miner CLI
reads the current required ppm (plus curve/adjustment/epoch/window) from
the indexer API summary, and offline mining accepts `--ppm`/`--subs`
overrides.

### Drift and delay

A mint transaction in block `B` referencing anchor block `A` is valid only if:

```
delay <= B - A <= drift
```

and `ah` equals the canonical hash of block `A`. Delay prevents mining on a
block you just saw (and grinding its hash); drift bounds how long a found
proof stays usable. Defaults: delay 5, drift 32 blocks.

### Indexer validation rules

The indexer scans blocks in order and applies a transaction only if:

1. `to == from` and `value == 0`, calldata parses as a QDECAY inscription.
2. Deploy: ticker not already deployed; strict parameter bounds; QDCY genesis pinning (official deployer + exact genesis parameters).
3. Mint: token deployed; `amt` is half lot (`lim/2` = 50,000) or full
   lot (`lim` = 100,000) only, except the final partial mint below half
   lot when remaining quota is under half a lot. Epoch/FOMO/dynamic-
   difficulty metering is in milli-lots (half lot = 500, full = 1000),
   so a 50,000 mint counts as 0.5 lot;
   `amt + floor(amt * alphaMilli / 1000) <= remaining` quota at the mint
   block (after that epoch's quota burn, if any); anchor age within
   `[delay, drift]`; anchor hash matches the canonical block; exactly
   `subs` distinct nonces; proof valid at the required ppm for the supply
   minted *before* this mint and the mint block's epoch; proof not seen
   before (replay set).
4. Transfer: token deployed; sender *available* (unlocked) fungible balance `>= amt`.
5. Split: sum of `amts` <= sender fungible balance; tranche ids derived
   from the split tx hash must not already exist.
6. Merge / transfer-tranche: every tranche exists and is owned by the
   sender (merged tranches are destroyed; double-spend is rejected).
7. Deposit: deposit id unused; sender != custody; funding source moves
   to custody and is locked (fungible locked-balance tracking / tranche
   `lockedByDeposit`), bound to chainId/ticker/txHash/asset/amount.
   Redeem-release: only custody, deposit still locked, redeem id unused;
   releases the asset exactly once.
8. Checkpoint: token deployed; `height` not in the future. The indexer
   records the claimed root, its own computed root at that height, and
   whether they match (a mismatch is recorded, not silently accepted).

### Indexer credibility

- **Block journal + reorg rollback.** Every applied block is journaled
  with its hash, parent hash, timestamp, transactions, and a pre-block
  state snapshot (default depth 128 blocks). On a parent-hash mismatch the
  indexer rolls back to the common ancestor and re-applies canonical
  blocks. A configurable confirmation lag (`--confirmations N` /
  `QDECAY_CONFIRMATIONS`) keeps the indexed tip behind the chain tip.
  Reorgs deeper than the journal are an explicit error, not silent
  corruption.
- **State root checkpoints.** For each token and applied block height the
  indexer computes a SHA-256 root over a canonical serialization
  (`qdecay-state-v3`: chain id, tick, height, block hash, timestamp,
  token parameters including FOMO/burn fields, deployer/deployTx,
  minted/mintCount, epochMints, lastBurnEpoch/lastEpochBurn,
  minted/timeDecayed/activityDecayed/epochBurned/remaining, balances and
  locked balances sorted by address, tranches (incl. lock state) and
  deposits (incl. status/redeem fields) sorted by id, seenProofs count +
  SHA-256 of the sorted set, redeem ids, checkpoint records, wrapped
  supply attestation, and recent block hashes/times — every field that
  can influence a future state transition; JSON array encoding). `GET /api/checkpoint`
  serves the current or historical root; a `checkpoint` inscription anchors
  a claimed root on-chain and the indexer records match/mismatch against
  its computed root at the referenced height. `GET /api/checkpoints` lists
  recorded verdicts.
- **Replay verification.** `node src/cli.js verify --data-file <state.json>`
  re-applies the journal from its oldest snapshot and compares the
  resulting root with the live state, printing status and coverage range
  and exiting non-zero on mismatch or when the journal is empty
  (`unverified`, never a vacuous MATCH). `node src/cli.js rebuild
  --from-block <deployBlock> [--to-block N] [--data-file <state.json>]`
  rebuilds state from chain data starting at the deploy block and compares
  roots with the live state.

Anything else is rejected and does not change balances. Rejected inscriptions
still cost their sender gas — that is the spam filter.

### Split, merge, and liquidity bridge

Fungible balances can be split into tranches (deterministic ids, see
above), transferred as whole tranches, and merged back. Splitting is how
a 100,000 lot becomes tradeable/depositable pieces of any size; tranche
ownership is indexer state and double-spends are rejected.

**Bridge/wrapping/liquidity are currently closed.** The indexer rejects
`deposit` inscriptions unless the operator explicitly starts it with
`QDECAY_BRIDGE_OPEN=1` (default closed; `/api/config` exposes
`bridgeOpen`). Sequence: genesis -> mint (transfer/split/merge
only) -> mint complete -> website built-in market opens -> bridge and
liquidity later, only by a separate decision. Opening the market does
not open the bridge. The flow below describes the later bridge phase.
Because the gate is operator configuration rather than an on-chain
inscription, root-comparing indexers/rebuilds must use the same
bridge-open setting for the period being replayed.

Native inscription balances cannot enter Uniswap directly. Liquidity uses
an ERC20 wrapper (`contracts/WrappedQDCY.sol`, decimals 18,
**1 inscription unit = 10^18 wrapped token units**):

1. **Deposit.** Split if needed, then send a `deposit` inscription moving
   fungible amount or a tranche to the bridge custody address with a
   unique deposit id. Wait for confirmations; the indexer records the
   deposit (`GET /api/deposits`).
2. **Wrap.** The attester (intended to be a multisig) verifies the
   deposit in the indexer and calls
   `mintForDeposit(keccak256(depositId), recipient, inscriptionAmount)`.
   Each deposit id can mint once; total supply is capped.
3. **Add liquidity.** Approve the Uniswap router and add
   wrapped-token/ETH liquidity as usual. There is no team allocation in
   this design, so initial liquidity must come from miners/holders
   voluntarily wrapping and LP-ing (or a public community LP raise);
   price discovery before that is OTC/marketplace only.
4. **Redeem.** `burnToRedeem(tokenAmount, inscriptionRecipient)` burns
   whole inscription units (multiples of 10^18) and emits `Redeem`; the
   bridge operator then transfers that inscription amount from custody to
   the recipient. Fractional wrapped dust below one inscription unit
   cannot redeem directly — aggregate or sell it first.

**Proof of reserves.** The official reserve figure is read by the server
itself from the wrapper contract: `GET /api/reserve?tick=QDCY&custody=0x...`
with the indexer configured with RPC + wrapper address verifies chainId,
checks contract code exists, and reads `totalSupply()` pinned to a block
height, returning `source: "onchain"`, `official: true`, chainId, wrapper
and block height alongside custody holdings, `fullyBacked`/`surplus`,
deposits, indexer height and state root. A caller-supplied
`wrappedSupply` is only ever returned as a separate manual/unverified
calculation and never sets the official `fullyBacked`; without RPC/wrapper
configuration the endpoint reports `source: "unverified"` and
`fullyBacked: null`. Publish custody/wrapper addresses and run this check
continuously; anyone can re-index and verify custody balance and deposits.

**Trust assumptions.** The wrapper contract cannot verify the inscription
ledger. Custody keys can steal deposited inscription value, and a
malicious/compromised attester can mint unbacked wrapped tokens up to the
cap. Mitigations are operational: multisig custody + attester, supply
cap, pause, public reserve checks, and keeping the native inscription
market usable without the bridge. Note pause halts bridge mint/redeem only — ERC20 transfers still work while paused.


### Custodial market

**The market stays closed until minting is fully complete** (remaining
quota = 0): the indexer rejects `list`/`buy` inscriptions and market
settlement while remaining > 0 (cancelling a pre-existing listing stays
allowed), and `/api/config` + `/api/market/stats` expose `marketOpen` /
`marketClosedReason`. Transfers, split and merge work immediately after
minting, during the whole minting phase. The frontend Market tab shows
the closed state and auto-opens when remaining hits 0.

Listings escrow inscription value with a configured market custody address
(`QDECAY_MARKET_CUSTODY_ADDRESS`, separate from bridge custody; market is
disabled when unset):

1. **List.** Seller sends a `list` inscription locking a fungible amount
   or one tranche to market custody at a total ETH `price` (wei).
2. **Pay.** Buyer sends ETH to market custody with calldata
   `utf8("qdecay-market:<listingId>")`, binding the payment to one listing.
   The indexer records payments to custody from chain scanning.
3. **Settle.** Buyer sends a `buy` inscription referencing the payment tx
   hash (or the frontend calls `POST /api/market/settle`, which verifies
   the payment via RPC when not yet scanned). The indexer checks payment
   sender/recipient/amount/binding, consumes the payment exactly once,
   and releases the locked asset to the buyer. Settlement is idempotent
   for the same (listing, payment) pair; double-sell and payment replay
   across listings are rejected.
4. **Cancel.** Seller can cancel an active listing for a refund, unless a
   qualifying payment is already recorded (then the buyer must be able
   to settle).

API: `GET /api/market/listings` (status/seller/sort/pagination),
`GET /api/market/stats` (floor, volume, listed, sales),
`GET /api/market/activity`, `POST /api/market/settle`,
`GET /api/config` (chain, wrapper, custodies, genesis state,
`bridgeOpen`, market status).

**Trust model (honest):** this is a custodial market, not an atomic
on-chain swap. Market custody holds listed inscription value and buyer
ETH; the custody operator owes sellers their ETH proceeds and must not
censor settlement. Use a multisig for market custody, keep it separate
from bridge custody (reserve accounting counts custody holdings), and
publish both addresses.

### Security notes

- **No contract means no on-chain enforcement.** Balances are whatever the
  indexer says. Wallets/exchanges will not recognize QDCY unless they run a
  compatible indexer. Whoever runs the canonical indexer is trusted for
  ordering and availability; the rules above are deterministic, so anyone can
  re-index from chain data and check.
- **Reorgs:** handled by journal rollback up to the journal depth
  (default 128 blocks) plus optional confirmation lag. Deeper reorgs raise
  an error and require resync. Journal snapshots are JSON-file storage;
  production still wants durable storage, backups, and monitoring.
- **Hot keys:** mining/transfer keys sit in `.env` in plaintext. Use a fresh
  dedicated wallet with only gas money. Never a main/cold wallet.
- **Fairness:** both proof types favor optimized/native/GPU miners over this
  Node implementation (the quantum simulation is dense linear algebra, very GPU-friendly). The quantum defaults are explicitly
  GPU-calibrated (~30s/lot on a GPU miner, ~113 min/lot on one
  dev-VM CPU thread); CPU miners are not competitive. Indexer verification
  costs 128 simulations per mint (~0.55s CPU), so a flood of mint
  transactions is also an indexer CPU load — rate-limit the API/scanner
  in production.
- **Quantum naming:** the quantum proof is classical simulation only. Do
  not market it as quantum-secured or quantum-accelerated.
- **Sybil/ordering:** first-come ordering is by block position. There is no
  MEV protection beyond anchor binding.

## Run it

Requires Node.js >= 24. No install step (zero dependencies).

```bash
cp .env.example .env   # set QDECAY_CHAIN_ID=1, RPC URL, and a dedicated hot-wallet key
```

Tests and self-check:

```bash
npm test               # parser, proofs, curves, decay, indexer and market tests: parser, both proofs, curves, decay/FOMO,
                       # dynamic difficulty, indexer, reorg, checkpoints,
                       # split/merge/deposit/reserve, wrapper encoding, signer
npm run selftest       # keccak + address vectors, sha256 + quantum proof checks
npm run simulate       # offline decay + dynamic-difficulty epoch simulation
```

Offline mining benchmark (no RPC, no key, no funds):

```bash
# WARNING: production defaults (135,000 ppm x 128 subs) take ~113 min on
# one CPU thread. Use low overrides for a quick benchmark:
node src/cli.js mine --offline --ppm 65000 --subs 4 --threads 1
node src/cli.js mine --offline --proof sha256 --bits 16 --subs 4 --threads 4
npm run mine:offline               # full production difficulty (slow on CPU)
```

GPU mining (native CUDA, for rented NVIDIA GPUs; see `gpu/cuda/README.md`):

```bash
cmake -S gpu/cuda -B gpu/cuda/build -DCMAKE_BUILD_TYPE=Release
cmake --build gpu/cuda/build -j
gpu/cuda/build/qdecay-gpu-miner --selftest      # consensus vectors, host+device
gpu/cuda/build/qdecay-gpu-miner --benchmark --evals 200000
node src/cli.js mine --gpu --amt 100000         # dry-run via CLI refresh loop
node src/cli.js mine --gpu --amt 100000 --broadcast
```

The CUDA miner shares one exact fixed-point core (`gpu/cuda/qdecay_quantum.h`)
with a g++ host-reference binary, so consensus vectors run anywhere
(`npm test` compiles and checks them when g++ is present). One thread
block cooperatively evaluates one candidate; the 128 KiB state lives in
a bounded global scratch batch (`--batch`, default 256 = 32 MiB).
Proofs are host-re-verified in the binary and again in JS
(`src/gpu-miner.js`) before the CLI sends anything; the binary holds no
keys. Use a dedicated hot wallet on rented machines. Browser mining
also includes a WebGPU engine (`public/gpu-miner.js`); every GPU-found
sub-proof is CPU re-verified.

Wallet and balances:

```bash
npm run wallet:new                 # prints a fresh hot wallet address + key
npm run balance -- 0xYourAddress
```

Mine against a live RPC anchor (dry-run finds a real proof, sends nothing):

```bash
node src/cli.js mine --count 1                 # dry-run
node src/cli.js mine --count 20 --threads 4 --max-gwei 30 --broadcast
```

Transfer, split/merge, bridge deposit, holders:

```bash
node src/cli.js transfer --to 0xRecipient --amt 500            # dry-run
node src/cli.js transfer --to 0xRecipient --amt 500 --broadcast
node src/cli.js split --amts 10000,20000,70000                 # dry-run
node src/cli.js split --amts 10000,20000,70000 --broadcast     # prints tranche ids
node src/cli.js tranches 0xYourAddress
node src/cli.js merge --ids tr_...,tr_... --broadcast
node src/cli.js transfer-tranche --id tr_... --to 0xRecipient --broadcast
node src/cli.js deposit --amt 5000 --custody 0xCustody --dep dep-1 --broadcast
node src/cli.js deposit --tranche tr_... --custody 0xCustody --dep dep-2 --broadcast
node src/cli.js reserve --custody 0xCustody --wrapper 0xWrapper
npm run holders
```

Indexer + API + dashboard:

```bash
npm run indexer                    # http://127.0.0.1:8787/
node src/cli.js indexer --port 8787 --start-block 26588007 --confirmations 12
```

Checkpoint + verify:

```bash
node src/cli.js checkpoint                       # dry-run: print root + inscription
node src/cli.js checkpoint --broadcast           # anchor the root on-chain
node src/cli.js verify --data-file ./data/indexer-state.json
```

API endpoints: `GET /api/overview`, `GET /api/tokens/:tick?offset=&limit=`,
`GET /api/address/:addr` (fungible/tranche/total balances, tranches,
deposits), `GET /api/tranches/:addr?tick=QDCY`,
`GET /api/deposits?tick=QDCY&address=0x...`,
`GET /api/reserve?tick=QDCY&custody=0x...` (official on-chain reserve; see above),
`GET /api/checkpoint?tick=QDCY&height=N`, `GET /api/checkpoints`. Token
summaries include `minted`, `timeDecayed`, `activityDecayed`,
`epochBurned`, `lastEpochBurned`, `currentEpochBurnBps`, `remaining`,
`maxMintAmount`, `rollingRateLotsPerHour`, `fomoAlpha`,
current required `ppm` with `curvePpm` /
`dynamicAdjustment` / `epoch` / `windowLots` / `windowTarget`. Set
`QDECAY_DATA_FILE` to persist indexer state (including the block
journal) as JSON between restarts.


## Frontend + market

Static frontend in `public/` (zero build step, no CDN): Terminal / Mine /
Market / Studio tabs, English / Chinese / Japanese / Korean language
selection, wallet connect via `window.ethereum`, and a browser miner using
Web Workers. Studio deposit/wrap/redeem controls stay disabled while
`/api/config` reports `bridgeOpen: false`; balances, tranches, split, merge
and transfer remain usable. `public/config.js` `apiBase` can point at a
remote indexer (its CORS allowlist must include the frontend origin).

Run locally (indexer serves API + frontend on one origin):

```bash
QDECAY_CHAIN_ID=1 QDECAY_RPC_URL=https://ethereum-rpc.publicnode.com \
QDECAY_WRAPPER_ADDRESS=0xde667d41e83b395a29c305260abd28b7cd42db6d \
QDECAY_START_BLOCK=26588007 npm run indexer
# open http://127.0.0.1:8787/
```

Deployment: host `public/` on any static host (GitHub/Cloudflare Pages)
and run the indexer API on a small always-on server (2C4G class) behind
HTTPS; set `apiBase`/`?api=` to the API origin and
`QDECAY_CORS_ORIGINS` to the frontend origin. Browser CPU mining is
~233 eval/s/core vs ~150,000 eval/s for a GPU miner —
the Mine tab is for participation/testing, not competitive at production
difficulty.

## Configuration

All via `.env` (see `.env.example`): `QDECAY_CHAIN_ID=1` for Ethereum mainnet, `QDECAY_RPC_URL`, `QDECAY_PRIVATE_KEY`,
`QDECAY_SERVER_URL`, `QDECAY_MAX_GWEI`, proof selection
`PROOF_TYPE=quantum|sha256` (default quantum; `QDECAY_PROOF_TYPE` also
accepted; legacy `PROOFMINT_*` env names still work as fallback), token parameters
`QDECAY_TICK/MAX/LIM/PPM/PPM_CURVE/BITS/CURVE/DRIFT/DELAY/SUBS`,
decay/dynamic-difficulty `QDECAY_DECAY_PER_HOUR/EPOCH_BLOCKS/
TARGET_LOTS/WINDOW_EPOCHS/PPM_MIN/PPM_MAX`, FOMO decay
`QDECAY_FOMO_RATE/FOMO_ALPHA_CAP_MILLI/FOMO_BURN_RATE/
FOMO_BURN_BASE_BPS/FOMO_BURN_SLOPE_BPS/FOMO_BURN_CAP_BPS`, bridge
`QDECAY_BRIDGE_OPEN` (default closed; only `=1` accepts deposits),
`QDECAY_CUSTODY_ADDRESS/WRAPPER_ADDRESS`, market
`QDECAY_MARKET_CUSTODY_ADDRESS`, and indexer
`QDECAY_PORT/START_BLOCK/CONFIRMATIONS/DATA_FILE`. The CLI `mine --proof`
flag overrides the env selection for offline benchmarks; live mining uses
the deployed token's proof type from the indexer when available.

## Deployment

- Genesis block: `26588007`
- Genesis transaction: `0xdb956eec72015f4b7e6841e5130daf8a00b57fce1ba63afb5eb7155f52d12997`
- wQDCY wrapper: `0xde667d41e83b395a29c305260abd28b7cd42db6d`
- Mining opened 1 hour after genesis; time decay started 2 hours after genesis.
- The built-in market opens after minting completes. Bridge/wrapping opens
  only by a separate later decision.

## Layout

```
src/protocol.js   inscription formats, difficulty curves, proof verify
src/quantum.js    14-qubit interference simulation proof (classical CPU)
src/miner.js      multi-thread proof search pool
src/gpu-miner.js  native CUDA miner bridge (spawn, JSON, JS re-verify)
gpu/cuda/         CUDA miner + g++ host reference (shared exact core)
src/worker.js     mining worker
src/evm.js        secp256k1, RFC6979 signing, RLP, EIP-1559 (node:crypto only)
src/keccak.js     Keccak-256 implementation
src/rpc.js        minimal JSON-RPC client
src/indexer.js    validation/accounting, journal/reorg, checkpoints, API
src/wrapper.js    wrapped-ERC20 scaling/selectors/ABI encoding helpers
src/relayer.js    redeem watcher state machine (idempotent release plans)
src/atomic-file.js atomic JSON persistence helper
scripts/deploy-wrapper.mjs  wrapper deployment (dry-run default, --broadcast to send)
contracts/artifacts/WrappedQDCY.json  compiled wrapper artifact + constructor defaults
contracts/WrappedQDCY.sol  ERC20 wrapper for liquidity
src/cli.js        command line interface
scripts/simulate.mjs  decay + dynamic-difficulty epoch simulation
public/           static frontend (index.html, app.js, styles.css,
                  config.js, quantum.js, miner-worker.js, gpu-miner.js)
test/             node:test suites
```
