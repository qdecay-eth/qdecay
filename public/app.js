// QDECAY — Direction C Optical Interference Lithography Terminal (Step 5B — Final)
// Self-contained SPA: 60fps Optical Laser Wafer Engine embedded directly in app.js
// (zero extra static files required by indexer.js allowlist).
// Wallet transactions are ONLY sent from explicit user clicks.
import { expectedQuantumTriesPerSubProof } from './quantum.js';

const CFG = Object.assign(
  { apiBase: '', tick: 'QDCY', chainId: 1, wrapperAddress: '', explorerBase: 'https://etherscan.io' },
  window.QDECAY_CONFIG || {}
);
const params = new URLSearchParams(location.search);
const API_BASE = (params.get('api') ?? CFG.apiBase ?? '').replace(/\/$/, '');
const TICK = CFG.tick || 'QDCY';

const PROTOCOL_MAX_SUPPLY = 21_000_000_000; // 21B total initial quota
const BASE_HOURLY_DECAY = 21_000_000;       // 21M/hr base unminted decay
const GPU_4070_EVAL_PER_SEC = 150_000;      // RTX 4070 reference ~150k eval/s

const BOLT_SVG = `<svg class="btn-ico" viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M9.4 1.5L3.2 9h4.1l-.7 5.5L12.8 7H8.7l.7-5.5z"/></svg>`;
const LOCK_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const CHIP_SVG = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="0.8" fill="currentColor" opacity="0.35"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/></svg>`;

/* ---------------- i18n ---------------- */
const I18N = {
  en: {
    brandSub: 'quantum decay inscription terminal',
    tabOverview: 'Terminal', tabMine: 'Mine', tabMarket: 'Market', tabStudio: 'Studio',
    connect: 'Connect wallet',
    footerNote: 'QDCY is an inscription token: no ERC-20 contract for the base asset, balances are tracked by the verifiable indexer. Wrapped wQDCY is a separate ERC-20.',
    demoBanner: '',
    preGenesis: 'PRE-GENESIS — 0% developer reserve. 100% mined, no premine.',
    apiDown: 'Indexer API unreachable. Stats, market and balances cannot load. Retry, or explore with demo data.',
    retry: 'Retry', tryDemo: 'Demo Mode', loading: 'Loading…', noData: 'No data yet.', copy: 'Copy', copied: 'Copied',
    live: 'LIVE', preGenesisTag: 'PRE-GENESIS', exhaustedShort: 'COMPLETE',
    startMiningCta: 'Start Mining', auditLedgerCta: 'Verify Ledger',
    nextDecayIn: 'Next hourly decay', fomoBurnRate: 'FOMO Burn Rate',
    minted: 'Minted', maxSupply: 'Initial Cap', remaining: 'Remaining Mintable',
    decayedTotal: 'Decayed & Burned', timeDecay: 'Time Decay', activityDecay: 'FOMO Extra Decay',
    epochBurned: 'Epoch Quota Burned', estFinal: 'Decay Burn /h', holders: 'Holders',
    difficulty: 'Difficulty / Sub-proof', subProofs: 'Sub-proofs / Lot', perMint: 'Standard Lot',
    maxMintNow: 'Max Mint Now', rollingRate: 'Rolling Mint Rate', lotsPerHour: 'lots/h',
    fomoAlpha: 'FOMO Extra Burn', epochBurn: 'Epoch Burn', driftDelay: 'Anchor Drift / Delay',
    blocks: 'blocks', tip: 'Indexer Tip', chain: 'Chain', wrapper: 'wQDCY Reserve',
    supplyProgress: 'Supply progress', topHolders: 'Top Holders', rank: 'Rank', address: 'Address',
    balance: 'Balance', share: 'Share', exhausted: 'Minting exhausted — quota fully minted or decayed.',
    targetBand: '',
    rtx4070Est: 'GPU Est.', netSmooth: 'Smooth', netActive: 'Active', netCongested: 'Congested',
    // cockpit & FOMO simulator
    benchEyebrow: 'OPTICAL INTERFERENCE LITHOGRAPHY BENCH',
    benchTitle: 'Quantum Decay Wafer',
    subMatrixTitle: '128 SUB-PROOFS MATRIX',
    simEyebrow: 'DECAY',
    simTitle: 'FOMO Compression Engine',
    simLiveBadge: 'LIVE SYNC', simOverrideBadge: 'SIMULATING',
    simSliderLabel: 'Live FOMO heat (1× – 8×)',
    simHourlyBurn: 'Hourly Decay Burn', simFinalSupply: 'Decay Burn /h',
    simEtaFinish: 'Est. Exhaustion', simLaserMode: 'Optical Laser State',
    simReset: 'Reset Live',
    laserSmooth: 'EMERALD · STEADY', laserActive: 'AMBER · ACCELERATING', laserFomo: 'CRIMSON · MAX BURN',
    // chart
    chartTitle: 'Decay Telemetry',
    chartTabSupply: 'Supply Compression', chartTabBurn: 'FOMO Burn Speed', chartTabDiff: 'Dynamic Difficulty',
    chartMintLine: 'Minted Supply', chartCapLine: 'Effective Cap (Decaying)', chartHoverHint: 'Hover chart to inspect trajectory',
    // 7 mechanics
    mechSection: '7 Core Protocol Mechanics (Live Telemetry)',
    m1Title: '01 · Hourly Decay', m1Desc: 'Unminted quota decays 21M/hr baseline, starting 2 hours after deploy.',
    m2Title: '02 · FOMO Acceleration', m2Desc: 'Tiered burn by network rate: >200/300/400/500 lots/h burns extra 20k/30k/50k/80k quota per lot. Tier falls when rate falls.',
    m3Title: '03 · Dynamic Difficulty', m3Desc: 'Difficulty rises with minted progress: ~30s per lot on GPU at start, slower later.',
    m4Title: '04 · Split / Merge / Transfer', m4Desc: '100k per standard lot — split to arbitrary amounts, merge tranches, or transfer anytime.',
    m5Title: '05 · Post-Mint Market', m5Desc: 'Transfers active during mint; built-in orderbook unlocks at 100% to deter early flipping.',
    m6Title: '06 · Verifiable Ledger', m6Desc: 'Deterministic state root & replayable indexer — anyone can audit any address balance.',
    m7Title: '07 · wQDCY Reserve Ready', m7Desc: 'Mainnet wQDCY ERC-20 contract deployed; bridge & DEX liquidity stay closed for now.',
    openStudio: 'Open Studio →', openAudit: 'Audit Ledger →', openMarket: 'Inspect Market →',
    // audit drawer
    auditEyebrow: 'VERIFIABLE LEDGER', auditTitle: 'State Root & Balance Proof',
    auditStateTitle: 'Indexer Sync State', stateRoot: 'State Root',
    stateRootPending: 'Derived via deterministic replay at tip block',
    verifyAddrTitle: 'Verify Any Address Balance',
    verifyAddrPlaceholder: 'Paste any 0x… address to audit',
    verifyBtn: 'Verify', quickTopHolder: 'Top Holder #1', quickMyWallet: 'My Wallet',
    replayTitle: 'Independent Replay Verification',
    replayDesc: 'Reconstruct the exact QDCY ledger from chain blocks without trusting a central server:',
    // mine
    mineTitle: 'Browser Miner', mineTelemetry: 'Network & Wallet Telemetry', wallet: 'Wallet', notConnected: 'Not connected',
    ethBalance: 'ETH balance', qdcyBalance: 'QDCY (fungible / tranche / total)',
    amount: 'Amount', workers: 'Workers', startMining: 'Start mining', stop: 'Stop',
    sendMint: 'Send mint inscription', tries: 'Evaluations', found: 'Sub-proofs found',
    evalRate: 'Eval / s', bestPpm: 'Best peak', expectedWork: 'Expected work',
    cpuWarn: '',
    mineNotStarted: 'Minting has not started (genesis not deployed). The miner unlocks automatically after deploy.',
    connectFirst: 'Connect a wallet first — the proof is bound to your address and tx nonce.',
    wrongChain: 'Wallet is on a different chain than the indexer. Switch networks before mining or sending.',
    noWallet: 'No injected wallet found (window.ethereum). Install a wallet extension to mine or trade.',
    mining: 'Mining…', proofReady: 'Proof complete. Review and click send — the anchor expires soon.',
    anchorExpiresIn: 'anchor valid for ~{n} more blocks',
    mineSyncTitle: '128 Sub-Proofs Synchronizer',
    mineOscTitle: '14-Qubit Quantum Interference Oscilloscope',
    mineThreshold: 'Difficulty Threshold',
    mineLockedTag: 'PROOF LOCKED',
    mineScanningTag: 'SCANNING',
    mineIdleTag: 'STANDBY',
    mineInspectHint: 'Click or hover any lit die to inspect sub-proof qnonce & peak',
    mineDriftTitle: 'Anchor Drift Window',
    mineDriftIdle: 'Starts automatically when mining begins',
    mineDriftRemain: '{left} / {drift} blocks left (anchor #{anchor} · nonce {nonce})',
    mineLogTitle: 'Worker Event Stream',
    mineLogClear: 'Clear',
    mineQuickMax: 'MAX',
    mineDemoHint: 'Click Start Mining in Demo mode to watch live 128-slot matrix + oscilloscope threshold capture.',
    // market
    floor: 'Floor (total)', floorPer100k: 'Floor / 100k QDCY',
    volume: 'Volume', listed: 'Active listings', sales: 'Sales', listings: 'Orderbook (lowest unit price first)',
    listTitle: 'List QDCY for sale', listAmt: 'List Amount', useTranche: 'Whole tranche', useAmount: 'Fungible amount',
    priceEth: 'Total price (ETH)', expiryBlock: 'Expiry block (optional)', listBtn: 'Send list inscription',
    myListings: 'My listings', activity: 'Recent activity', buy: 'Buy', cancel: 'Cancel listing',
    seller: 'Seller', expires: 'expires block', per100k: 'per 100k', noListings: 'No active listings.',
    custodyMissing: 'Market custody address not configured by the indexer yet — listing/buying disabled.',
    marketClosed: 'Market unlocks automatically when remaining mintable quota reaches 0.',
    marketLockedTitle: 'Built-in Market Locked During Minting',
    marketLockedDesc: 'Transfers, splitting and merging work during minting; the built-in orderbook unlocks automatically once remaining quota reaches 0 to deter early flipping.',
    demoToggleLock: 'Preview Locked State', demoToggleOpen: 'Preview Open Market',
    buyConfirm: 'Buy {amt} QDCY for {price} ETH?\nStep 1: ETH payment to market custody.\nStep 2: buy inscription referencing the payment.',
    // studio
    tranches: 'My Tranches (UTXO Lots)', deposits: 'Deposits',
    reserve: 'Wrapper Reserve', fungible: 'Fungible', trancheBal: 'In Tranches', total: 'Total',
    split: 'Split into Tranches', splitAmts: 'Amounts (comma separated)',
    merge: 'Merge Selected', mergeCount: '{n} selected · {amt} QDCY',
    transfer: 'Transfer (Fungible)', transferTranche: 'Transfer Tranche', deposit: 'Wrap / Deposit to Custody (wQDCY)',
    to: 'Recipient', depId: 'Deposit ID', custody: 'Custody Address', send: 'Send Inscription',
    unlocked: 'Available', selectTranche: 'Select Tranche', reserveUnavailable: 'Reserve unavailable right now.',
    bridgeStandbyBadge: 'DEPLOYED · CLOSED', bridgeOpenBadge: 'ACTIVE',
    bridgeClosed: 'wQDCY ERC-20 contract is deployed on mainnet; wrapping & liquidity remain closed until launch. Native transfers, splits and merges are unaffected.',
    demoSent: 'Demo mode: inscription NOT sent. Payload:\n',
    sentTx: 'Transaction sent: ',
    rKey_tick: 'Token', rKey_custody: 'Custody Address', rKey_custodyBalance: 'Custody Fungible',
    rKey_custodyTrancheTotal: 'Custody Tranches', rKey_custodyTotal: 'Total Custody Backing',
    rKey_wrappedSupply: 'wQDCY Supply', rKey_fullyBacked: '100% Backed', rKey_surplus: 'Reserve Surplus',
    rKey_source: 'Data Source', rKey_official: 'Official Contract',
    slicerEyebrow: 'OPTICAL LASER TRANCHE SLICER',
    slicerTitle: '2.5D Laser Wafer Slicing Bench',
    slicerLotLabel: 'Base Lot',
    slicerPieces: 'Slices',
    slicerRatio: 'Primary Cut Ratio',
    slicerManualHint: 'Drag slider, click +/- or type arbitrary comma amounts — synced in real time.',
    slicerSendBtn: 'Fire Laser & Send Split Inscription',
    marketFieldTag: 'OPTICAL CONTAINMENT FORCEFIELD · ANTI-FLIPPING GUARD',
    marketGhostTag: 'SEALED ORDERBOOK PREVIEW · AUTO-UNLOCKS AT 100%',
    auditScanning: 'Replaying state root & verifying address balance…',
    auditVerified: 'VERIFIED ON INDEXER',
    auditQuickBtn: 'Audit',
    busEyebrow: 'OPTICAL PROTOCOL SIGNAL BUS · DECAY CIRCUIT',
    busTitle: '7 Core Mechanics Signal Topology',
    busRow1: 'SUPPLY DECAY MAINLINE',
    busRow2: 'LIQUIDITY · AUDIT · WRAPPER RAIL',
    busBridgeTag: 'LIVE BUS SYNC',
    distSpectrumTitle: 'Holder Concentration Spectrum',
    distTop5: 'Top 5 Share',
    distRest: 'Community Spread',
    instClusterTitle: 'Hardware Telemetry Instruments',
    instBurnTitle: 'Epoch Burn Pressure LED',
    instDriftTitle: 'Anchor Drift Block Ruler',
    instQuotaTitle: 'Remaining Quota Readout',
    instAnchorPt: 'Anchor',
    instTipPt: 'Chain Tip',
    instExpirePt: 'Expiry Wall',
    mktEyebrow: 'OPTICAL WAFER CLEARINGHOUSE · POST-MINT ORDERBOOK',
    mktTitle: 'Floor Depth Spectrometer & Clearing Desk',
    mktSpectroTitle: 'Active Ask Depth (ETH / 100k QDCY)',
    mktSpectroHint: 'Hover bar or cassette to cross-lock',
    mktSweepTitle: 'Floor Sweep Calculator',
    mktSweepLots: 'Sweep Depth',
    mktSweepEth: 'Total ETH Needed',
    mktSweepQdcy: 'QDCY Acquired',
    mktSweepAvg: 'Blended / 100k',
    mktSweepReset: 'Reset',
    mktFilterAll: 'ALL',
    mktFilterStd: 'STD 100K',
    mktFilterSplit: 'SPLIT',
    mktFilterWhale: 'WHALE 500K+',
    mktFilterTranche: 'TRANCHE',
    mktFloorTag: 'FLOOR',
    mktLaunchEyebrow: 'OPTICAL ASK LAUNCHPAD',
    mktPlaceIdle: 'Enter amount & ETH price to preview live orderbook rank',
    mktPlaceNewFloor: 'NEW FLOOR · RANK #1',
    mktPlaceRank: 'ORDERBOOK RANK #{rank}',
    mktQuickFloor: 'Match Floor',
    mktTapeEyebrow: 'OPTICAL EXECUTION TAPE',
    buyModalEyebrow: 'OPTICAL CUSTODY SETTLEMENT',
    buyModalTitle: '2-Step Atomic Clearing',
    buyStep1Title: 'ETH Custody Deposit',
    buyStep1Sub: 'Tagged qdecay-market payment',
    buyStep2Title: 'Buy Inscription',
    buyStep2Sub: 'On-chain lot delivery',
    buyConfirmBtn: 'Confirm & Execute Step 1/2',
    buyCancelBtn: 'Cancel',
    buyExecuting: 'Executing settlement…',
    buyDemoNote: 'Demo mode: previews 2-step optical settlement without broadcasting on-chain.',
  },
  zh: {
    brandSub: '量子衰减铭文终端',
    tabOverview: '总控终端', tabMine: '挖矿', tabMarket: '内置市场', tabStudio: '资产工作室',
    connect: '连接钱包',
    footerNote: 'QDCY 是纯铭文代币：基础资产无 ERC-20 合约，余额由可复验索引器记账；wQDCY 为独立预留的 ERC-20 包装合约。',
    demoBanner: '',
    preGenesis: '创世待部署 — 开发者0预留，100%靠挖矿获得，无预挖。',
    apiDown: '索引器 API 无法连接，实时统计、市场与余额加载失败。请点击重试。',
    retry: '重试', tryDemo: '', loading: '加载中…', noData: '暂无数据。', copy: '复制', copied: '已复制',
    live: '铸造中', preGenesisTag: '待创世部署', exhaustedShort: '铸造完成',
    startMiningCta: '立即挖矿', auditLedgerCta: '校验账本',
    nextDecayIn: '本小时衰减倒计时', fomoBurnRate: 'FOMO 燃速',
    minted: '已铸造', maxSupply: '额度', remaining: '剩余可挖额度',
    decayedTotal: '已衰减销毁', timeDecay: '时间衰减', activityDecay: 'FOMO 加速衰减',
    epochBurned: '纪元燃烧配额', estFinal: '衰减燃烧/时', holders: '持币地址',
    difficulty: '单子证明难度', subProofs: '子证明 / 张', perMint: '单张面额',
    maxMintNow: '当前单次上限', rollingRate: '滚动铸造速率', lotsPerHour: '张/小时',
    fomoAlpha: 'FOMO 额外燃速', epochBurn: '当前纪元燃烧', driftDelay: '锚点窗口 / 延迟',
    blocks: '区块', tip: '索引高度', chain: '链', wrapper: 'wQDCY 预留合约',
    supplyProgress: '供应进度', topHolders: '持仓地址排行', rank: '排名', address: '地址',
    balance: '余额', share: '占比', exhausted: '铸造已结束 — 剩余额度已全部铸完或衰减归零。',
    targetBand: 'FOMO 压缩目标区间：6 – 12 亿',
    rtx4070Est: 'GPU 单张预估', netSmooth: '平稳', netActive: '活跃', netCongested: '拥挤',
    // cockpit & FOMO simulator
    benchEyebrow: 'OPTICAL INTERFERENCE LITHOGRAPHY BENCH',
    benchTitle: '量子衰减光刻晶圆',
    subMatrixTitle: '128 子证明同步矩阵',
    simEyebrow: '衰减',
    simTitle: 'FOMO 燃速引擎',
    simLiveBadge: '实时联动', simOverrideBadge: '实时联动',
    simSliderLabel: '实时燃速 (1× – 8×)',
    simHourlyBurn: '当前每小时衰减', simFinalSupply: '衰减燃烧/时',
    simEtaFinish: '预计打完耗时', simLaserMode: '光学激光热阶',
    simReset: '还原实时',
    laserSmooth: '荧光绿 · 平稳刻蚀', laserActive: '琥珀金 · 加速衰减', laserFomo: '灼烧红 · 极限FOMO',
    // chart
    chartTitle: '衰减曲线',
    chartTabSupply: '衰减曲线', chartTabBurn: 'FOMO 燃速曲线', chartTabDiff: '动态难度曲线',
    chartMintLine: '累计已铸造', chartCapLine: '衰减后有效上限', chartHoverHint: '移动光标查看数据',
    // 7 mechanics
    mechSection: '七大核心机制（实时遥测）',
    m1Title: '01 · 衰减机制', m1Desc: '未挖额度每小时基础衰减 2,100 万，部署2小时后开始。',
    m2Title: '02 · FOMO 加速衰减', m2Desc: '阶梯燃烧：全网超200/300/400/500张/时，每挖1张额外烧2万/3万/5万/8万额度，速度降档位自动降。',
    m3Title: '03 · 动态难度', m3Desc: '人多自动升难度，GPU 平稳约 30 秒一张，拥挤时 1–3 分钟。',
    m4Title: '04 · 拆分 / 合并 / 转让', m4Desc: '10 万一张标准票据，可拆任意小额、多张合并或点对点自由转让。',
    m5Title: '05 · 市场后开', m5Desc: '铸造期间仅开放转账与拆合，100% 完成后自动解锁内置市场，防开局炒作。',
    m6Title: '06 · 可复验账本', m6Desc: '索引器状态根 + 区块回放重建，任何人均可独立核验任意地址余额。',
    m7Title: '07 · 包装预留 (wQDCY)', m7Desc: '主网 wQDCY 合约已部署完成，目前暂关闭，后续可开启 ERC20 与流动性。',
    openStudio: '资产工作室 →', openAudit: '账本验真 →', openMarket: '市场状态 →',
    // audit drawer
    auditEyebrow: '可复验账本 · VERIFIABLE LEDGER', auditTitle: '状态根与余额独立验真',
    auditStateTitle: '索引器同步状态', stateRoot: '状态根 (State Root)',
    stateRootPending: '基于当前索引高度区块确定性回放生成',
    verifyAddrTitle: '任意地址余额核验',
    verifyAddrPlaceholder: '输入任意 0x… 地址直接查询余额',
    verifyBtn: '核验余额', quickTopHolder: '查榜一大户', quickMyWallet: '查我的钱包',
    replayTitle: '本地回放重建指令',
    replayDesc: '无需信任中心化服务器，任何节点均可通过本地索引器回放链上铭文重建完整账本：',
    // mine
    mineTitle: '浏览器矿机控制台', mineTelemetry: '钱包与网络遥测', wallet: '当前钱包', notConnected: '未连接',
    ethBalance: 'ETH 余额', qdcyBalance: 'QDCY（同质 / 票据 / 总计）',
    amount: '数量', workers: '线程数 (Workers)', startMining: '开始挖矿', stop: '停止',
    sendMint: '发送 mint 铭文', tries: '累计评估', found: '已找子证明',
    evalRate: '本地速率 / 秒', bestPpm: '最佳峰值', expectedWork: '预计计算量',
    cpuWarn: '',
    mineNotStarted: '创世铭文尚未部署，挖矿暂未开启；部署上链后自动解锁。',
    connectFirst: '请先连接钱包 — 量子证明绑定你的地址与交易 Nonce。',
    wrongChain: '钱包网络与索引器所在链不一致，请先切换网络。',
    noWallet: '未检测到浏览器钱包（window.ethereum），请安装 MetaMask 等插件。',
    mining: '挖矿中…', proofReady: '证明已就绪！请尽快点击发送 — 锚点区块即将过期。',
    anchorExpiresIn: '锚点约剩余 {n} 个区块有效',
    mineSyncTitle: '128 子证明同步矩阵',
    mineOscTitle: '14-Qubit 量子干涉实时示波器',
    mineThreshold: '难度阈值激光线',
    mineLockedTag: '证明已锁定',
    mineScanningTag: '高频搜索中',
    mineIdleTag: '待机就绪',
    mineInspectHint: '悬停或点击任意已点亮晶圆格，查看该子证明的 qnonce 与峰值',
    mineDriftTitle: '锚点窗口寿命 (Anchor Drift)',
    mineDriftIdle: '点击开始挖矿后自动锁定最新锚点区块',
    mineDriftRemain: '剩余 {left} / {drift} 区块（锚点 #{anchor} · Nonce {nonce}）',
    mineLogTitle: '矿机实时日志流',
    mineLogClear: '清空',
    mineQuickMax: '最大额度',
    mineDemoHint: '演示模式下点击「开始挖矿」，即可实时预览 128 格逐格捕获与示波器破峰动效。',
    // market
    floor: '地板总价', floorPer100k: '地板单价 / 10万',
    volume: '累计成交额', listed: '在售挂单', sales: '成交笔数', listings: '挂单簿（按 10 万单价从低到高）',
    listTitle: '挂单出售 QDCY', listAmt: '出售数量', useTranche: '整张票据 (Tranche)', useAmount: '同质余额数量',
    priceEth: '挂单总价 (ETH)', expiryBlock: '过期区块（选填）', listBtn: '发送挂单铭文',
    myListings: '我的挂单', activity: '最新成交动态', buy: '购买', cancel: '撤单',
    seller: '卖家', expires: '过期区块', per100k: '每10万', noListings: '暂无在售挂单。',
    custodyMissing: '索引器尚未配置市场托管地址 — 挂单与购买暂不可用。',
    marketClosed: '铸造完成前市场保持锁定；转账、拆分和合并当前可用，剩余额度归零后自动开放交易。',
    marketLockedTitle: '铸造期锁定 · 市场后开防开局炒作',
    marketLockedDesc: '铸造期间仅开放点对点转账、任意拆分与合并；当剩余可挖额度归零（100% 铸完或衰减结束）时，内置订单簿市场自动解锁。',
    demoToggleLock: '预览锁定态', demoToggleOpen: '预览开市态',
    buyConfirm: '确认以 {price} ETH 购买 {amt} QDCY？\n第 1 步：向市场托管地址支付 ETH。\n第 2 步：发送引用该付款哈希的 buy 铭文。',
    // studio
    tranches: '我的铭文票据 (Tranches)', deposits: '跨链包装记录',
    reserve: '储备证明', fungible: '同质余额', trancheBal: '票据锁仓', total: '总余额',
    split: '拆分票据 (Split)', splitAmts: '拆分数额（逗号分隔，任意小额）',
    merge: '合并选中票据', mergeCount: '已选 {n} 张 · 合计 {amt} QDCY',
    transfer: '同质余额转账', transferTranche: '单张票据转让', deposit: '包装预留 · 存入托管 (wQDCY)',
    to: '接收地址', depId: '存款编号 (dep)', custody: '托管地址', send: '发送铭文',
    unlocked: '可用', selectTranche: '选择票据', reserveUnavailable: '储备数据暂不可用。',
    bridgeStandbyBadge: '已部署 · 暂关闭', bridgeOpenBadge: '已开启',
    bridgeClosed: 'wQDCY 主网 ERC-20 合约已部署预留，当前先关闭包装与流动性入口；基础资产转账、拆分与合并完全不受影响。',
    demoSent: '演示模式：铭文未真正发送。载荷内容：\n',
    sentTx: '交易已广播：',
    rKey_tick: '标的代币', rKey_custody: '托管地址', rKey_custodyBalance: '托管同质余额',
    rKey_custodyTrancheTotal: '托管票据总额', rKey_custodyTotal: '托管总储备',
    rKey_wrappedSupply: 'wQDCY 已包装总量', rKey_fullyBacked: '足额 100% 备付', rKey_surplus: '超额储备盈余',
    rKey_source: '校验来源', rKey_official: '官方认证合约',
    slicerEyebrow: 'OPTICAL LASER TRANCHE SLICER',
    slicerTitle: '2.5D 票据激光切片工作台',
    slicerLotLabel: '基础切割面额',
    slicerPieces: '切分份数',
    slicerRatio: '激光切口比例',
    slicerManualHint: '拖动激光滑杆、点击 +/- 或手动输入任意小额，实时联动晶圆切片与铭文载荷。',
    slicerSendBtn: '启动激光切割并发送 Split 铭文',
    marketFieldTag: '激光能量封存力场 · 防开局炒作机制',
    marketGhostTag: '封存态订单簿预览 · 剩余额度归零自动破封解锁',
    auditScanning: '正在校验状态根并回放地址账本…',
    auditVerified: '索引器状态根验真通过',
    auditQuickBtn: '验真',
    busEyebrow: 'OPTICAL PROTOCOL SIGNAL BUS · 衰减信号总线',
    busTitle: '七大核心机制光学信号总线',
    busRow1: '供应衰减主链路',
    busRow2: '流通 · 验真 · 包装预留链路',
    busBridgeTag: '总线实时频率',
    distSpectrumTitle: '筹码集中度光学光谱',
    distTop5: '前 5 持仓占比',
    distRest: '社区分散度',
    instClusterTitle: '精密硬件遥测仪表组',
    instBurnTitle: '纪元燃烧压力槽 (LED METER)',
    instDriftTitle: '锚点窗口区块标尺 (DRIFT RULER)',
    instQuotaTitle: '剩余可挖精密数显',
    instAnchorPt: '锁定锚点',
    instTipPt: '当前区块',
    instExpirePt: '失效红线',
    mktEyebrow: 'OPTICAL WAFER CLEARINGHOUSE · 光学硅片清算台',
    mktTitle: '盘口地板光谱仪与清算台',
    mktSpectroTitle: '实时卖单深度光谱（ETH / 每 10 万 QDCY）',
    mktSpectroHint: '悬停光柱或下方晶圆盒联动锁定',
    mktSweepTitle: '扫货深度测算仪',
    mktSweepLots: '扫货档位',
    mktSweepEth: '预计消耗 ETH',
    mktSweepQdcy: '累计获得 QDCY',
    mktSweepAvg: '综合均价 / 10万',
    mktSweepReset: '归零',
    mktFilterAll: '全部挂单',
    mktFilterStd: '10万标准片',
    mktFilterSplit: '拆分碎片',
    mktFilterWhale: '50万+ 巨鲸片',
    mktFilterTranche: '整张票据',
    mktFloorTag: '地板 FLOOR',
    mktLaunchEyebrow: 'OPTICAL ASK LAUNCHPAD · 挂单发射台',
    mktPlaceIdle: '输入出售数量与总价，实时测算盘口排位与地板价差',
    mktPlaceNewFloor: '新地板价 · 排名 #1',
    mktPlaceRank: '盘口排位 #{rank}',
    mktQuickFloor: '贴合地板价',
    mktTapeEyebrow: 'OPTICAL EXECUTION TAPE · 实时成交光带',
    buyModalEyebrow: 'OPTICAL CUSTODY SETTLEMENT · 光学托管清算',
    buyModalTitle: '双步原子交割确认',
    buyStep1Title: '第 1 步 · ETH 汇入托管库',
    buyStep1Sub: '携带挂单标签完成资金锁定',
    buyStep2Title: '第 2 步 · 发送 Buy 铭文',
    buyStep2Sub: '链上索引器自动交割 QDCY',
    buyConfirmBtn: '确认并启动双步交割',
    buyCancelBtn: '取消',
    buyExecuting: '交割执行中…',
    buyDemoNote: '演示模式：预览双步光学交割流程，不会发送真实链上交易。',
  },
  ja: {
    brandSub: '量子減衰インスクリプション・ターミナル',
    tabOverview: 'ターミナル', tabMine: 'マイニング', tabMarket: 'マーケット', tabStudio: 'スタジオ',
    connect: 'ウォレット接続',
    footerNote: 'QDCYはインスクリプション・トークンです。基礎資産にERC-20コントラクトはなく、残高は検証可能なインデクサーが記録します。wQDCYは別のERC-20です。',
    demoBanner: '',
    preGenesis: 'ジェネシス前 — 開発者リザーブ0%。100%マイニング、プレマインなし。',
    apiDown: 'インデクサーAPIに接続できません。統計、マーケット、残高を読み込めません。再試行してください。',
    retry: '再試行', tryDemo: '', loading: '読み込み中…', noData: 'データはまだありません。', copy: 'コピー', copied: 'コピー済み',
    live: '稼働中', preGenesisTag: 'ジェネシス前', exhaustedShort: '完了',
    startMiningCta: 'マイニング開始', auditLedgerCta: '台帳を検証',
    nextDecayIn: '次の時間減衰まで', fomoBurnRate: 'FOMOバーン率',
    minted: '発行済み', maxSupply: '初期上限', remaining: '残り発行可能量',
    decayedTotal: '減衰・バーン済み', timeDecay: '時間減衰', activityDecay: 'FOMO追加減衰',
    epochBurned: 'エポック割当バーン', estFinal: '減衰バーン/時', holders: '保有者',
    difficulty: '難易度 / サブプルーフ', subProofs: 'サブプルーフ / ロット', perMint: '標準ロット',
    maxMintNow: '現在の最大発行量', rollingRate: '直近の発行率', lotsPerHour: 'ロット/時',
    fomoAlpha: 'FOMO追加バーン', epochBurn: 'エポックバーン', driftDelay: 'アンカー猶予 / 遅延',
    blocks: 'ブロック', tip: 'インデクサー先端', chain: 'チェーン', wrapper: 'wQDCYリザーブ',
    supplyProgress: '供給の進捗', topHolders: '上位保有者', rank: '順位', address: 'アドレス',
    balance: '残高', share: '割合', exhausted: '発行終了 — 割当はすべて発行または減衰しました。',
    targetBand: '',
    rtx4070Est: 'GPU推定', netSmooth: '安定', netActive: '活発', netCongested: '混雑',
    benchEyebrow: 'OPTICAL INTERFERENCE LITHOGRAPHY BENCH',
    benchTitle: '量子減衰ウェハー',
    subMatrixTitle: '128サブプルーフ・マトリクス',
    simEyebrow: '減衰',
    simTitle: 'FOMO圧縮エンジン',
    simLiveBadge: 'リアルタイム同期', simOverrideBadge: 'リアルタイム同期',
    simSliderLabel: '現在のFOMO熱量 (1× – 8×)',
    simHourlyBurn: '時間あたり減衰バーン', simFinalSupply: '減衰バーン/時',
    simEtaFinish: '枯渇までの推定', simLaserMode: '光学レーザー状態',
    simReset: 'リアルタイムに戻す',
    laserSmooth: 'エメラルド · 安定', laserActive: 'アンバー · 加速中', laserFomo: 'クリムゾン · 最大バーン',
    chartTitle: '減衰テレメトリー',
    chartTabSupply: '供給圧縮', chartTabBurn: 'FOMOバーン速度', chartTabDiff: '動的難易度',
    chartMintLine: '発行済み供給', chartCapLine: '実効上限（減衰中）', chartHoverHint: 'チャートにカーソルを合わせて推移を確認',
    mechSection: '7つの中核プロトコル仕組み（リアルタイム）',
    m1Title: '01 · 時間減衰', m1Desc: '未発行割当は毎時2,100万ずつ減衰し、デプロイ2時間後から始まります。',
    m2Title: '02 · FOMO加速', m2Desc: 'ネットワーク速度による段階バーン：200/300/400/500ロット/時超で、1ロットあたり追加2万/3万/5万/8万の割当をバーン。速度が下がれば段階も下がります。',
    m3Title: '03 · 動的難易度', m3Desc: '難易度は発行の進捗とともに上がります。開始時はGPUで約30秒/ロット、後半は長くなります。',
    m4Title: '04 · 分割 / 統合 / 送金', m4Desc: '標準ロットは10万。任意の額に分割、トランシェ統合、いつでも送金できます。',
    m5Title: '05 · 発行後マーケット', m5Desc: '発行中は送金可能。内蔵オーダーブックは100%到達時に解錠され、初期の転売を抑えます。',
    m6Title: '06 · 検証可能な台帳', m6Desc: '決定的な状態ルートと再生可能なインデクサーにより、誰でも残高を監査できます。',
    m7Title: '07 · wQDCYリザーブ準備完了', m7Desc: 'メインネットのwQDCY ERC-20はデプロイ済み。ブリッジとDEX流動性は当面閉じています。',
    openStudio: 'スタジオを開く →', openAudit: '台帳を監査 →', openMarket: 'マーケットを見る →',
    auditEyebrow: '検証可能な台帳', auditTitle: '状態ルートと残高証明',
    auditStateTitle: 'インデクサー同期状態', stateRoot: '状態ルート',
    stateRootPending: '先端ブロックでの決定的再生により生成',
    verifyAddrTitle: '任意アドレスの残高を検証',
    verifyAddrPlaceholder: '監査する0x…アドレスを貼り付け',
    verifyBtn: '検証', quickTopHolder: '上位保有者 #1', quickMyWallet: '自分のウォレット',
    replayTitle: '独立再生による検証',
    replayDesc: '中央サーバーを信頼せず、チェーンブロックから正確なQDCY台帳を再構築：',
    mineTitle: 'ブラウザマイナー', mineTelemetry: 'ネットワークとウォレット情報', wallet: 'ウォレット', notConnected: '未接続',
    ethBalance: 'ETH残高', qdcyBalance: 'QDCY（同質 / トランシェ / 合計）',
    amount: '数量', workers: 'ワーカー', startMining: 'マイニング開始', stop: '停止',
    sendMint: '発行インスクリプションを送信', tries: '評価回数', found: '見つかったサブプルーフ',
    evalRate: '評価 / 秒', bestPpm: '最高ピーク', expectedWork: '予想作業量',
    cpuWarn: '',
    mineNotStarted: '発行はまだ始まっていません（ジェネシス未デプロイ）。デプロイ後に自動で解錠されます。',
    connectFirst: 'まずウォレットを接続してください。証明はアドレスと取引nonceに紐づきます。',
    wrongChain: 'ウォレットのチェーンがインデクサーと異なります。マイニングや送信の前に切り替えてください。',
    noWallet: '注入ウォレットが見つかりません（window.ethereum）。ウォレット拡張を入れてください。',
    mining: 'マイニング中…', proofReady: '証明が完成しました。確認して送信してください。アンカーの期限が近づいています。',
    anchorExpiresIn: 'アンカーはあと約{n}ブロック有効',
    mineSyncTitle: '128サブプルーフ同期装置',
    mineOscTitle: '14量子ビット干渉オシロスコープ',
    mineThreshold: '難易度しきい値',
    mineLockedTag: '証明ロック済み',
    mineScanningTag: '探索中',
    mineIdleTag: '待機中',
    mineInspectHint: '点灯したダイをクリックまたはホバーしてqnonceとピークを確認',
    mineDriftTitle: 'アンカー猶予ウィンドウ',
    mineDriftIdle: 'マイニング開始時に自動で始まります',
    mineDriftRemain: '残り{left} / {drift}ブロック（アンカー #{anchor} · nonce {nonce}）',
    mineLogTitle: 'ワーカーイベント',
    mineLogClear: 'クリア',
    mineQuickMax: '最大',
    mineDemoHint: '',
    floor: 'フロア（合計）', floorPer100k: 'フロア / 10万QDCY',
    volume: '取引高', listed: '有効な出品', sales: '成約数', listings: 'オーダーブック（単価の安い順）',
    listTitle: 'QDCYを出品', listAmt: '出品数量', useTranche: 'トランシェ全体', useAmount: '同質残高の数量',
    priceEth: '合計価格 (ETH)', expiryBlock: '期限ブロック（任意）', listBtn: '出品インスクリプションを送信',
    myListings: '自分の出品', activity: '最近の取引', buy: '購入', cancel: '出品取消',
    seller: '売り手', expires: '期限ブロック', per100k: '10万あたり', noListings: '有効な出品はありません。',
    custodyMissing: 'インデクサーにマーケット保管アドレスが未設定のため、出品・購入は無効です。',
    marketClosed: '残りの発行可能割当が0になるとマーケットが自動で解錠されます。',
    marketLockedTitle: '発行中は内蔵マーケットをロック',
    marketLockedDesc: '発行中は送金、分割、統合が使えます。残り割当が0になると内蔵オーダーブックが自動で解錠され、初期の転売を抑えます。',
    demoToggleLock: '', demoToggleOpen: '',
    buyConfirm: '{amt} QDCYを{price} ETHで購入しますか？\n手順1：マーケット保管先へETHを支払います。\n手順2：その支払いを参照する購入インスクリプションを送ります。',
    tranches: '自分のトランシェ（UTXOロット）', deposits: '入金',
    reserve: 'ラッパーリザーブ', fungible: '同質', trancheBal: 'トランシェ内', total: '合計',
    split: 'トランシェに分割', splitAmts: '数量（カンマ区切り）',
    merge: '選択を統合', mergeCount: '{n}件選択 · {amt} QDCY',
    transfer: '送金（同質）', transferTranche: 'トランシェ送金', deposit: 'ラップ / 保管先へ入金 (wQDCY)',
    to: '受取人', depId: '入金ID', custody: '保管アドレス', send: 'インスクリプション送信',
    unlocked: '利用可能', selectTranche: 'トランシェを選択', reserveUnavailable: 'リザーブは現在利用できません。',
    bridgeStandbyBadge: 'デプロイ済み · 閉鎖中', bridgeOpenBadge: '稼働中',
    bridgeClosed: 'wQDCY ERC-20はメインネットにデプロイ済みです。ラップと流動性は開始まで閉じています。通常の送金、分割、統合には影響しません。',
    demoSent: '',
    sentTx: '取引を送信しました：',
    rKey_tick: 'トークン', rKey_custody: '保管アドレス', rKey_custodyBalance: '保管同質残高',
    rKey_custodyTrancheTotal: '保管トランシェ', rKey_custodyTotal: '保管裏付け合計',
    rKey_wrappedSupply: 'wQDCY供給量', rKey_fullyBacked: '100%裏付け', rKey_surplus: 'リザーブ余剰',
    rKey_source: 'データ源', rKey_official: '公式コントラクト',
    slicerEyebrow: 'OPTICAL LASER TRANCHE SLICER',
    slicerTitle: '2.5Dレーザーウェハー切断台',
    slicerLotLabel: '基準ロット',
    slicerPieces: '分割数',
    slicerRatio: '主切断比率',
    slicerManualHint: 'スライダーを動かす、+/-を押す、任意のカンマ区切り数量を入力するとリアルタイムで同期します。',
    slicerSendBtn: 'レーザーを発射して分割インスクリプションを送信',
    marketFieldTag: 'OPTICAL CONTAINMENT FORCEFIELD · ANTI-FLIPPING GUARD',
    marketGhostTag: '封印オーダーブック表示 · 100%で自動解錠',
    auditScanning: '状態ルートを再生し、アドレス残高を検証中…',
    auditVerified: 'インデクサーで検証済み',
    auditQuickBtn: '監査',
    busEyebrow: 'OPTICAL PROTOCOL SIGNAL BUS · DECAY CIRCUIT',
    busTitle: '7つの中核仕組みシグナル構成',
    busRow1: '供給減衰メインライン',
    busRow2: '流動性 · 監査 · ラッパーレール',
    busBridgeTag: 'バス同期中',
    distSpectrumTitle: '保有集中スペクトラム',
    distTop5: '上位5件の割合',
    distRest: 'コミュニティ分散',
    instClusterTitle: 'ハードウェア情報計器',
    instBurnTitle: 'エポックバーン圧力LED',
    instDriftTitle: 'アンカー猶予ブロック定規',
    instQuotaTitle: '残り割当表示',
    instAnchorPt: 'アンカー',
    instTipPt: 'チェーン先端',
    instExpirePt: '期限の壁',
    mktEyebrow: 'OPTICAL WAFER CLEARINGHOUSE · POST-MINT ORDERBOOK',
    mktTitle: 'フロア深度スペクトロメーターと清算台',
    mktSpectroTitle: '有効な売り深度 (ETH / 10万QDCY)',
    mktSpectroHint: 'バーやカセットにホバーして連動',
    mktSweepTitle: 'フロア一掃計算機',
    mktSweepLots: '一掃深度',
    mktSweepEth: '必要なETH合計',
    mktSweepQdcy: '取得QDCY',
    mktSweepAvg: '平均 / 10万',
    mktSweepReset: 'リセット',
    mktFilterAll: 'すべて',
    mktFilterStd: '標準10万',
    mktFilterSplit: '分割',
    mktFilterWhale: '50万+',
    mktFilterTranche: 'トランシェ',
    mktFloorTag: 'フロア',
    mktLaunchEyebrow: 'OPTICAL ASK LAUNCHPAD',
    mktPlaceIdle: '数量とETH価格を入力すると順位を表示',
    mktPlaceNewFloor: '新フロア · 順位 #1',
    mktPlaceRank: 'オーダーブック順位 #{rank}',
    mktQuickFloor: 'フロアに合わせる',
    mktTapeEyebrow: 'OPTICAL EXECUTION TAPE',
    buyModalEyebrow: 'OPTICAL CUSTODY SETTLEMENT',
    buyModalTitle: '2段階アトミック清算',
    buyStep1Title: 'ETH保管入金',
    buyStep1Sub: 'qdecay-marketタグ付き支払い',
    buyStep2Title: '購入インスクリプション',
    buyStep2Sub: 'オンチェーンでロット受渡し',
    buyConfirmBtn: '確認して手順1/2を実行',
    buyCancelBtn: 'キャンセル',
    buyExecuting: '清算を実行中…',
    buyDemoNote: '',
  },
  ko: {
    brandSub: '양자 감쇠 인스크립션 터미널',
    tabOverview: '터미널', tabMine: '채굴', tabMarket: '마켓', tabStudio: '스튜디오',
    connect: '지갑 연결',
    footerNote: 'QDCY는 인스크립션 토큰입니다. 기초 자산에는 ERC-20 컨트랙트가 없으며 잔액은 검증 가능한 인덱서가 기록합니다. wQDCY는 별도의 ERC-20입니다.',
    demoBanner: '',
    preGenesis: '제네시스 전 — 개발자 보유분 0%. 100% 채굴, 사전 채굴 없음.',
    apiDown: '인덱서 API에 연결할 수 없습니다. 통계, 마켓, 잔액을 불러올 수 없습니다. 다시 시도하세요.',
    retry: '다시 시도', tryDemo: '', loading: '불러오는 중…', noData: '아직 데이터가 없습니다.', copy: '복사', copied: '복사됨',
    live: '진행 중', preGenesisTag: '제네시스 전', exhaustedShort: '완료',
    startMiningCta: '채굴 시작', auditLedgerCta: '원장 검증',
    nextDecayIn: '다음 시간 감쇠까지', fomoBurnRate: 'FOMO 소각률',
    minted: '발행됨', maxSupply: '초기 상한', remaining: '남은 발행 가능량',
    decayedTotal: '감쇠·소각됨', timeDecay: '시간 감쇠', activityDecay: 'FOMO 추가 감쇠',
    epochBurned: '에포크 할당량 소각', estFinal: '감쇠 소각/시간', holders: '보유자',
    difficulty: '난이도 / 서브프루프', subProofs: '서브프루프 / 로트', perMint: '표준 로트',
    maxMintNow: '현재 최대 발행량', rollingRate: '최근 발행 속도', lotsPerHour: '로트/시간',
    fomoAlpha: 'FOMO 추가 소각', epochBurn: '에포크 소각', driftDelay: '앵커 여유 / 지연',
    blocks: '블록', tip: '인덱서 팁', chain: '체인', wrapper: 'wQDCY 준비금',
    supplyProgress: '공급 진행률', topHolders: '상위 보유자', rank: '순위', address: '주소',
    balance: '잔액', share: '비중', exhausted: '발행 종료 — 할당량이 모두 발행되거나 감쇠했습니다.',
    targetBand: '',
    rtx4070Est: 'GPU 추정', netSmooth: '안정', netActive: '활발', netCongested: '혼잡',
    benchEyebrow: 'OPTICAL INTERFERENCE LITHOGRAPHY BENCH',
    benchTitle: '양자 감쇠 웨이퍼',
    subMatrixTitle: '128 서브프루프 매트릭스',
    simEyebrow: '감쇠',
    simTitle: 'FOMO 압축 엔진',
    simLiveBadge: '실시간 동기화', simOverrideBadge: '실시간 동기화',
    simSliderLabel: '현재 FOMO 열기 (1× – 8×)',
    simHourlyBurn: '시간당 감쇠 소각', simFinalSupply: '감쇠 소각/시간',
    simEtaFinish: '소진 예상 시간', simLaserMode: '광학 레이저 상태',
    simReset: '실시간으로 복원',
    laserSmooth: '에메랄드 · 안정', laserActive: '앰버 · 가속 중', laserFomo: '크림슨 · 최대 소각',
    chartTitle: '감쇠 텔레메트리',
    chartTabSupply: '공급 압축', chartTabBurn: 'FOMO 소각 속도', chartTabDiff: '동적 난이도',
    chartMintLine: '발행된 공급', chartCapLine: '실효 상한(감쇠 중)', chartHoverHint: '차트에 커서를 올려 추이를 확인하세요',
    mechSection: '7가지 핵심 프로토콜 메커니즘(실시간)',
    m1Title: '01 · 시간 감쇠', m1Desc: '미발행 할당량은 시간당 2,100만씩 감쇠하며 배포 2시간 후부터 시작됩니다.',
    m2Title: '02 · FOMO 가속', m2Desc: '네트워크 속도별 단계 소각: 시간당 200/300/400/500로트 초과 시 로트당 추가 2만/3만/5만/8만 할당량을 소각합니다. 속도가 낮아지면 단계도 낮아집니다.',
    m3Title: '03 · 동적 난이도', m3Desc: '난이도는 발행 진행률에 따라 오릅니다. 시작 시 GPU로 로트당 약 30초, 후반에는 더 오래 걸립니다.',
    m4Title: '04 · 분할 / 병합 / 전송', m4Desc: '표준 로트는 10만입니다. 임의 금액으로 분할하고, 트랜치를 병합하고, 언제든 전송할 수 있습니다.',
    m5Title: '05 · 발행 후 마켓', m5Desc: '발행 중에는 전송이 가능하고, 내장 오더북은 100% 도달 시 열려 초기 되팔기를 억제합니다.',
    m6Title: '06 · 검증 가능한 원장', m6Desc: '결정적 상태 루트와 재생 가능한 인덱서로 누구나 잔액을 감사할 수 있습니다.',
    m7Title: '07 · wQDCY 준비금 준비 완료', m7Desc: '메인넷 wQDCY ERC-20이 배포됐습니다. 브리지와 DEX 유동성은 당분간 닫혀 있습니다.',
    openStudio: '스튜디오 열기 →', openAudit: '원장 감사 →', openMarket: '마켓 보기 →',
    auditEyebrow: '검증 가능한 원장', auditTitle: '상태 루트와 잔액 증명',
    auditStateTitle: '인덱서 동기화 상태', stateRoot: '상태 루트',
    stateRootPending: '팁 블록에서의 결정적 재생으로 생성',
    verifyAddrTitle: '임의 주소 잔액 검증',
    verifyAddrPlaceholder: '감사할 0x… 주소를 붙여넣으세요',
    verifyBtn: '검증', quickTopHolder: '상위 보유자 #1', quickMyWallet: '내 지갑',
    replayTitle: '독립 재생 검증',
    replayDesc: '중앙 서버를 신뢰하지 않고 체인 블록에서 정확한 QDCY 원장을 재구성합니다:',
    mineTitle: '브라우저 채굴기', mineTelemetry: '네트워크 및 지갑 정보', wallet: '지갑', notConnected: '연결 안 됨',
    ethBalance: 'ETH 잔액', qdcyBalance: 'QDCY(동질 / 트랜치 / 합계)',
    amount: '수량', workers: '워커', startMining: '채굴 시작', stop: '중지',
    sendMint: '발행 인스크립션 전송', tries: '평가 횟수', found: '찾은 서브프루프',
    evalRate: '평가 / 초', bestPpm: '최고 피크', expectedWork: '예상 작업량',
    cpuWarn: '',
    mineNotStarted: '발행이 아직 시작되지 않았습니다(제네시스 미배포). 배포 후 자동으로 열립니다.',
    connectFirst: '먼저 지갑을 연결하세요. 증명은 주소와 거래 nonce에 묶입니다.',
    wrongChain: '지갑 체인이 인덱서와 다릅니다. 채굴이나 전송 전에 네트워크를 바꾸세요.',
    noWallet: '주입된 지갑을 찾을 수 없습니다(window.ethereum). 지갑 확장을 설치하세요.',
    mining: '채굴 중…', proofReady: '증명이 완성됐습니다. 확인 후 전송하세요. 앵커 만료가 임박했습니다.',
    anchorExpiresIn: '앵커는 약 {n}블록 더 유효',
    mineSyncTitle: '128 서브프루프 동기화기',
    mineOscTitle: '14큐비트 양자 간섭 오실로스코프',
    mineThreshold: '난이도 임계값',
    mineLockedTag: '증명 고정됨',
    mineScanningTag: '탐색 중',
    mineIdleTag: '대기 중',
    mineInspectHint: '켜진 다이를 클릭하거나 올려 qnonce와 피크를 확인하세요',
    mineDriftTitle: '앵커 여유 구간',
    mineDriftIdle: '채굴을 시작하면 자동으로 시작됩니다',
    mineDriftRemain: '{left} / {drift}블록 남음(앵커 #{anchor} · nonce {nonce})',
    mineLogTitle: '워커 이벤트',
    mineLogClear: '지우기',
    mineQuickMax: '최대',
    mineDemoHint: '',
    floor: '바닥가(합계)', floorPer100k: '바닥가 / 10만 QDCY',
    volume: '거래량', listed: '활성 매물', sales: '거래 수', listings: '오더북(단가 낮은 순)',
    listTitle: 'QDCY 판매 등록', listAmt: '등록 수량', useTranche: '트랜치 전체', useAmount: '동질 잔액 수량',
    priceEth: '총가격 (ETH)', expiryBlock: '만료 블록(선택)', listBtn: '등록 인스크립션 전송',
    myListings: '내 매물', activity: '최근 거래', buy: '구매', cancel: '등록 취소',
    seller: '판매자', expires: '만료 블록', per100k: '10만당', noListings: '활성 매물이 없습니다.',
    custodyMissing: '인덱서에 마켓 보관 주소가 설정되지 않아 등록·구매가 비활성화됐습니다.',
    marketClosed: '남은 발행 가능 할당량이 0이 되면 마켓이 자동으로 열립니다.',
    marketLockedTitle: '발행 중 내장 마켓 잠금',
    marketLockedDesc: '발행 중에는 전송, 분할, 병합을 사용할 수 있습니다. 남은 할당량이 0이 되면 내장 오더북이 자동으로 열려 초기 되팔기를 억제합니다.',
    demoToggleLock: '', demoToggleOpen: '',
    buyConfirm: '{amt} QDCY를 {price} ETH에 구매할까요?\n1단계: 마켓 보관 주소로 ETH를 결제합니다.\n2단계: 그 결제를 참조하는 구매 인스크립션을 보냅니다.',
    tranches: '내 트랜치(UTXO 로트)', deposits: '입금',
    reserve: '래퍼 준비금', fungible: '동질', trancheBal: '트랜치 내', total: '합계',
    split: '트랜치로 분할', splitAmts: '수량(쉼표 구분)',
    merge: '선택 병합', mergeCount: '{n}개 선택 · {amt} QDCY',
    transfer: '전송(동질)', transferTranche: '트랜치 전송', deposit: '랩 / 보관 주소로 입금 (wQDCY)',
    to: '수령인', depId: '입금 ID', custody: '보관 주소', send: '인스크립션 전송',
    unlocked: '사용 가능', selectTranche: '트랜치 선택', reserveUnavailable: '준비금을 지금 사용할 수 없습니다.',
    bridgeStandbyBadge: '배포됨 · 닫힘', bridgeOpenBadge: '활성',
    bridgeClosed: 'wQDCY ERC-20은 메인넷에 배포됐습니다. 랩과 유동성은 시작 전까지 닫혀 있습니다. 일반 전송, 분할, 병합에는 영향이 없습니다.',
    demoSent: '',
    sentTx: '거래를 전송했습니다: ',
    rKey_tick: '토큰', rKey_custody: '보관 주소', rKey_custodyBalance: '보관 동질 잔액',
    rKey_custodyTrancheTotal: '보관 트랜치', rKey_custodyTotal: '보관 담보 합계',
    rKey_wrappedSupply: 'wQDCY 공급량', rKey_fullyBacked: '100% 담보', rKey_surplus: '준비금 잉여',
    rKey_source: '데이터 출처', rKey_official: '공식 컨트랙트',
    slicerEyebrow: 'OPTICAL LASER TRANCHE SLICER',
    slicerTitle: '2.5D 레이저 웨이퍼 절단대',
    slicerLotLabel: '기준 로트',
    slicerPieces: '분할 수',
    slicerRatio: '주 절단 비율',
    slicerManualHint: '슬라이더를 움직이거나 +/−를 누르거나 쉼표로 구분한 수량을 입력하면 실시간으로 동기화됩니다.',
    slicerSendBtn: '레이저를 쏘고 분할 인스크립션 전송',
    marketFieldTag: 'OPTICAL CONTAINMENT FORCEFIELD · ANTI-FLIPPING GUARD',
    marketGhostTag: '봉인된 오더북 미리보기 · 100%에서 자동 열림',
    auditScanning: '상태 루트를 재생하고 주소 잔액을 검증 중…',
    auditVerified: '인덱서에서 검증됨',
    auditQuickBtn: '감사',
    busEyebrow: 'OPTICAL PROTOCOL SIGNAL BUS · DECAY CIRCUIT',
    busTitle: '7가지 핵심 메커니즘 신호 구성',
    busRow1: '공급 감쇠 메인라인',
    busRow2: '유동성 · 감사 · 래퍼 레일',
    busBridgeTag: '버스 동기화 중',
    distSpectrumTitle: '보유 집중 스펙트럼',
    distTop5: '상위 5개 비중',
    distRest: '커뮤니티 분산',
    instClusterTitle: '하드웨어 정보 계기',
    instBurnTitle: '에포크 소각 압력 LED',
    instDriftTitle: '앵커 여유 블록 자',
    instQuotaTitle: '남은 할당량 표시',
    instAnchorPt: '앵커',
    instTipPt: '체인 팁',
    instExpirePt: '만료 벽',
    mktEyebrow: 'OPTICAL WAFER CLEARINGHOUSE · POST-MINT ORDERBOOK',
    mktTitle: '바닥 깊이 분광계와 청산대',
    mktSpectroTitle: '활성 매도 깊이 (ETH / 10만 QDCY)',
    mktSpectroHint: '막대나 카세트에 커서를 올려 연동하세요',
    mktSweepTitle: '바닥 쓸기 계산기',
    mktSweepLots: '쓸기 깊이',
    mktSweepEth: '필요한 ETH 합계',
    mktSweepQdcy: '획득 QDCY',
    mktSweepAvg: '평균 / 10만',
    mktSweepReset: '초기화',
    mktFilterAll: '전체',
    mktFilterStd: '표준 10만',
    mktFilterSplit: '분할',
    mktFilterWhale: '50만+',
    mktFilterTranche: '트랜치',
    mktFloorTag: '바닥가',
    mktLaunchEyebrow: 'OPTICAL ASK LAUNCHPAD',
    mktPlaceIdle: '수량과 ETH 가격을 입력하면 순위를 표시합니다',
    mktPlaceNewFloor: '새 바닥가 · 순위 #1',
    mktPlaceRank: '오더북 순위 #{rank}',
    mktQuickFloor: '바닥가에 맞추기',
    mktTapeEyebrow: 'OPTICAL EXECUTION TAPE',
    buyModalEyebrow: 'OPTICAL CUSTODY SETTLEMENT',
    buyModalTitle: '2단계 원자 청산',
    buyStep1Title: 'ETH 보관 입금',
    buyStep1Sub: 'qdecay-market 태그 결제',
    buyStep2Title: '구매 인스크립션',
    buyStep2Sub: '온체인 로트 인도',
    buyConfirmBtn: '확인하고 1/2단계 실행',
    buyCancelBtn: '취소',
    buyExecuting: '청산 실행 중…',
    buyDemoNote: '',
  },
};

const LANGS = ['en', 'zh', 'ja', 'ko'];
let lang = localStorage.getItem('qdecay-lang');
if (!LANGS.includes(lang)) lang = LANGS.find((l) => navigator.language?.startsWith(l)) || 'en';
const t = (k, vars) => {
  let s = I18N[lang][k] ?? I18N.en[k] ?? k;
  if (vars) for (const [k2, v] of Object.entries(vars)) s = s.replace(`{${k2}}`, v);
  return s;
};

/* ---------------- state ---------------- */
const state = {
  tab: 'overview',
  chartMode: 'supply',
  demo: false,
  demoMarketLocked: false,
  fxEnabled: localStorage.getItem('qdecay-fx') !== '0',
  simFomo: null, // null = follow live protocol FOMO; number (1.0..10.0) = interactive user simulation
  config: null, overview: null, holders: [], totalHolders: null,
  apiError: null,
  account: null, chainId: null, ethBalanceWei: null,
  addressData: null,
  marketStats: null, listings: [], myListings: [], activity: [],
  reserve: null, reserveError: null,
  miner: null,
  pendingBuy: JSON.parse(localStorage.getItem('qdecay-pending-buy') || 'null'),
  marketFilter: 'all',
  marketSweep: 0,
  buyModal: null, // { listing, step: 0|1|2, busy: false, payHash: null, error: null }
  slicerTotal: 100000,
  slicerCount: 2,
  slicerRatio: 50,
  slicerAmts: '50000, 50000',
  auditResult: null, auditLoading: false, auditError: null, auditQuery: '', auditVerifiedFlash: false,
};

const DEMO_ACCOUNT = '0x1111111111111111111111111111111111111111';
const genesisDeployed = () =>
  state.demo || state.config?.genesisDeployed === true || (state.overview?.tokens?.length > 0);
const token = () => state.overview?.tokens?.find((x) => x.tick === TICK) || state.overview?.tokens?.[0] || null;
const wrapperAddress = () => state.config?.wrapperAddress || CFG.wrapperAddress;
const marketCustody = () => state.config?.marketCustody || null;
const marketOpen = () => {
  if (state.demo) return !state.demoMarketLocked;
  return state.config?.marketOpen === true ||
    state.marketStats?.marketOpen === true ||
    token()?.marketOpen === true ||
    token()?.remaining === '0';
};
const custodyAddress = () => state.config?.custodyAddress || null;
const bridgeOpen = () => !state.demo && state.config?.bridgeOpen === true;
const explorer = () => (CFG.explorerBase || 'https://etherscan.io').replace(/\/$/, '');

/* ---------------- utils ---------------- */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, k) => a + (b - a) * k;

function fmtInt(v) {
  if (v === null || v === undefined || v === '') return '—';
  try { return BigInt(String(v).split('.')[0]).toLocaleString('en-US'); } catch { return esc(v); }
}
function fmtCompact(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return '—';
  const abs = Math.abs(n);
  if (lang === 'zh') {
    if (abs >= 1e8) return (n / 1e8).toFixed(2) + ' 亿';
    if (abs >= 1e4) return (n / 1e4).toFixed(1) + ' 万';
    return Math.round(n).toLocaleString('en-US');
  }
  if (abs >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (abs >= 1e6) return (n / 1e6).toFixed(2) + 'M';
  if (abs >= 1e3) return (n / 1e3).toFixed(1) + 'K';
  return Math.round(n).toLocaleString('en-US');
}
function fmtNum(v, digits = 2) {
  const n = Number(v);
  return Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: digits }) : '—';
}
function weiToEth(wei, maxFrac = 6) {
  if (wei === null || wei === undefined) return '—';
  let w; try { w = BigInt(wei); } catch { return '—'; }
  const neg = w < 0n; if (neg) w = -w;
  const whole = w / 10n ** 18n;
  let frac = (w % 10n ** 18n).toString().padStart(18, '0').slice(0, maxFrac).replace(/0+$/, '');
  return (neg ? '-' : '') + whole.toString() + (frac ? '.' + frac : '');
}
function ethToWei(str) {
  const s = String(str).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error('invalid ETH amount');
  const [whole, frac = ''] = s.split('.');
  if (frac.length > 18) throw new Error('too many decimals');
  return (BigInt(whole) * 10n ** 18n + BigInt(frac.padEnd(18, '0') || '0')).toString();
}
const shortAddr = (a) => (a && a.length > 14 ? a.slice(0, 8) + '…' + a.slice(-6) : a || '—');
const isAddr = (a) => /^0x[0-9a-fA-F]{40}$/.test(String(a || ''));

function toast(msg, isError = false) {
  const el = $('#toast');
  el.textContent = msg;
  el.className = 'toast' + (isError ? ' error' : '');
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => el.classList.add('hidden'), isError ? 9000 : 6000);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('copied') + ': ' + (text.length > 42 ? text.slice(0, 42) + '…' : text));
  } catch { toast(text); }
}
function inscriptionDataHex(obj) {
  const bytes = new TextEncoder().encode('data:,' + JSON.stringify(obj));
  return '0x' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function textDataHex(text) {
  const bytes = new TextEncoder().encode(text);
  return '0x' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}
const inscription = (op, fields) => ({ p: 'qdecay', op, tick: TICK, ...fields });

/* ---------------- 21B Protocol Telemetry & FOMO Physics ---------------- */
function baseFomoMultiplier(tk) {
  if (!tk) return 1.0;
  const alpha = Number(tk.fomoAlpha);
  const rate = Number(tk.rollingRateLotsPerHour) || 0;
  if (Number.isFinite(alpha) && alpha > 0) {
    const raw = alpha >= 1 ? alpha : 1 + alpha * Math.max(1, rate / 100);
    return clamp(raw, 1, 10);
  }
  return clamp(1 + rate / 180, 1, 10);
}
function activeFomoMultiplier(tk) {
  return clamp(baseFomoMultiplier(tk), 1, 8);
}
function fomoHeatClass(mult) {
  if (mult >= 6.5) return 'pill-decay';
  if (mult >= 2.8) return 'pill-gold';
  return 'pill-live';
}
function fomoLaserLabel(mult) {
  if (mult >= 6.5) return t('laserFomo');
  if (mult >= 2.8) return t('laserActive');
  return t('laserSmooth');
}
// Given 21B initial cap, 21M/hr base decay, and FOMO multiplier (1x..10x),
// higher FOMO burns unminted quota dramatically faster and compresses final supply into 600M-1.2B.
function simulateCompression(tk, mult) {
  const max = Number(tk?.max) || PROTOCOL_MAX_SUPPLY;
  const minted = Number(tk?.minted) || 0;
  const remaining = tk ? Number(tk.remaining) : max;
  const hourlyDecay = BASE_HOURLY_DECAY * mult;
  // Base minting speed rises moderately with demand, while FOMO burn accelerates up to 10x
  const estMintPerHour = 1_400_000 + (mult - 1) * 1_650_000;
  const hoursLeft = Math.max(1, remaining / Math.max(1, hourlyDecay + estMintPerHour));
  // Smooth mapping so 1x -> ~1.18B, 3.4x -> ~940M, 10x -> ~610M (always >= already minted)
  const norm = (mult - 1) / 9;
  const modeledFinal = 1_190_000_000 - Math.pow(norm, 0.78) * 580_000_000;
  const projectedFinal = state.simFomo == null && tk?.effectiveFinalSupplyEstimate
    ? Number(tk.effectiveFinalSupplyEstimate)
    : Math.max(minted, Math.min(max, Math.round(modeledFinal)));
  return { max, minted, remaining, hourlyDecay, hoursLeft, projectedFinal };
}
function computeRtx4070Eta(tk) {
  if (!tk?.ppm) return { seconds: 30, text: '~30s', level: 'smooth' };
  const per = expectedQuantumTriesPerSubProof(Number(tk.ppm));
  const totalEval = per * Number(tk.subs || 128);
  const seconds = Math.max(5, totalEval / GPU_4070_EVAL_PER_SEC);
  const text = seconds < 90 ? `~${Math.round(seconds)}s` : `~${(seconds / 60).toFixed(1)}m`;
  const level = seconds > 75 ? 'congested' : seconds > 40 ? 'active' : 'smooth';
  return { seconds, text, level };
}
function formatHourCountdown() {
  const now = new Date();
  const remSec = 3600 - (now.getMinutes() * 60 + now.getSeconds());
  return `${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;
}

/* ---------------- Embedded 60fps Optical Interference Wafer Renderer ---------------- */
const optical = {
  rafId: null,
  lastTs: 0,
  t: 0,
  fomo: 3.4,
  mintedPct: 2.0,
  decayedPct: 30.6,
  mouseX: 0.5,
  mouseY: 0.5,
  smoothMX: 0.5,
  smoothMY: 0.5,
  sparks: [],
  pulses: [],
  mineSpikes: [],
  radarPings: [],
  radarAngle: 0,
  target: { fomo: 3.4, mintedPct: 2.0, decayedPct: 30.6, mining: false },
};

function triggerMineCapture(subIndex, peakPpm) {
  const subs = Math.max(1, state.miner?.subs || Number(token()?.subs) || 128);
  const angle = (subIndex / subs) * Math.PI * 2 - Math.PI / 2;
  optical.radarPings.push({ angle, life: 1.0, subIndex });
  if (optical.radarPings.length > 24) optical.radarPings.shift();
  optical.mineSpikes.push({
    xNorm: 0.78 + Math.random() * 0.14,
    amp: 1.15 + Math.min(0.45, Math.max(0, (peakPpm || 140000) / 300000)),
    life: 1.0,
    subIndex,
    peakPpm: peakPpm || 0,
  });
  if (optical.mineSpikes.length > 14) optical.mineSpikes.shift();
  triggerOpticalPulse('subproof');
}

function drawMineRadar(dt) {
  const canvas = document.getElementById('mineRadarCanvas');
  if (!canvas || canvas.offsetParent === null) return;
  const size = 184;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== size * dpr || canvas.height !== size * dpr) {
    canvas.width = size * dpr;
    canvas.height = size * dpr;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const m = state.miner;
  const subs = Math.max(1, m?.subs || Number(token()?.subs) || 128);
  const foundMap = m?.found || null;
  const active = Boolean(m?.active);
  const ready = Boolean(m?.proof);
  const cx = size / 2, cy = size / 2;
  const rOuter = 78;

  if (state.fxEnabled) {
    optical.radarAngle += dt * (active ? 3.2 : ready ? 0.65 : 0.9);
  }

  // Concentric radar rings & crosshairs
  ctx.strokeStyle = 'rgba(140, 210, 195, 0.14)';
  ctx.lineWidth = 1;
  for (const frac of [0.38, 0.64, 0.88]) {
    ctx.beginPath();
    ctx.arc(cx, cy, rOuter * frac, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.moveTo(cx - rOuter, cy); ctx.lineTo(cx + rOuter, cy);
  ctx.moveTo(cx, cy - rOuter); ctx.lineTo(cx, cy + rOuter);
  ctx.stroke();

  // Rotating volumetric radar sweep wedge
  const sweepAng = optical.radarAngle;
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const sweepSpan = active ? 0.95 : 0.55;
  for (let s = 0; s < 14; s++) {
    const a0 = sweepAng - (s / 14) * sweepSpan;
    const a1 = sweepAng - ((s + 1) / 14) * sweepSpan;
    const alpha = (1 - s / 14) * (active ? 0.28 : 0.11);
    ctx.fillStyle = ready ? `rgba(234, 179, 8, ${alpha.toFixed(3)})` : `rgba(0, 229, 153, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, rOuter * 0.88, a1, a0);
    ctx.closePath();
    ctx.fill();
  }
  // Lead laser arm
  ctx.strokeStyle = ready ? 'rgba(250, 204, 21, 0.9)' : 'rgba(0, 229, 153, 0.85)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.lineTo(cx + Math.cos(sweepAng) * rOuter * 0.88, cy + Math.sin(sweepAng) * rOuter * 0.88);
  ctx.stroke();
  ctx.restore();

  // 128 radial sub-proof slots around the perimeter
  for (let i = 0; i < 128; i++) {
    const a = (i / 128) * Math.PI * 2 - Math.PI / 2;
    const isLit = foundMap ? foundMap.has(i) : false;
    const r0 = isLit ? rOuter - 8 : rOuter - 5;
    const r1 = rOuter + (isLit ? 2 : 0);
    ctx.strokeStyle = isLit
      ? (ready ? '#facc15' : '#00e599')
      : 'rgba(130, 175, 165, 0.2)';
    ctx.lineWidth = isLit ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }

  // Fresh capture pings on radar
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (let i = optical.radarPings.length - 1; i >= 0; i--) {
    const p = optical.radarPings[i];
    if (state.fxEnabled) p.life -= dt * 1.4;
    if (p.life <= 0) { optical.radarPings.splice(i, 1); continue; }
    const px = cx + Math.cos(p.angle) * (rOuter * 0.68);
    const py = cy + Math.sin(p.angle) * (rOuter * 0.68);
    ctx.strokeStyle = `rgba(0, 229, 153, ${(p.life * 0.85).toFixed(3)})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(px, py, 3 + (1 - p.life) * 14, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(255, 255, 255, ${p.life.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(px, py, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawMineOscilloscope(dt) {
  const canvas = document.getElementById('mineOscCanvas');
  if (!canvas || canvas.offsetParent === null) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const m = state.miner;
  const tk = token();
  const active = Boolean(m?.active);
  const ready = Boolean(m?.proof);
  const ppm = m?.ppm || Number(tk?.ppm) || 136240;

  // Precision oscilloscope grid
  ctx.strokeStyle = 'rgba(130, 200, 185, 0.065)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 32; x < w; x += 48) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
  for (let y = 24; y < h; y += 28) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
  ctx.stroke();

  const baselineY = h * 0.78;
  const threshY = h * 0.30; // Gold difficulty threshold laser line

  // Decay & advance captured spike markers leftward across the scope
  for (let i = optical.mineSpikes.length - 1; i >= 0; i--) {
    const sp = optical.mineSpikes[i];
    if (state.fxEnabled) {
      sp.xNorm -= dt * 0.14;
      sp.life -= dt * 0.36;
    }
    if (sp.life <= 0 || sp.xNorm < -0.05) optical.mineSpikes.splice(i, 1);
  }

  // Secondary harmonic shadow wave
  const tNow = optical.t;
  const samples = 140;
  const drawWave = (phaseShift, ampScale, strokeStyle, lineWidth, fillGrad) => {
    ctx.beginPath();
    for (let i = 0; i <= samples; i++) {
      const u = i / samples;
      const x = u * w;
      const env = Math.sin(u * Math.PI); // clean taper at edges
      let energy;
      if (ready) {
        energy = 0.62 + 0.24 * Math.sin(u * 26 - tNow * 4.5 + phaseShift) * Math.cos(u * 9 + tNow * 1.6);
      } else if (active) {
        const w1 = Math.sin(u * 34 - tNow * 11.5 + phaseShift);
        const w2 = Math.sin(u * 71 + tNow * 17.2 - phaseShift) * 0.45;
        const w3 = Math.cos(u * 19 - tNow * 6.3) * 0.35;
        energy = Math.abs(w1 * 0.52 + w2 * 0.34 + w3 * 0.24) * 0.84;
      } else {
        energy = (0.22 + 0.18 * Math.sin(u * 16 - tNow * 2.2 + phaseShift)) * 0.7;
      }

      // Inject real threshold-breaching peaks when sub-proofs are captured
      let spikeBoost = 0;
      for (const sp of optical.mineSpikes) {
        const d = (u - sp.xNorm) / 0.022;
        spikeBoost += Math.exp(-d * d) * sp.amp * sp.life;
      }

      const normH = clamp((energy * (0.35 + 0.65 * env) + spikeBoost) * ampScale, 0, 1.38);
      const y = baselineY - normH * (baselineY - threshY);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (fillGrad) {
      ctx.save();
      ctx.lineTo(w, baselineY);
      ctx.lineTo(0, baselineY);
      ctx.closePath();
      ctx.fillStyle = fillGrad;
      ctx.fill();
      ctx.restore();
    }
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  };

  // Fill gradient under main interference wave
  const areaGrad = ctx.createLinearGradient(0, threshY, 0, baselineY);
  if (ready) {
    areaGrad.addColorStop(0, 'rgba(250, 204, 21, 0.28)');
    areaGrad.addColorStop(1, 'rgba(0, 229, 153, 0.02)');
  } else {
    areaGrad.addColorStop(0, active ? 'rgba(0, 229, 153, 0.32)' : 'rgba(0, 229, 153, 0.14)');
    areaGrad.addColorStop(1, 'rgba(0, 229, 153, 0.01)');
  }

  drawWave(1.3, 0.72, 'rgba(56, 189, 248, 0.34)', 1.2, null);
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  drawWave(0, 1.0, ready ? '#facc15' : '#00e599', active ? 2.2 : 1.7, areaGrad);
  ctx.restore();

  // Baseline axis
  ctx.strokeStyle = 'rgba(180, 220, 210, 0.16)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, baselineY); ctx.lineTo(w, baselineY);
  ctx.stroke();

  // Gold Difficulty Threshold Laser Line (ppm)
  ctx.save();
  ctx.strokeStyle = 'rgba(234, 179, 8, 0.85)';
  ctx.lineWidth = 1.4;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(0, threshY); ctx.lineTo(w, threshY);
  ctx.stroke();
  ctx.setLineDash([]);

  // Threshold label pill inside scope
  const labelText = `${fmtInt(ppm)} ppm`;
  ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tw = ctx.measureText(labelText).width + 14;
  ctx.fillStyle = 'rgba(24, 19, 6, 0.88)';
  ctx.strokeStyle = 'rgba(234, 179, 8, 0.6)';
  ctx.lineWidth = 1;
  ctx.fillRect(w - tw - 10, threshY - 19, tw, 16);
  ctx.strokeRect(w - tw - 10, threshY - 19, tw, 16);
  ctx.fillStyle = '#facc15';
  ctx.fillText(labelText, w - tw - 3, threshY - 8);
  ctx.restore();

  // Draw glowing peak capture flares where spikes punched above threshold
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  for (const sp of optical.mineSpikes) {
    const sx = sp.xNorm * w;
    const sy = Math.max(10, threshY - 10 * sp.amp);
    const rg = ctx.createRadialGradient(sx, sy, 1, sx, sy, 14 * sp.life + 4);
    rg.addColorStop(0, `rgba(255,255,255,${sp.life.toFixed(3)})`);
    rg.addColorStop(0.35, `rgba(0,229,153,${(sp.life * 0.8).toFixed(3)})`);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.beginPath();
    ctx.arc(sx, sy, 14 * sp.life + 4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function mixRgb(c1, c2, k) {
  const u = clamp(k, 0, 1);
  return [Math.round(lerp(c1[0], c2[0], u)), Math.round(lerp(c1[1], c2[1], u)), Math.round(lerp(c1[2], c2[2], u))];
}
const rgba = (rgb, a) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a.toFixed(3)})`;

function getLaserPalette(mult) {
  const MINT = [0, 229, 153], CYAN = [56, 226, 248], GOLD = [245, 184, 24], CRIMSON = [244, 63, 94];
  if (mult <= 3.5) {
    const k = (mult - 1) / 2.5;
    return { primary: mixRgb(MINT, [45, 240, 138], k), secondary: mixRgb(CYAN, GOLD, k * 0.4), rim: CRIMSON };
  }
  if (mult <= 7.0) {
    const k = (mult - 3.5) / 3.5;
    return { primary: mixRgb([45, 240, 138], GOLD, k), secondary: mixRgb(CYAN, CRIMSON, k * 0.65), rim: CRIMSON };
  }
  const k = clamp((mult - 7.0) / 3.0, 0, 1);
  return { primary: mixRgb(GOLD, CRIMSON, k), secondary: mixRgb([251, 146, 60], CRIMSON, k), rim: CRIMSON };
}

function triggerOpticalPulse(kind = 'subproof') {
  const map = { subproof: [0, 229, 153], fomo: [234, 179, 8], decay: [244, 63, 94], slice: [56, 189, 248] };
  optical.pulses.push({ p: 0, rgb: map[kind] || map.subproof });
}

function drawOpticalEmitter(ctx, x, y, tx, ty, rgb, time) {
  const ang = Math.atan2(ty - y, tx - x);
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);

  const grad = ctx.createLinearGradient(-28, -20, 30, 20);
  grad.addColorStop(0, 'rgba(20, 32, 42, 0.96)');
  grad.addColorStop(0.5, 'rgba(38, 56, 72, 0.92)');
  grad.addColorStop(1, 'rgba(10, 16, 22, 0.98)');
  ctx.fillStyle = grad;
  ctx.strokeStyle = 'rgba(170, 225, 210, 0.28)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(-34, -19, 52, 38, 6);
  else ctx.rect(-34, -19, 52, 38);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = i === 2 ? rgba(rgb, 0.78) : 'rgba(180, 225, 215, 0.22)';
    ctx.lineWidth = i === 2 ? 1.5 : 1;
    ctx.beginPath();
    ctx.ellipse(18 + i * 2.6, 0, 6.5 - i * 1.1, 15 - i * 3, 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  const pulse = 0.78 + 0.22 * Math.sin(time * 4.5);
  const g = ctx.createRadialGradient(22, 0, 1, 22, 0, 22);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.32, rgba(rgb, 0.9 * pulse));
  g.addColorStop(1, rgba(rgb, 0));
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(22, 0, 22, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawOpticalBeam(ctx, x1, y1, x2, y2, rgb, boost) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  const layers = [
    { w: 22 * boost, a0: 0.26, a1: 0.05 },
    { w: 7 * boost, a0: 0.62, a1: 0.18 },
    { w: 1.8 * boost, a0: 0.96, a1: 0.45, core: true },
  ];
  for (const L of layers) {
    const g = ctx.createLinearGradient(x1, y1, x2, y2);
    g.addColorStop(0, L.core ? `rgba(240,255,250,${L.a0})` : rgba(rgb, L.a0));
    g.addColorStop(0.7, L.core ? `rgba(220,255,245,${L.a1})` : rgba(rgb, L.a1));
    g.addColorStop(1, rgba(rgb, 0));
    ctx.strokeStyle = g;
    ctx.lineWidth = L.w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

function renderWaferFrame(ts) {
  const dt = Math.min(0.05, (ts - (optical.lastTs || ts)) / 1000);
  optical.lastTs = ts;

  const canvas = document.getElementById('waferViewport');
  if (canvas && canvas.offsetParent !== null) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (state.fxEnabled) {
      optical.t += dt;
    }
    optical.fomo = lerp(optical.fomo, optical.target.fomo, 0.1);
    optical.mintedPct = lerp(optical.mintedPct, optical.target.mintedPct, 0.08);
    optical.decayedPct = lerp(optical.decayedPct, optical.target.decayedPct, 0.08);
    optical.smoothMX = lerp(optical.smoothMX, optical.mouseX, 0.09);
    optical.smoothMY = lerp(optical.smoothMY, optical.mouseY, 0.09);

    const pal = getLaserPalette(optical.fomo);
    const cx = w * 0.5;
    const cy = h * 0.53;
    const rx = Math.min(w * 0.43, h * 0.58);
    const ry = rx * 0.56;

    // 1. Subtle bench floor grid
    ctx.strokeStyle = 'rgba(130, 200, 190, 0.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 24; x < w; x += 36) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = 24; y < h; y += 36) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();

    // 2. Ambient wafer underglow
    const glow = ctx.createRadialGradient(cx, cy, rx * 0.06, cx, cy, rx * 1.2);
    glow.addColorStop(0, rgba(pal.primary, 0.24));
    glow.addColorStop(0.55, rgba(pal.secondary, 0.08));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * 1.3, ry * 1.3, 0, 0, Math.PI * 2);
    ctx.fill();

    // 3. Outer rings & 72 precision ticks
    ctx.save();
    ctx.translate(cx, cy);

    // Crimson decay compression wall (shrinks inward as decayed% rises)
    const decayRingScale = clamp(1.07 - (optical.decayedPct / 100) * 0.26, 0.74, 1.07);
    ctx.strokeStyle = rgba(pal.rim, 0.42 + 0.16 * Math.sin(optical.t * 2.8));
    ctx.lineWidth = 1.6;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * decayRingScale, ry * decayRingScale, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(170, 225, 215, 0.18)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx * 1.13, ry * 1.13, 0, 0, Math.PI * 2);
    ctx.stroke();

    const rot = optical.t * (0.05 + (optical.fomo - 1) * 0.025);
    for (let i = 0; i < 72; i++) {
      const a = (i / 72) * Math.PI * 2 + rot;
      const major = i % 6 === 0;
      ctx.strokeStyle = major ? rgba(pal.primary, 0.46) : 'rgba(160, 215, 205, 0.16)';
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * rx * (major ? 1.08 : 1.11), Math.sin(a) * ry * (major ? 1.08 : 1.11));
      ctx.lineTo(Math.cos(a) * rx * 1.15, Math.sin(a) * ry * 1.15);
      ctx.stroke();
    }

    // 4. Clipped Silicon Wafer + Isometric Die Grid
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    const disc = ctx.createRadialGradient(0, 0, rx * 0.05, 0, 0, rx);
    disc.addColorStop(0, 'rgba(18, 36, 40, 0.94)');
    disc.addColorStop(0.65, 'rgba(9, 18, 25, 0.96)');
    disc.addColorStop(1, 'rgba(5, 10, 14, 0.99)');
    ctx.fillStyle = disc;
    ctx.fill();
    ctx.strokeStyle = rgba(pal.primary, 0.55);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.clip();

    const scanSpd = (optical.target.mining ? 2.4 : 0.65) * (0.8 + optical.fomo * 0.22);
    const fxLocal = (Math.sin(optical.t * scanSpd) * 0.22 + (optical.smoothMX - 0.5) * 0.42) * rx;
    const fyLocal = (Math.cos(optical.t * scanSpd * 0.78) * 0.20 + (optical.smoothMY - 0.5) * 0.36) * ry;

    const N = 6;
    const cw = (rx * 1.52) / (N * 2);
    const ch = (ry * 1.52) / (N * 2);
    const mintedR = Math.sqrt(clamp(Math.max(0.06, optical.mintedPct / 100), 0.06, 0.85));
    const decayStartR = Math.sqrt(clamp(1 - optical.decayedPct / 100, 0.38, 0.96));

    for (let gx = -N; gx <= N; gx++) {
      for (let gy = -N; gy <= N; gy++) {
        const ix = (gx - gy) * cw * 0.72;
        const iy = (gx + gy) * ch * 0.72;
        const dist = Math.hypot(ix / rx, iy / ry);
        if (dist > 0.96) continue;

        const dFocal = Math.hypot((ix - fxLocal) / rx, (iy - fyLocal) / ry);
        const hot = Math.max(0, 1 - dFocal * 2.8);

        let fill = 'rgba(20, 38, 46, 0.48)';
        let stroke = 'rgba(105, 180, 170, 0.2)';

        if (dist <= mintedR) {
          fill = rgba(pal.primary, 0.22 + hot * 0.38);
          stroke = rgba(pal.primary, 0.55 + hot * 0.4);
        } else if (dist >= decayStartR) {
          const fl = 0.55 + 0.45 * Math.sin(optical.t * 4.0 + gx * 1.9 + gy * 2.1);
          fill = rgba(pal.rim, 0.16 * fl);
          stroke = rgba(pal.rim, 0.42 * fl);
        } else if (hot > 0.04) {
          fill = rgba(pal.secondary, hot * 0.34);
          stroke = rgba(pal.primary, 0.3 + hot * 0.58);
        }

        const hw = cw * 0.64, hh = ch * 0.64;
        ctx.fillStyle = fill;
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(ix, iy - hh);
        ctx.lineTo(ix + hw, iy);
        ctx.lineTo(ix, iy + hh);
        ctx.lineTo(ix - hw, iy);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Interference ripple waves from focal spot
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) {
      const ph = (optical.t * (0.5 + optical.fomo * 0.07) + k / 3) % 1;
      const wr = ph * rx * 0.86;
      ctx.strokeStyle = rgba(pal.primary, (1 - ph) * 0.34);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(fxLocal, fyLocal, wr, wr * 0.56, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Reticle crosshairs
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = 'rgba(190, 240, 230, 0.24)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(-rx, 0); ctx.lineTo(rx, 0);
    ctx.moveTo(0, -ry); ctx.lineTo(0, ry);
    ctx.stroke();
    ctx.restore(); // end wafer clip

    // Event shockwaves
    for (let i = optical.pulses.length - 1; i >= 0; i--) {
      const p = optical.pulses[i];
      p.p += 0.028;
      if (p.p >= 1) { optical.pulses.splice(i, 1); continue; }
      ctx.strokeStyle = rgba(p.rgb, (1 - p.p) * 0.78);
      ctx.lineWidth = 2.5 * (1 - p.p * 0.5);
      ctx.beginPath();
      ctx.ellipse(0, 0, rx * (0.15 + p.p * 1.15), ry * (0.15 + p.p * 1.15), 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore(); // end translate(cx, cy)

    // 5. Dual Corner Emitters & Crossing Volumetric Lasers
    const scanSpd2 = (optical.target.mining ? 2.4 : 0.65) * (0.8 + optical.fomo * 0.22);
    const fx = cx + (Math.sin(optical.t * scanSpd2) * 0.22 + (optical.smoothMX - 0.5) * 0.42) * rx;
    const fy = cy + (Math.cos(optical.t * scanSpd2 * 0.78) * 0.20 + (optical.smoothMY - 0.5) * 0.36) * ry;
    const L1 = { x: 42, y: 74 };
    const L2 = { x: w - 42, y: 74 };
    const ext = (ox, oy, px, py, m) => ({ x: ox + (px - ox) * m, y: oy + (py - oy) * m });
    const e1 = ext(L1.x, L1.y, fx, fy, 1.52);
    const e2 = ext(L2.x, L2.y, fx, fy, 1.52);
    const boost = 0.95 + (optical.fomo / 10) * 0.35 + (optical.target.mining ? 0.2 : 0);

    drawOpticalEmitter(ctx, L1.x, L1.y, fx, fy, pal.primary, optical.t);
    drawOpticalEmitter(ctx, L2.x, L2.y, fx, fy, pal.secondary, optical.t + 1.4);
    drawOpticalBeam(ctx, L1.x, L1.y, e1.x, e1.y, pal.primary, boost);
    drawOpticalBeam(ctx, L2.x, L2.y, e2.x, e2.y, pal.secondary, boost);

    // Focal Star Flare + Anamorphic Streak
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const fr = 32 + 9 * Math.sin(optical.t * 9);
    const fg = ctx.createRadialGradient(fx, fy, 1, fx, fy, fr);
    fg.addColorStop(0, 'rgba(255,255,255,0.98)');
    fg.addColorStop(0.24, rgba(pal.primary, 0.85));
    fg.addColorStop(0.58, rgba(pal.secondary, 0.28));
    fg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.arc(fx, fy, fr, 0, Math.PI * 2);
    ctx.fill();

    const sw = fr * 3.1;
    const sg = ctx.createLinearGradient(fx - sw, fy, fx + sw, fy);
    sg.addColorStop(0, 'rgba(255,255,255,0)');
    sg.addColorStop(0.5, rgba(pal.primary, 0.65));
    sg.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(fx - sw, fy - 1.3, sw * 2, 2.6);
    ctx.restore();

    // 6. Outer Rim Ablation Sparks (21M/hr + FOMO decay visualization)
    const rate = clamp(0.25 + (optical.fomo / 10) * 0.65, 0.25, 0.9);
    if (state.fxEnabled && optical.sparks.length < 44 && Math.random() < rate) {
      const a = Math.random() * Math.PI * 2;
      optical.sparks.push({
        x: cx + Math.cos(a) * rx * 0.98,
        y: cy + Math.sin(a) * ry * 0.98,
        vx: Math.cos(a) * (0.3 + Math.random() * 0.6),
        vy: Math.sin(a) * 0.3 - (0.4 + Math.random() * 0.65),
        life: 1,
        dec: 0.012 + Math.random() * 0.014,
        sz: 1.2 + Math.random() * 1.8,
      });
    }
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = optical.sparks.length - 1; i >= 0; i--) {
      const s = optical.sparks[i];
      if (state.fxEnabled) { s.x += s.vx; s.y += s.vy; s.life -= s.dec; }
      if (s.life <= 0) { optical.sparks.splice(i, 1); continue; }
      ctx.fillStyle = rgba(s.life > 0.5 ? pal.rim : pal.primary, s.life * 0.78);
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.sz * s.life, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Advance shared clock even when on Mine tab (where #waferViewport is hidden)
  if ((!canvas || canvas.offsetParent === null) && state.fxEnabled) {
    optical.t += dt;
  }
  drawMineRadar(dt);
  drawMineOscilloscope(dt);

  optical.rafId = requestAnimationFrame(renderWaferFrame);
}

function syncOpticalTargets(tk) {
  const max = Number(tk?.max) || PROTOCOL_MAX_SUPPLY;
  const minted = Number(tk?.minted) || 0;
  const decayed = Number(tk?.decayed) || 0;
  const mult = activeFomoMultiplier(tk);
  optical.target.fomo = mult;
  optical.target.mintedPct = max > 0 ? (minted / max) * 100 : 0;
  optical.target.decayedPct = tk ? (decayed / max) * 100 : clamp(12 + (mult - 1) * 4.5, 12, 55);
  optical.target.mining = Boolean(state.miner?.active);
}

/* ---------------- Demo Data (Corrected to real 21B supply & 21M/hr decay) ---------------- */
function demoData() {
  const now = Math.floor(Date.now() / 1000);
  const sellers = [
    '0x8ba1f109551bd432803012645ac136ddd64dba72',
    '0xde0b295669a9fd93d5f28d9ec85e40f4cb697bae',
    '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed',
    '0xdbf03b407c01e7cd3cbe72d353a938bdc120c042',
  ];
  const listings = [100000, 100000, 250000, 500000, 100000, 1000000, 75000, 300000].map((amt, i) => {
    const per100k = [0.42, 0.45, 0.44, 0.47, 0.51, 0.49, 0.55, 0.52][i];
    return {
      id: 'lst_demo_' + (i + 1), tick: TICK, seller: i === 1 ? DEMO_ACCOUNT : sellers[i % 4],
      custody: '0x2222222222222222222222222222222222222222', amt: String(amt),
      tranche: i % 3 === 0 ? 'tr_' + 'ab'.repeat(32) : null,
      priceWei: ethToWei(String((per100k * amt) / 100000)), status: 'active',
      createdBlock: 23450000 - i * 137, expiresBlock: 23500000, buyer: null, paymentTx: null,
    };
  });
  const tranches = [100000, 100000, 50000, 250000].map((amt, i) => ({
    id: 'tr_' + (i + 10).toString(16).repeat(32), owner: DEMO_ACCOUNT, amt: String(amt),
    lockedByDeposit: i === 3 ? 'dep_demo_1' : null, lockedByListing: i === 1 ? 'lst_demo_2' : null,
  }));
  return {
    config: {
      chainId: 1, tick: TICK,
      wrapperAddress: CFG.wrapperAddress || '0xde667d41e83b395a29c305260abd28b7cd42db6d',
      marketCustody: '0x2222222222222222222222222222222222222222',
      custodyAddress: '0x3333333333333333333333333333333333333333',
      genesisDeployed: true, bridgeOpen: false, marketOpen: true, marketClosedReason: null,
    },
    overview: {
      chainId: 1, tipBlock: 23451234, tipTimestamp: now,
      stateRoot: '0x7a9f3e8c41b0d92e54f1c83a6d20b7e49c1a5f82d3e07b6a19c4e2f80a13c3e2',
      tokens: [{
        tick: TICK,
        max: '21000000000',           // 21B total initial cap
        lim: '100000',                // 100k per standard lot
        minted: '412500000',          // 412.5M minted (1.96% of 21B)
        decayed: '6428000000',        // 6.428B decayed/burned (30.61% of 21B)
        timeDecayed: '3780000000',    // 3.78B time decay
        activityDecayed: '2148000000',// 2.148B FOMO extra decay
        epochBurned: '500000000',     // 500M epoch burn
        remaining: '14159500000',     // 14.1595B remaining
        effectiveFinalSupplyEstimate: '940000000', // 940M (inside 600M-1.2B target band)
        progressPct: 1.96,
        ppm: 136240, rollingRateLotsPerHour: 412, fomoAlpha: 3.4, currentEpochBurnBps: 340,
        subs: 128, holderCount: 1284, drift: 32, delay: 5, maxMintAmount: '100000', exhausted: false,
      }],
    },
    holders: sellers.concat([DEMO_ACCOUNT]).map((address, i) => ({
      rank: i + 1, address, balance: String(42000000 - i * 7300000),
    })),
    totalHolders: 1284,
    addressData: {
      address: DEMO_ACCOUNT, balances: { [TICK]: '125000' }, trancheBalances: { [TICK]: '500000' },
      totalBalances: { [TICK]: '625000' }, tranches: { [TICK]: tranches },
      deposits: [{
        dep: 'dep_demo_1', tick: TICK, from: DEMO_ACCOUNT,
        custody: '0x3333333333333333333333333333333333333333', amt: '250000',
        tranche: tranches[3].id, status: 'locked', blockNumber: 23449800, txHash: '0x' + 'cd'.repeat(32),
      }],
    },
    marketStats: {
      tick: TICK, marketOpen: true, marketClosedReason: null,
      floorPriceWei: ethToWei('0.4125'), floorPer100000Wei: ethToWei('0.42'),
      volumeWei: ethToWei('128.4'), listed: listings.length, sales: 342,
    },
    listings,
    activity: [
      { type: 'sale', listingId: 'lst_demo_90', seller: sellers[0], buyer: sellers[1], amt: '100000', priceWei: ethToWei('0.41'), blockNumber: 23451190, txHash: '0x' + 'ef'.repeat(32) },
      { type: 'listed', listingId: 'lst_demo_8', seller: sellers[3], buyer: null, amt: '300000', priceWei: ethToWei('1.56'), blockNumber: 23451102, txHash: '0x' + '12'.repeat(32) },
      { type: 'cancelled', listingId: 'lst_demo_77', seller: sellers[2], buyer: null, amt: '100000', priceWei: ethToWei('0.6'), blockNumber: 23450980, txHash: '0x' + '34'.repeat(32) },
    ],
    reserve: {
      tick: TICK, custody: '0x3333333333333333333333333333333333333333',
      custodyBalance: '12500000', custodyTrancheTotal: '3000000', custodyTotal: '15500000',
      wrappedSupply: '15000000', fullyBacked: true, surplus: '500000', source: 'onchain', official: true,
    },
  };
}
function applyDemo() {
  const d = demoData();
  state.config = d.config; state.overview = d.overview; state.holders = d.holders;
  state.totalHolders = d.totalHolders; state.addressData = d.addressData;
  state.marketStats = d.marketStats; state.listings = d.listings; state.activity = d.activity;
  state.reserve = d.reserve; state.reserveError = null; state.apiError = null;
  state.myListings = d.listings.filter((l) => l.seller === DEMO_ACCOUNT);
}

/* ---------------- API ---------------- */
async function api(path) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 9000);
  try {
    const res = await fetch(API_BASE + path, { signal: ctl.signal, headers: { accept: 'application/json' } });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `HTTP ${res.status}`);
    return body;
  } finally { clearTimeout(timer); }
}
async function loadCore() {
  if (state.demo) { applyDemo(); return; }
  try {
    state.config = await api('/api/config').catch(() => state.config);
    state.overview = await api('/api/overview');
    state.apiError = null;
    const tk = token();
    if (tk) {
      const detail = await api(`/api/tokens/${encodeURIComponent(TICK)}`).catch(() => null);
      if (detail) { state.holders = detail.holders || []; state.totalHolders = detail.totalHolders ?? null; }
    }
  } catch (e) { state.apiError = e.message || String(e); }
}
async function loadMarket() {
  if (state.demo) return;
  const [stats, listings, activity] = await Promise.all([
    api(`/api/market/stats?tick=${TICK}`).catch(() => null),
    api(`/api/market/listings?tick=${TICK}&status=active&sort=price-asc`).catch(() => null),
    api(`/api/market/activity?tick=${TICK}`).catch(() => null),
  ]);
  state.marketStats = stats;
  state.listings = listings?.listings || [];
  state.activity = activity?.activity || [];
  if (state.account) {
    const mine = await api(`/api/market/listings?tick=${TICK}&status=active&seller=${state.account}`).catch(() => null);
    state.myListings = mine?.listings || state.listings.filter((l) => l.seller?.toLowerCase() === state.account.toLowerCase());
  } else state.myListings = [];
}
async function loadAddress() {
  if (state.demo || !state.account) return;
  state.addressData = await api(`/api/address/${state.account}`).catch(() => null);
}
async function loadReserve() {
  if (state.demo) return;
  try { state.reserve = await api(`/api/reserve?tick=${TICK}`); state.reserveError = null; }
  catch (e) { state.reserve = null; state.reserveError = e.message || String(e); }
}

/* ---------------- Wallet ---------------- */
const eth = () => window.ethereum || null;
async function providerRequest(method, params = []) {
  if (!eth()) throw new Error(t('noWallet'));
  return eth().request({ method, params });
}
async function refreshWallet() {
  if (state.demo) { state.account = DEMO_ACCOUNT; state.chainId = 1; state.ethBalanceWei = ethToWei('2.5'); return; }
  if (!eth()) return;
  const accounts = await providerRequest('eth_accounts').catch(() => []);
  state.account = accounts?.[0] || null;
  const cid = await providerRequest('eth_chainId').catch(() => null);
  state.chainId = cid ? parseInt(cid, 16) : null;
  if (state.account) {
    const bal = await providerRequest('eth_getBalance', [state.account, 'latest']).catch(() => null);
    state.ethBalanceWei = bal ? BigInt(bal).toString() : null;
  }
}
async function connectWallet() {
  if (state.demo) { toast(t('demoBanner')); return; }
  if (!eth()) { toast(t('noWallet'), true); return; }
  try {
    const accounts = await providerRequest('eth_requestAccounts');
    state.account = accounts?.[0] || null;
    await refreshWallet();
    await Promise.all([loadAddress(), loadMarket()]);
    renderAll();
  } catch (e) { toast(e.message || String(e), true); }
}
async function sendInscription(obj) {
  if (state.demo) { toast(t('demoSent') + JSON.stringify(obj, null, 1)); return null; }
  if (!state.account) throw new Error(t('connectFirst'));
  const hash = await providerRequest('eth_sendTransaction', [{
    from: state.account, to: state.account, value: '0x0', data: inscriptionDataHex(obj),
  }]);
  toast(t('sentTx') + hash);
  return hash;
}
async function waitReceipt(hash, timeoutMs = 600000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const r = await providerRequest('eth_getTransactionReceipt', [hash]).catch(() => null);
    if (r) { if (r.status === '0x0') throw new Error('transaction reverted: ' + hash); return r; }
    await new Promise((res) => setTimeout(res, 3000));
  }
  throw new Error('timed out waiting for receipt: ' + hash);
}
const expectedChainId = () => Number(state.config?.chainId ?? state.overview?.chainId ?? CFG.chainId ?? 1);
const chainMismatch = () => !state.demo && state.chainId !== null && state.chainId !== expectedChainId();

/* ---------------- Shared Render Helpers ---------------- */
function statCard(value, label, sub = '') {
  return `<div class="stat"><span>${esc(label)}</span><b>${value}</b>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
}
function addrLink(a) {
  if (!a) return '—';
  return `<a class="mono" href="${explorer()}/address/${esc(a)}" target="_blank" rel="noopener" title="${esc(a)}">${esc(shortAddr(a))}</a>`;
}
function txLink(h) {
  if (!h) return '—';
  return `<a class="mono" href="${explorer()}/tx/${esc(h)}" target="_blank" rel="noopener" title="${esc(h)}">${esc(shortAddr(h))}</a>`;
}


function renderCountdownLock() {
  const opens = state.overview?.tokens?.[0]?.mintOpensAt;
  let el = document.getElementById('countdownLock');
  if (!opens || Date.now()/1000 >= opens) { el?.remove(); return; }
  const left = Math.max(0, opens - Math.floor(Date.now()/1000));
  const hh = String(Math.floor(left/3600)).padStart(2,'0');
  const mm = String(Math.floor(left%3600/60)).padStart(2,'0');
  const ss = String(left%60).padStart(2,'0');
  if (!el) {
    el = document.createElement('div'); el.id = 'countdownLock';
    el.style.cssText = 'position:fixed;inset:0;z-index:9999;background:#04070a;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem;color:#e6fff5;font-family:monospace';
    document.body.appendChild(el);
  }
  el.innerHTML = `<div style="letter-spacing:.3em;font-size:.8rem;color:#7ddbb8">QDECAY · QDCY</div><div style="font-size:4.5rem;font-weight:700">${hh}:${mm}:${ss}</div><div style="color:#9fb8ad">${lang==='zh'?'挖矿即将开始':'Mining opens soon'}</div>`;
}

function renderBanner() {
  renderCountdownLock();
  const el = $('#banner');
  let html = '', cls = 'banner';
  if (state.demo) html = `<span>${esc(t('demoBanner'))}</span>`;
  else if (state.apiError) {
    cls += ' error';
    html = `<span>${esc(t('apiDown'))} <span class="mono">(${esc(state.apiError)})</span></span>
      <button class="btn btn-sm" id="bannerRetry" type="button">${esc(t('retry'))}</button>`;
  } else if (state.overview?.tokens?.[0]?.mintOpensAt && Date.now()/1000 < state.overview.tokens[0].mintOpensAt) {
    const left = Math.max(0, state.overview.tokens[0].mintOpensAt - Math.floor(Date.now()/1000));
    const mm = String(Math.floor(left/60)).padStart(2,'0'), ss = String(left%60).padStart(2,'0');
    html = `<span>${lang==='zh' ? '合约已部署，挖矿倒计时' : 'Deployed. Mining opens in'} <strong>${mm}:${ss}</strong></span>`;
  } else if (!genesisDeployed()) {
    html = `<span>${esc(t('preGenesis'))}</span>`;
  } else if (chainMismatch()) { cls += ' error'; html = esc(t('wrongChain')); }

  el.className = html ? cls : 'banner hidden';
  el.innerHTML = html;
  $('#bannerRetry')?.addEventListener('click', async () => { await loadCore(); renderAll(); });
  $('#bannerDemo')?.addEventListener('click', () => setDemo(true));

  const tip = state.overview?.tipBlock;
  $('#footerMeta').textContent =
    `${state.demo ? 'demo' : 'api: ' + (API_BASE || location.origin)} · chain ${expectedChainId()}` +
    (tip != null && tip >= 0 ? ` · tip #${fmtInt(tip)}` : ' · pre-genesis');

  const auditLbl = $('#auditBtnLabel');
  if (auditLbl) {
    const root = state.overview?.stateRoot || state.config?.stateRoot;
    auditLbl.textContent = root
      ? `ROOT ${root.slice(0, 6)}…${root.slice(-4)}`
      : (tip != null && tip >= 0 ? `TIP #${fmtInt(tip)}` : (lang === 'zh' ? '可复验账本' : 'LEDGER'));
  }

  const lockBadge = $('#marketLockBadge');
  if (lockBadge) lockBadge.classList.toggle('hidden', marketOpen());

  const fxBtn = $('#fxToggle');
  if (fxBtn) {
    fxBtn.textContent = state.fxEnabled ? 'FX ●' : 'FX ○';
    fxBtn.classList.toggle('on', state.fxEnabled);
  }


  const cb = $('#connectBtn');
  cb.textContent = state.account ? shortAddr(state.account) : t('connect');
}

/* ---------------- Interactive 21B SVG Dual-Track Chart ---------------- */
function buildChartModel(tk) {
  const fomoMult = activeFomoMultiplier(tk);
  const sim = simulateCompression(tk, fomoMult);
  const max = sim.max;
  const minted = sim.minted;
  const decayed = Number(tk?.decayed) || 0;
  const estFinal = sim.projectedFinal;
  const effCapNow = Math.max(minted, max - decayed);
  const steps = 24;

  if (state.chartMode === 'supply') {
    const pts = [];
    const nowIdx = tk ? Math.max(2, Math.min(steps - 5, Math.round((decayed / max) * (steps * 0.85)))) : 0;
    for (let i = 0; i <= steps; i++) {
      let mVal, capVal;
      if (i <= nowIdx && nowIdx > 0) {
        const p = i / nowIdx;
        mVal = minted * Math.pow(p, 1.25);
        capVal = max - decayed * Math.pow(p, 1.08);
      } else {
        const p = (i - nowIdx) / Math.max(1, steps - nowIdx);
        mVal = minted + (estFinal - minted) * Math.pow(p, 0.85);
        capVal = effCapNow - (effCapNow - estFinal) * Math.pow(p, 0.72 + (fomoMult / 10) * 0.25);
      }
      const hrOffset = Math.round((i / steps) * (sim.hoursLeft + (tk ? 85 : 0)));
      pts.push({
        xLabel: i === nowIdx && tk ? (lang === 'zh' ? '当前' : 'NOW')
          : (i === steps ? (lang === 'zh' ? '收敛终点' : 'FINAL') : `H+${hrOffset}`),
        primary: mVal,
        secondary: capVal,
        isNow: tk && i === nowIdx,
      });
    }
    return {
      maxY: max,
      minY: 0,
      pts,
      primaryLabel: t('chartMintLine'),
      secondaryLabel: t('chartCapLine'),
      formatY: (v) => fmtCompact(v),
      bandLow: 600_000_000,
      bandHigh: 1_200_000_000,
    };
  }

  if (state.chartMode === 'burn') {
    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const activity = i / steps;
      const mult = 1 + 9 * Math.pow(activity, 1.3);
      pts.push({
        xLabel: `${(1 + 9 * activity).toFixed(1)}×`,
        primary: BASE_HOURLY_DECAY * mult,
        secondary: BASE_HOURLY_DECAY,
        isNow: Math.abs(mult - fomoMult) < 0.45,
      });
    }
    return {
      maxY: BASE_HOURLY_DECAY * 10.6,
      minY: 0,
      pts,
      primaryLabel: lang === 'zh' ? 'FOMO 实时衰减 / 时' : 'FOMO Decay / hr',
      secondaryLabel: lang === 'zh' ? '基础衰减 (2,100万/时)' : 'Base Decay (21M/hr)',
      formatY: (v) => fmtCompact(v) + '/h',
    };
  }

  const eta = computeRtx4070Eta(tk);
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const load = i / steps;
    const sec = 25 + 155 * Math.pow(load, 1.85);
    pts.push({
      xLabel: `${Math.round(load * 100)}%`,
      primary: sec,
      secondary: 30,
      isNow: Math.abs(sec - clamp(eta.seconds, 28, 175)) < 8,
    });
  }
  return {
    maxY: 195, minY: 0, pts,
    primaryLabel: lang === 'zh' ? 'GPU 单张耗时 (秒)' : 'GPU Time / Lot (s)',
    secondaryLabel: lang === 'zh' ? '平稳基准 (30秒)' : 'Smooth Baseline (30s)',
    formatY: (v) => `${Math.round(v)}s`,
  };
}

function renderChartCard(tk) {
  const model = buildChartModel(tk);
  const fomoMult = activeFomoMultiplier(tk);
  const sim = simulateCompression(tk, fomoMult);
  const eta = computeRtx4070Eta(tk);

  const W = 860, H = 220, padL = 68, padR = 22, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i) => padL + (i / (model.pts.length - 1)) * plotW;
  // Use gentle sqrt compression in Supply mode so 600M-1.2B band vs 21B cap are both super readable!
  const mapVal = (v) => state.chartMode === 'supply'
    ? Math.sqrt(Math.max(0, v)) / Math.sqrt(Math.max(1, model.maxY))
    : (v - model.minY) / Math.max(1, model.maxY - model.minY);
  const yAt = (v) => padT + plotH - mapVal(v) * plotH;

  const primaryPath = model.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.primary).toFixed(1)}`).join(' ');
  const areaPath = `${primaryPath} L${xAt(model.pts.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;
  const secondaryPath = model.pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.secondary).toFixed(1)}`).join(' ');

  const gridVals = state.chartMode === 'supply'
    ? [0, 600_000_000, 1_200_000_000, 6_000_000_000, 12_000_000_000, 21_000_000_000]
    : [0, 0.25, 0.5, 0.75, 1].map((g) => model.minY + (model.maxY - model.minY) * g);

  const gridLines = gridVals.map((val) => {
    const y = yAt(val).toFixed(1);
    return `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="rgba(255,255,255,0.065)" stroke-dasharray="3 4"/>
      <text x="${padL - 8}" y="${Number(y) + 3}" text-anchor="end" fill="#6c8093" font-size="10" font-family="ui-monospace,monospace">${esc(model.formatY(val))}</text>`;
  }).join('');

  const xTicks = [0, 6, 12, 18, model.pts.length - 1].map((idx) => {
    const p = model.pts[idx];
    return `<text x="${xAt(idx).toFixed(1)}" y="${H - 6}" text-anchor="middle" fill="#6c8093" font-size="10" font-family="ui-monospace,monospace">${esc(p.xLabel)}</text>`;
  }).join('');

  const bandSvg = model.bandLow != null
    ? `<rect x="${padL}" y="${yAt(model.bandHigh).toFixed(1)}" width="${plotW}" height="${Math.max(4, yAt(model.bandLow) - yAt(model.bandHigh)).toFixed(1)}" fill="rgba(0,229,153,0.08)" stroke="rgba(0,229,153,0.22)" stroke-width="0.6"/>`
    : '';

  const nowIdx = model.pts.findIndex((p) => p.isNow);
  const nowMarker = nowIdx >= 0
    ? `<line x1="${xAt(nowIdx).toFixed(1)}" y1="${padT}" x2="${xAt(nowIdx).toFixed(1)}" y2="${padT + plotH}" stroke="rgba(234,179,8,0.5)" stroke-dasharray="2 3"/>
       <circle cx="${xAt(nowIdx).toFixed(1)}" cy="${yAt(model.pts[nowIdx].primary).toFixed(1)}" r="4.5" fill="#00e599" stroke="#04070a" stroke-width="2"/>`
    : '';

  return `
  <div class="chart-card" id="chartCardRoot">
    <div class="chart-header">
      <div>
        <div class="eyebrow">${esc(t('chartTitle'))}</div>
        <div class="chart-readout" id="chartReadout" style="margin-top:.25rem">
          <span class="legend-item"><i class="swatch swatch-mint"></i>${esc(model.primaryLabel)}</span>
          <span class="legend-item"><i class="swatch swatch-decay"></i>${esc(model.secondaryLabel)}</span>
          <span class="muted">· ${esc(t('chartHoverHint'))}</span>
        </div>
      </div>
      <div class="chart-tabs" role="tablist">
        <button class="chart-tab ${state.chartMode === 'supply' ? 'active' : ''}" data-chart="supply" type="button">${esc(t('chartTabSupply'))}</button>
        <button class="chart-tab ${state.chartMode === 'burn' ? 'active' : ''}" data-chart="burn" type="button">${esc(t('chartTabBurn'))}</button>
        <button class="chart-tab ${state.chartMode === 'diff' ? 'active' : ''}" data-chart="diff" type="button">${esc(t('chartTabDiff'))}</button>
      </div>
    </div>

    <div class="chart-stage">
      <svg class="chart-svg" id="decayChartSvg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">
        <defs>
          <linearGradient id="mintAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#00e599" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#00e599" stop-opacity="0.01"/>
          </linearGradient>
          <filter id="mintGlow" x="-10%" y="-20%" width="120%" height="140%">
            <feGaussianBlur stdDeviation="2.4" result="blur"/>
            <feMerge><feMergeNode in="blur"/><feMergeNode in="SourceGraphic"/></feMerge>
          </filter>
        </defs>
        ${bandSvg}
        ${gridLines}
        <path d="${areaPath}" fill="url(#mintAreaGrad)"/>
        <path d="${secondaryPath}" fill="none" stroke="#f43f5e" stroke-width="1.8" stroke-dasharray="5 4" opacity="0.88"/>
        <path d="${primaryPath}" fill="none" stroke="#00e599" stroke-width="2.5" filter="url(#mintGlow)"/>
        ${nowMarker}
        ${xTicks}
        <line id="chartCrossX" x1="0" y1="${padT}" x2="0" y2="${padT + plotH}" stroke="rgba(255,255,255,0.32)" stroke-dasharray="2 2" opacity="0"/>
        <circle id="chartDot1" cx="0" cy="0" r="4.2" fill="#00e599" stroke="#04070a" stroke-width="1.5" opacity="0"/>
        <circle id="chartDot2" cx="0" cy="0" r="3.8" fill="#f43f5e" stroke="#04070a" stroke-width="1.5" opacity="0"/>
        <rect id="chartHitbox" x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" fill="transparent" style="cursor:crosshair"/>
      </svg>
    </div>

    <div class="chart-footer-bar">
      <div class="chart-foot-cell">
        <span>${esc(t('timeDecay'))}</span>
        <b>${tk ? fmtCompact(tk.timeDecayed) : '2,100 万/时'} ${esc(TICK)}</b>
      </div>
      <div class="chart-foot-cell">
        <span>${esc(t('activityDecay'))}</span>
        <b class="decay">${tk ? fmtCompact(tk.activityDecayed) : fmtCompact(sim.hourlyDecay)} ${tk ? esc(TICK) : '/h'}</b>
      </div>
      <div class="chart-foot-cell">
        <span>${esc(t('simFinalSupply'))}</span>
        <b class="mint">${fmtCompact(sim.hourlyDecay)}/h</b>
      </div>
      <div class="chart-foot-cell">
        <span>${esc(t('rtx4070Est'))}</span>
        <b class="gold">${esc(eta.text)} · ${esc(t(eta.level === 'congested' ? 'netCongested' : eta.level === 'active' ? 'netActive' : 'netSmooth'))}</b>
      </div>
    </div>
  </div>`;
}

function bindChartInteractions(tk) {
  const root = $('#chartCardRoot');
  if (!root) return;
  root.querySelectorAll('[data-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartMode = btn.dataset.chart;
      refreshChartSection(tk);
    });
  });

  const svg = $('#decayChartSvg');
  const hit = $('#chartHitbox');
  if (!svg || !hit) return;

  const model = buildChartModel(tk);
  const W = 860, H = 220, padL = 68, padR = 22, padT = 16, padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const xAt = (i) => padL + (i / (model.pts.length - 1)) * plotW;
  const mapVal = (v) => state.chartMode === 'supply'
    ? Math.sqrt(Math.max(0, v)) / Math.sqrt(Math.max(1, model.maxY))
    : (v - model.minY) / Math.max(1, model.maxY - model.minY);
  const yAt = (v) => padT + plotH - mapVal(v) * plotH;

  const showHover = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / Math.max(1, rect.width)) * W;
    const clamped = clamp(relX, padL, W - padR);
    const idx = Math.round(((clamped - padL) / plotW) * (model.pts.length - 1));
    const pt = model.pts[idx];
    if (!pt) return;

    const cx = xAt(idx).toFixed(1);
    const cy1 = yAt(pt.primary).toFixed(1);
    const cy2 = yAt(pt.secondary).toFixed(1);
    const cross = $('#chartCrossX'), d1 = $('#chartDot1'), d2 = $('#chartDot2');
    if (cross) { cross.setAttribute('x1', cx); cross.setAttribute('x2', cx); cross.setAttribute('opacity', '1'); }
    if (d1) { d1.setAttribute('cx', cx); d1.setAttribute('cy', cy1); d1.setAttribute('opacity', '1'); }
    if (d2) { d2.setAttribute('cx', cx); d2.setAttribute('cy', cy2); d2.setAttribute('opacity', '1'); }

    const readout = $('#chartReadout');
    if (readout) {
      readout.innerHTML = `
        <span class="gold">${esc(pt.xLabel)}</span>
        <span class="legend-item"><i class="swatch swatch-mint"></i>${esc(model.primaryLabel)}: <b class="mint">${esc(model.formatY(pt.primary))}</b></span>
        <span class="legend-item"><i class="swatch swatch-decay"></i>${esc(model.secondaryLabel)}: <b class="decay">${esc(model.formatY(pt.secondary))}</b></span>`;
    }
  };
  const hideHover = () => {
    $('#chartCrossX')?.setAttribute('opacity', '0');
    $('#chartDot1')?.setAttribute('opacity', '0');
    $('#chartDot2')?.setAttribute('opacity', '0');
  };

  hit.addEventListener('mousemove', (e) => showHover(e.clientX));
  hit.addEventListener('touchmove', (e) => { if (e.touches?.[0]) showHover(e.touches[0].clientX); }, { passive: true });
  hit.addEventListener('mouseleave', hideHover);
}

function refreshChartSection(tk) {
  const slot = $('#overviewChartSlot');
  if (!slot) return;
  slot.innerHTML = renderChartCard(tk);
  bindChartInteractions(tk);
}

/* ---------------- Overview: Direction C Optical Lithography Cockpit ---------------- */
function busThemeVars(mult) {
  const dur = clamp(2.8 - ((mult - 1) / 9) * 2.15, 0.65, 2.8).toFixed(2) + 's';
  if (mult >= 6.5) return { accent: '#f43f5e', glow: 'rgba(244, 63, 94, 0.34)', dur, cls: 'decay' };
  if (mult >= 2.8) return { accent: '#eab308', glow: 'rgba(234, 179, 8, 0.30)', dur, cls: 'gold' };
  return { accent: '#00e599', glow: 'rgba(0, 229, 153, 0.30)', dur, cls: 'mint' };
}

function renderBurnLedSegments(bps, mult) {
  // Map epoch burn bps + FOMO multiplier (1x..10x) cleanly to 16 LED bars
  const bpsNorm = clamp(Number(bps || 0) / 800, 0, 1);
  const fomoNorm = clamp((mult - 1) / 9, 0, 1);
  const lit = clamp(Math.round(2 + fomoNorm * 11 + bpsNorm * 3), 1, 16);
  return Array.from({ length: 16 }, (_, idx) => {
    const lv = idx < 8 ? 'lv-mint' : idx < 12 ? 'lv-gold' : 'lv-decay';
    return `<i class="led-seg ${lv} ${idx < lit ? 'on' : ''}"></i>`;
  }).join('');
}

function renderOverview() {
  const el = $('#panel-overview');
  const tk = token();
  const isLive = Boolean(tk);
  const fomoMult = activeFomoMultiplier(tk);
  const sim = simulateCompression(tk, fomoMult);
  const eta = computeRtx4070Eta(tk);
  const etaNetLabel = t(eta.level === 'congested' ? 'netCongested' : eta.level === 'active' ? 'netActive' : 'netSmooth');

  const maxBig = BigInt(tk?.max || String(PROTOCOL_MAX_SUPPLY));
  const mintedBig = BigInt(tk?.minted || '0');
  const decayedBig = BigInt(tk?.decayed || '0');
  const remBig = BigInt(tk?.remaining || String(PROTOCOL_MAX_SUPPLY));
  const mintedPct = maxBig > 0n ? Math.min(100, Number((mintedBig * 10000n) / maxBig) / 100) : 0;
  const decayPct = maxBig > 0n ? Math.min(100 - mintedPct, Number((decayedBig * 10000n) / maxBig) / 100) : 0;
  const remainPct = Math.max(0, 100 - mintedPct - decayPct);

  // Sync 60fps wafer laser targets immediately
  syncOpticalTargets(tk);

  // Build 128 sub-proofs preview matrix (uses real found count if mining, else subtle animated occupancy)
  const subsTotal = Number(tk?.subs || 128);
  const litCount = state.miner?.found?.size || (isLive ? Math.round((mintedPct * 12) + 38) : 0);
  const cellsHtml = Array.from({ length: 128 }, (_, idx) => {
    if (idx < litCount) return `<i class="m-cell lit"></i>`;
    if (isLive && idx === litCount) return `<i class="m-cell scan"></i>`;
    return `<i class="m-cell"></i>`;
  }).join('');

  const busTheme = busThemeVars(fomoMult);
  const holderSlice = (state.holders || []).slice(0, 15);
  const maxHolderBal = holderSlice.length ? Math.max(1, Number(holderSlice[0].balance || 0)) : 1;
  const top5Arr = holderSlice.slice(0, 5);
  let top5Sum = 0n;
  for (const h of top5Arr) { try { top5Sum += BigInt(h.balance || '0'); } catch {} }
  const top5Pct = mintedBig > 0n ? Math.min(100, Number((top5Sum * 10000n) / mintedBig) / 100) : 0;
  const restPct = Math.max(0, 100 - top5Pct);

  const spectrumSegs = top5Arr.map((h, i) => {
    const p = mintedBig > 0n ? Math.max(1.5, Number((BigInt(h.balance || '0') * 10000n) / mintedBig) / 100) : 0;
    return `<i class="spectrum-seg s${i}" style="width:${p.toFixed(2)}%" title="#${i + 1} ${shortAddr(h.address)}: ${p.toFixed(2)}%"></i>`;
  }).join('');

  const holdersLaserHtml = holderSlice.map((h, i) => {
    const rk = Number(h.rank ?? i + 1);
    const balNum = Number(h.balance || 0);
    const sharePctNum = mintedBig > 0n ? Number((BigInt(h.balance || '0') * 10000n) / mintedBig) / 100 : 0;
    const barW = clamp((balNum / maxHolderBal) * 100, 6, 100);
    const rCls = rk === 1 ? 'r1' : rk === 2 ? 'r2' : rk === 3 ? 'r3' : '';
    return `<div class="holder-row ${rk === 1 ? 'rank-1' : ''}">
      <div class="holder-bar-fill" style="width:${barW.toFixed(1)}%"></div>
      <span class="rank-badge ${rCls}">${String(rk).padStart(2, '0')}</span>
      <div>${addrLink(h.address)}</div>
      <div class="holder-bal">${fmtInt(h.balance)}</div>
      <div class="holder-share">${sharePctNum.toFixed(2)}%</div>
      <button class="btn btn-sm btn-ghost" data-audit-addr="${esc(h.address)}" type="button">${esc(t('auditQuickBtn'))}</button>
    </div>`;
  }).join('');

  const driftVal = Number(tk?.drift ?? 32);
  const delayVal = Number(tk?.delay ?? 5);
  const totalSpan = Math.max(1, driftVal + delayVal);
  const delayPct = clamp((delayVal / totalSpan) * 100, 8, 35);
  const safePct = 100 - delayPct;
  const burnBps = Number(tk?.currentEpochBurnBps ?? 0);
  const tipBlk = state.overview?.tipBlock;
  el.innerHTML = `
  <!-- TIER 1: DIRECTION C 3-COLUMN OPTICAL LITHOGRAPHY COCKPIT -->
  <div class="bench-cockpit">
    <!-- LEFT COLUMN: TELEMETRY + 128 SUB-PROOFS MATRIX -->
    <div class="bench-col">
      <div class="card">
        <div class="hero-title-row">
          <span class="hero-ticker">${esc(tk?.tick || TICK)}</span>
          ${isLive
            ? (tk.exhausted
                ? `<span class="pill pill-gold">${esc(t('exhaustedShort'))}</span>`
                : `<span class="pill pill-live"><span class="pulse-dot"></span>${esc(t('live'))}</span>`)
            : `<span class="pill pill-gold">${esc(t('preGenesisTag'))}</span>`}
          <span class="pill ${fomoHeatClass(fomoMult)}" id="leftFomoPill">${fomoMult.toFixed(1)}× FOMO</span>
        </div>

        <div class="hero-meta-row">
          <span>${esc(t('chain'))} #${esc(state.overview?.chainId ?? expectedChainId())}</span>
          <span>·</span>
          <span>${esc(t('nextDecayIn'))} <strong class="mint" id="decayCountdown">${formatHourCountdown()}</strong></span>
        </div>

        <div class="supply-bar-wrap">
          <div class="supply-bar-head">
            <span><strong class="mint">${fmtCompact(sim.minted)}</strong></span>
            <span class="muted">${esc(t('remaining'))}: <b>${fmtNum(remainPct)}%</b></span>
          </div>
          <div class="tri-bar" title="${esc(t('supplyProgress'))}">
            <div class="seg-mint" style="width:${mintedPct > 0 ? Math.max(2.2, mintedPct) : 0}%"></div>
            <div class="seg-decay" style="width:${decayPct}%"></div>
          </div>
          <div class="supply-legend">
            <span class="legend-item"><i class="swatch swatch-mint"></i>${esc(t('minted'))} <b class="mint">${fmtNum(mintedPct)}%</b></span>
            <span class="legend-item"><i class="swatch swatch-decay"></i>${esc(t('decayedTotal'))} <b class="decay">${fmtNum(decayPct)}%</b></span>
          </div>
        </div>

        <div style="display:flex;gap:.5rem;margin-top:.75rem">
          <button class="btn btn-gold" id="heroMineBtn" type="button" style="flex:1">${BOLT_SVG} ${esc(t('startMiningCta'))}</button>
          <button class="btn btn-outline-mint" id="heroAuditBtn" type="button">${esc(t('auditLedgerCta'))}</button>
        </div>
      </div>

      <div class="card" style="flex:1;display:flex;flex-direction:column;justify-content:space-between">
        <div class="card-head" style="margin-bottom:.55rem">
          <div>
            <div class="eyebrow">14-QUBIT INTERFERENCE</div>
            <h3>${esc(t('subMatrixTitle'))}</h3>
          </div>
          <span class="pill pill-live">${tk?.ppm != null ? fmtInt(tk.ppm) + ' ppm' : '128 SUBS'}</span>
        </div>
        <div class="matrix-128" aria-label="128 sub-proofs matrix">${cellsHtml}</div>
        <div class="hero-meta-row" style="justify-content:space-between;margin-top:.65rem">
          <span>${esc(t('rtx4070Est'))}: <strong class="gold">${esc(eta.text)}</strong> (${esc(etaNetLabel)})</span>
          <span>${fmtInt(subsTotal)} subs/lot</span>
        </div>
      </div>
    </div>

    <!-- CENTER COLUMN: UNOBSTRUCTED 60FPS OPTICAL LASER WAFER CHAMBER -->
    <div class="wafer-chamber" id="waferChamber">
      <canvas id="waferViewport" class="wafer-canvas" aria-hidden="true"></canvas>

      <div class="wafer-hud-top">
        <div class="hud-chip">
          <span class="pulse-dot"></span>
          <span>${esc(t('benchEyebrow'))}</span>
        </div>
        <div class="hud-chip" id="hudLaserModeChip">
          <span class="${fomoMult >= 6.5 ? 'decay' : fomoMult >= 2.8 ? 'gold' : 'mint'}">${esc(fomoLaserLabel(fomoMult))}</span>
        </div>
      </div>

      <div class="wafer-hud-bottom">
        <div class="hud-readout-strip">
          <div class="hud-readout">
            <span>${esc(t('simHourlyBurn'))}</span>
            <b class="decay" id="hudHourlyBurn">-${fmtCompact(sim.hourlyDecay)}/h</b>
          </div>
          <div class="hud-readout">
            <span>${esc(t('estFinal'))}</span>
            <b class="mint" id="hudFinalSupply">${fmtCompact(sim.hourlyDecay)}/h</b>
          </div>
          <div class="hud-readout">
            <span>${esc(t('holders'))} / ${esc(t('perMint'))}</span>
            <b>${isLive ? fmtInt(tk.holderCount ?? state.totalHolders) : '—'} · 100k</b>
          </div>
        </div>
      </div>
    </div>
    <div class="bench-col">
      <div class="card sim-box" style="flex:1">
        <div class="card-head" style="margin-bottom:.3rem">
          <div>
            <div class="eyebrow">${esc(t('simEyebrow'))}</div>
            <h3>${esc(t('simTitle'))}</h3>
          </div>
          <span class="pill pill-live" id="simModeBadge">${esc(t('simLiveBadge'))}</span>
        </div>
        <div class="sim-slider-head">
          <span class="muted" style="font-size:.73rem">${esc(t('simSliderLabel'))}</span>
          <span class="sim-mult-big" id="simMultVal">${fomoMult.toFixed(1)}×</span>
        </div>
        <input type="range" id="fomoSlider" min="1" max="8" step="0.1" value="${fomoMult.toFixed(1)}" disabled aria-label="FOMO Multiplier">
        <div class="sim-metrics">
          <div class="sim-cell"><span>${esc(t('simHourlyBurn'))}</span><b class="decay" id="simHourlyOut">${fmtCompact(sim.hourlyDecay)}/h</b></div>
          <div class="sim-cell"><span>${esc(t('simEtaFinish'))}</span><b id="simEtaOut">~${Math.round(sim.hoursLeft)} h</b></div>
        </div>
      </div>
    </div>
  </div>

  <!-- TIER 2: 21B SUPPLY COMPRESSION & FOMO CONVERGENCE CHART -->

  <!-- TIER 3: DYNAMIC OPTICAL PROTOCOL SIGNAL BUS (LINKED TO FOMO SLIDER) -->
  <div class="card bus-card" id="protocolBusCard" style="--bus-accent:${busTheme.accent};--bus-glow:${busTheme.glow};--bus-dur:${busTheme.dur}">
    <div class="card-head">
      <div>
        <div class="eyebrow">${esc(t('busEyebrow'))}</div>
        <h2>${esc(t('busTitle'))}</h2>
      </div>
      <span class="pill ${fomoHeatClass(fomoMult)}" id="busFreqBadge">
        <span class="pulse-dot"></span>
        ${esc(t('busBridgeTag'))}: ${fomoMult.toFixed(1)}× · ${fmtCompact(sim.hourlyDecay)}/h
      </span>
    </div>

    <div class="bus-rail-label">
      <span>● ${esc(t('busRow1'))}</span>
      <span class="mono" id="busLaserStateTag">${esc(fomoLaserLabel(fomoMult))}</span>
    </div>

    <div class="bus-row bus-row-4">
      <div class="bus-node">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led decay"></i>MOD-01</span>
          <span class="pill pill-decay">21M / hr</span>
        </div>
        <div class="bus-node-title">${esc(t('m1Title'))}</div>
        <div class="bus-node-val decay">${isLive ? '-' + fmtCompact(tk.timeDecayed) : '↓'}</div>
        <div class="bus-node-spec">${esc(t('m1Desc'))}</div>
      </div>

      <div class="bus-link" aria-hidden="true"></div>

      <div class="bus-node">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led gold"></i>MOD-02</span>
          <span class="pill ${fomoHeatClass(fomoMult)}" id="busNodeFomoPill">阶梯燃烧</span>
        </div>
        <div class="bus-node-title">${esc(t('m2Title'))}</div>
        <div class="bus-node-val gold" id="busNodeFinalVal">${fmtCompact(sim.hourlyDecay)}/h</div>
        <div class="bus-node-spec">${esc(t('m2Desc'))}</div>
      </div>

      <div class="bus-link" aria-hidden="true"></div>

      <div class="bus-node clickable" data-jump="mine">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led"></i>MOD-03</span>
          <span class="pill pill-live">${esc(eta.text)}</span>
        </div>
        <div class="bus-node-title">${esc(t('m3Title'))}</div>
        <div class="bus-node-val">${tk?.ppm != null ? fmtInt(tk.ppm) + ' ppm' : 'GPU ~30s'}</div>
        <div class="bus-node-spec">${esc(t('m3Desc'))}</div>
      </div>

      <div class="bus-link" aria-hidden="true"></div>

      <div class="bus-node clickable" data-jump="studio">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led cyan"></i>MOD-04</span>
          <span class="pill pill-live">100k / lot</span>
        </div>
        <div class="bus-node-title">${esc(t('m4Title'))}</div>
        <div class="bus-node-val">2.5D SLICER</div>
        <div class="bus-node-spec">${esc(t('m4Desc'))}</div>
        <span class="bus-node-cta">${esc(t('openStudio'))}</span>
      </div>
    </div>

    <div class="bus-bridge" aria-hidden="true">
      <div class="bus-bridge-track"></div>
      <div class="bus-bridge-pill">
        <i class="bus-led"></i>
        <span>${esc(t('busRow2'))}</span>
      </div>
    </div>

    <div class="bus-row bus-row-3">
      <div class="bus-node clickable" data-jump="market">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led ${marketOpen() ? '' : 'gold'}"></i>MOD-05</span>
          <span class="pill ${marketOpen() ? 'pill-live' : 'pill-gold'}">${marketOpen() ? 'OPEN' : 'LOCKED'}</span>
        </div>
        <div class="bus-node-title">${esc(t('m5Title'))}</div>
        <div class="bus-node-val ${marketOpen() ? 'mint' : 'gold'}">${marketOpen() ? (lang === 'zh' ? '内置市场已解锁' : 'ORDERBOOK LIVE') : (lang === 'zh' ? '铸造期力场封存' : 'SEALED UNTIL 100%')}</div>
        <div class="bus-node-spec">${esc(t('m5Desc'))}</div>
        <span class="bus-node-cta">${esc(t('openMarket'))}</span>
      </div>

      <div class="bus-link" aria-hidden="true"></div>

      <div class="bus-node clickable" id="mechAuditLink">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led"></i>MOD-06</span>
          <span class="pill pill-live">ROOT OK</span>
        </div>
        <div class="bus-node-title">${esc(t('m6Title'))}</div>
        <div class="bus-node-val">${state.overview?.stateRoot ? shortAddr(state.overview.stateRoot) : 'REPLAYABLE'}</div>
        <div class="bus-node-spec">${esc(t('m6Desc'))}</div>
        <span class="bus-node-cta">${esc(t('openAudit'))}</span>
      </div>

      <div class="bus-link" aria-hidden="true"></div>

      <div class="bus-node clickable" data-jump="studio">
        <div class="bus-node-top">
          <span class="bus-mod-id"><i class="bus-led ${bridgeOpen() ? '' : 'cyan'}"></i>MOD-07</span>
          <span class="pill ${bridgeOpen() ? 'pill-live' : 'pill-locked'}">${esc(bridgeOpen() ? t('bridgeOpenBadge') : t('bridgeStandbyBadge'))}</span>
        </div>
        <div class="bus-node-title">${esc(t('m7Title'))}</div>
        <div class="bus-node-val" style="font-size:.86rem">${addrLink(wrapperAddress())}</div>
        <div class="bus-node-spec">${esc(t('m7Desc'))}</div>
      </div>
    </div>
  </div>

  <!-- TIER 4: CONCENTRATION SPECTRUM LEADERBOARD + 3-IN-1 HARDWARE INSTRUMENT CLUSTER -->
  <div class="grid grid-split">
    <div class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">FAIR DISTRIBUTION TELEMETRY</div>
          <h3>${esc(t('topHolders'))}${state.totalHolders != null ? ` <span class="muted">(${fmtInt(state.totalHolders)})</span>` : ''}</h3>
        </div>
        <button class="btn btn-sm btn-outline-mint" id="holdersAuditBtn" type="button">${esc(t('verifyAddrTitle'))}</button>
      </div>

      ${holderSlice.length ? `
        <div class="spectrum-wrap">
          <div class="spectrum-head">
            <span class="muted">${esc(t('distSpectrumTitle'))}</span>
            <span>
              <strong class="gold">${esc(t('distTop5'))}: ${top5Pct.toFixed(1)}%</strong>
              <span class="muted"> · </span>
              <strong class="mint">${esc(t('distRest'))}: ${restPct.toFixed(1)}%</strong>
            </span>
          </div>
          <div class="spectrum-bar" title="${esc(t('distSpectrumTitle'))}">
            ${spectrumSegs}
            <i class="spectrum-seg rest" title="${esc(t('distRest'))}: ${restPct.toFixed(1)}%"></i>
          </div>
          <div class="spectrum-legend">
            <span>#01–#05: ${fmtCompact(top5Sum.toString())} ${esc(TICK)}</span>
            <span>${esc(t('holders'))}: ${fmtInt(tk?.holderCount ?? state.totalHolders)}</span>
          </div>
        </div>
        <div class="holder-list">${holdersLaserHtml}</div>`
        : `<p class="muted">${esc(isLive ? t('noData') : t('preGenesis'))}</p>`}
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">PRECISION HARDWARE TELEMETRY</div>
          <h3>${esc(t('instClusterTitle'))}</h3>
        </div>
        <span class="pill pill-live">${esc(tk?.tick || TICK)}</span>
      </div>

      <div class="instrument-stack">
        <!-- Instrument 1: Epoch Burn Pressure 16-LED Meter -->
        <div class="inst-module">
          <div class="inst-head">
            <span class="inst-title">${esc(t('instBurnTitle'))}</span>
            <span class="inst-readout ${busTheme.cls}" id="instBurnMult">×${fomoMult.toFixed(2)} · ${fmtNum(burnBps, 0)} bps</span>
          </div>
          <div class="led-meter" id="instBurnLedMeter" aria-label="Epoch burn pressure meter">
            ${renderBurnLedSegments(burnBps, fomoMult)}
          </div>
          <div class="inst-meta">
            <span>${esc(t('epochBurned'))}: <b class="decay">${isLive ? fmtCompact(tk.epochBurned) : '0'} ${esc(TICK)}</b></span>
            <span>${esc(t('simHourlyBurn'))}: <b class="gold" id="instBurnHourly">${fmtCompact(sim.hourlyDecay)}/h</b></span>
          </div>
        </div>

        <!-- Instrument 2: Anchor Drift Block Timeline Ruler -->
        <div class="inst-module">
          <div class="inst-head">
            <span class="inst-title">${esc(t('instDriftTitle'))}</span>
            <span class="inst-readout cyan">${fmtInt(driftVal)} / ${fmtInt(delayVal)} ${esc(t('blocks'))}</span>
          </div>
          <div class="ruler-box">
            <div class="ruler-track">
              <div class="ruler-delay" style="width:${delayPct.toFixed(1)}%"></div>
              <div class="ruler-safe" style="left:${delayPct.toFixed(1)}%;width:${safePct.toFixed(1)}%"></div>
            </div>
            <div class="ruler-ticks">
              <span class="cyan">-${delayVal} ${esc(t('instAnchorPt'))}</span>
              <span class="mint">● ${esc(t('instTipPt'))}${tipBlk != null && tipBlk >= 0 ? ' #' + fmtInt(tipBlk) : ''}</span>
              <span class="decay">+${driftVal} ${esc(t('instExpirePt'))}</span>
            </div>
          </div>
        </div>

        <!-- Instrument 3: 21B Remaining Quota Precision LCD -->
        <div class="inst-module">
          <div class="inst-head">
            <span class="inst-title">${esc(t('instQuotaTitle'))}</span>
            <span class="mono muted" style="font-size:.72rem">${fmtNum(remainPct)}% LEFT</span>
          </div>
          <div class="quota-lcd">
            <div class="quota-lcd-num">${fmtNum(remainPct)}%</div>
            <div class="quota-spec-row">
              <div class="quota-mini">
                <span>${esc(t('maxMintNow'))}</span>
                <b>${fmtInt(tk?.maxMintAmount ?? 100000)} ${esc(TICK)}</b>
              </div>
              <div class="quota-mini">
                <span>${esc(t('subProofs'))}</span>
                <b class="mint">${fmtInt(tk?.subs ?? 128)} SUBS / LOT</b>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>`;

  bindChartInteractions(tk);

  // Bind wafer mouse interaction
  const chamber = $('#waferChamber');
  if (chamber) {
    chamber.addEventListener('mousemove', (e) => {
      const r = chamber.getBoundingClientRect();
      optical.mouseX = clamp((e.clientX - r.left) / Math.max(1, r.width), 0, 1);
      optical.mouseY = clamp((e.clientY - r.top) / Math.max(1, r.height), 0, 1);
    });
    chamber.addEventListener('mouseleave', () => { optical.mouseX = 0.5; optical.mouseY = 0.5; });
  }

  // Bind interactive 1x-10x FOMO decay simulator slider (live-updates lasers + HUD + chart!)
  const applyFomoSim = (val, isReset = false) => {
    state.simFomo = isReset ? null : clamp(Number(val), 1, 10);
    const mult = activeFomoMultiplier(tk);
    const s = simulateCompression(tk, mult);
    syncOpticalTargets(tk);
    triggerOpticalPulse(mult >= 6.5 ? 'decay' : mult >= 2.8 ? 'fomo' : 'subproof');

    const cls = mult >= 6.5 ? 'decay' : mult >= 2.8 ? 'gold' : 'mint';
    const multEl = $('#simMultVal');
    if (multEl) { multEl.textContent = mult.toFixed(1) + '×'; multEl.className = 'sim-mult-big ' + cls; }
    const slider = $('#fomoSlider');
    if (slider) slider.value = mult.toFixed(1);
    const leftPill = $('#leftFomoPill');
    if (leftPill) { leftPill.textContent = mult.toFixed(1) + '× FOMO'; leftPill.className = 'pill ' + fomoHeatClass(mult); }
    const modeChip = $('#hudLaserModeChip');
    if (modeChip) modeChip.innerHTML = `<span class="${cls}">${esc(fomoLaserLabel(mult))}</span>`;
    const b1 = $('#hudHourlyBurn'), b2 = $('#hudFinalSupply');
    if (b1) b1.textContent = '-' + fmtCompact(s.hourlyDecay) + '/h';
    if (b2) b2.textContent = fmtCompact(s.hourlyDecay) + '/h';
    const o1 = $('#simHourlyOut'), o2 = $('#simFinalOut'), o3 = $('#simEtaOut');
    if (o1) o1.textContent = fmtCompact(s.hourlyDecay) + '/h';
    if (o2) o2.textContent = fmtCompact(s.hourlyDecay) + '/h';
    if (o3) o3.textContent = '~' + Math.round(s.hoursLeft) + ' h';
    const badge = $('#simModeBadge');
    if (badge) {
      badge.textContent = state.simFomo != null ? t('simOverrideBadge') : t('simLiveBadge');
      badge.className = 'pill ' + (state.simFomo != null ? 'pill-gold' : 'pill-live');
    }
    // Step 5A: Live-sync Protocol Signal Bus + 16-segment Epoch Burn LED Meter
    const bt = busThemeVars(mult);
    const busCard = $('#protocolBusCard');
    if (busCard) {
      busCard.style.setProperty('--bus-accent', bt.accent);
      busCard.style.setProperty('--bus-glow', bt.glow);
      busCard.style.setProperty('--bus-dur', bt.dur);
    }
    const busBadge = $('#busFreqBadge');
    if (busBadge) {
      busBadge.className = 'pill ' + fomoHeatClass(mult);
      busBadge.innerHTML = `<span class="pulse-dot"></span>${esc(t('busBridgeTag'))}: ${mult.toFixed(1)}× · ${fmtCompact(s.hourlyDecay)}/h`;
    }
    const busTag = $('#busLaserStateTag');
    if (busTag) busTag.textContent = fomoLaserLabel(mult);
    const bPill = $('#busNodeFomoPill');
    if (bPill) { bPill.textContent = '阶梯燃烧'; bPill.className = 'pill ' + fomoHeatClass(mult); }
    const bFinal = $('#busNodeFinalVal');
    if (bFinal) bFinal.textContent = fmtCompact(s.hourlyDecay) + '/h';

    const bpsNow = Number(tk?.currentEpochBurnBps ?? 0);
    const ledBox = $('#instBurnLedMeter');
    if (ledBox) ledBox.innerHTML = renderBurnLedSegments(bpsNow, mult);
    const instM = $('#instBurnMult');
    if (instM) { instM.textContent = `×${mult.toFixed(2)} · ${fmtNum(bpsNow, 0)} bps`; instM.className = 'inst-readout ' + bt.cls; }
    const instH = $('#instBurnHourly');
    if (instH) instH.textContent = fmtCompact(s.hourlyDecay) + '/h';

    refreshChartSection(tk);
  };

  $('#fomoSlider')?.addEventListener('input', (e) => applyFomoSim(e.target.value));
  el.querySelectorAll('[data-fomo]').forEach((btn) => {
    btn.addEventListener('click', () => applyFomoSim(btn.dataset.fomo));
  });
  $('#simResetBtn')?.addEventListener('click', () => { state.simFomo = null; renderOverview(); });

  $('#heroMineBtn')?.addEventListener('click', () => switchTab('mine'));
  $('#heroAuditBtn')?.addEventListener('click', () => openAuditDrawer());
  $('#mechAuditLink')?.addEventListener('click', (e) => { e.preventDefault(); openAuditDrawer(); });
  $('#holdersAuditBtn')?.addEventListener('click', () => openAuditDrawer());
  el.querySelectorAll('[data-audit-addr]').forEach((btn) => {
    btn.addEventListener('click', () => { openAuditDrawer(); runAddressAudit(btn.dataset.auditAddr); });
  });
  el.querySelectorAll('[data-jump]').forEach((a) => {
    a.addEventListener('click', (e) => {
      if (e.target.closest('a[href^="http"]')) return;
      e.preventDefault();
      switchTab(a.dataset.jump);
    });
  });
}

/* ---------------- Mine Cockpit (Step 3: 128-Slot Probe Matrix + Live 14-Qubit Oscilloscope) ---------------- */
function myBalances() {
  const d = state.addressData;
  return {
    fungible: d?.balances?.[TICK] ?? null,
    tranche: d?.trancheBalances?.[TICK] ?? null,
    total: d?.totalBalances?.[TICK] ?? null,
  };
}

function renderMine() {
  const el = $('#panel-mine');
  const tk = token();
  const bal = myBalances();
  const m = state.miner;
  const subs = Number(m?.subs || tk?.subs || 128);
  const foundSize = m?.found?.size || 0;
  const defaultAmt = tk?.maxMintAmount || tk?.lim || '100000';
  const maxWorkers = Math.max(1, Math.min(32, navigator.hardwareConcurrency || 4));
  const eta = computeRtx4070Eta(tk);
  const etaNetLabel = t(eta.level === 'congested' ? 'netCongested' : eta.level === 'active' ? 'netActive' : 'netSmooth');
  const statusTag = m?.proof
    ? `<span class="pill pill-gold">✓ ${esc(t('mineLockedTag'))}</span>`
    : m?.active
      ? `<span class="pill pill-live"><span class="pulse-dot"></span>${esc(t('mineScanningTag'))}</span>`
      : `<span class="pill">${esc(t('mineIdleTag'))}</span>`;

  // Build 128 interactive sub-proof cells
  const cellsHtml = Array.from({ length: subs }, (_, idx) => {
    const rec = m?.found?.get(idx);
    const cls = rec ? 'm-cell lit' : (m?.active && idx === (m.scanCursor ?? -1) ? 'm-cell scan' : 'm-cell');
    const title = rec ? `Sub #${idx} · qnonce=${rec.qnonce} · peak=${fmtInt(rec.peakPpm)} ppm` : `Sub #${idx} · pending`;
    return `<i class="${cls}" id="mcell-${idx}" data-sub="${idx}" title="${esc(title)}"></i>`;
  }).join('');

  el.innerHTML = `
  <div class="mine-stage-grid">
    <!-- LEFT: DIRECTION C 128 SUB-PROOFS SYNCHRONIZER & LIVE 14-QUBIT OSCILLOSCOPE -->
    <div class="card mine-chamber ${m?.active ? 'card-active' : ''}">
      <div class="card-head" style="margin-bottom:.2rem">
        <div>
          <div class="eyebrow">14-QUBIT QUANTUM INTERFERENCE PROBE</div>
          <h2>${esc(t('mineSyncTitle'))}</h2>
        </div>
        <div style="display:flex;align-items:center;gap:.45rem;flex-wrap:wrap">
          <span class="pill">${tk?.ppm != null ? fmtInt(tk.ppm) + ' ppm' : '—'}</span>
          ${statusTag}
        </div>
      </div>

      <!-- Radar Dial + 16x8 Sub-Proof Matrix -->
      <div class="mine-sync-core">
        <div class="mine-radar-box">
          <canvas id="mineRadarCanvas" class="mine-radar-canvas" width="184" height="184" aria-hidden="true"></canvas>
          <div class="mine-radar-readout">
            <b id="mineRadarCount">${foundSize} / ${subs}</b>
            <span id="mineRadarPct">${((foundSize / Math.max(1, subs)) * 100).toFixed(1)}% SYNC</span>
          </div>
        </div>

        <div class="mine-matrix-wrap">
          <div class="mine-matrix-head">
            <span>${esc(t('subProofs'))}: <strong class="mint" id="mineMatrixCounter">${foundSize}</strong> / ${subs}</span>
            <span class="gold">${esc(t('rtx4070Est'))}: ${esc(eta.text)} (${esc(etaNetLabel)})</span>
          </div>
          <div class="mine-matrix-128" id="mineMatrix128" aria-label="128 sub-proofs live matrix">${cellsHtml}</div>
          <div class="mine-probe-bar" id="mineProbeInspect">
            <span>${esc(m?.lastInspect || t('mineInspectHint'))}</span>
            <span class="muted">16 × ${Math.ceil(subs / 16)}</span>
          </div>
        </div>
      </div>

      <!-- 60fps Live 14-Qubit Quantum Interference Oscilloscope -->
      <div class="mine-osc-wrap">
        <div class="mine-osc-head">
          <span>${esc(t('mineOscTitle'))}</span>
          <span class="gold">━ ━ ${esc(t('mineThreshold'))}: ${tk?.ppm != null ? fmtInt(tk.ppm) + ' ppm' : '—'}</span>
        </div>
        <canvas id="mineOscCanvas" class="mine-osc-canvas" aria-hidden="true"></canvas>
      </div>

      <!-- Anchor Drift Countdown Bar -->
      <div class="drift-strip">
        <div class="drift-head">
          <span class="muted">${esc(t('mineDriftTitle'))}</span>
          <span class="mono" id="mineDriftText">${esc(t('mineDriftIdle'))}</span>
        </div>
        <div class="drift-bar" id="mineDriftWrap"><i id="mineDriftBar" style="width:${m?.ctx ? '100' : '0'}%"></i></div>
      </div>

      <!-- 4 Crisp KPI Counters -->
      <div class="mine-progress">
        ${statCard('<span id="mpTries">0</span>', t('tries'))}
        ${statCard('<span id="mpFound" class="mint">' + foundSize + '</span> / ' + esc(subs), t('found'))}
        ${statCard('<span id="mpRate">0</span>', t('evalRate'))}
        ${statCard('<span id="mpBest" class="gold">0</span> ppm', t('bestPpm'))}
      </div>
      <div class="bar" style="margin:.15rem 0 0"><i id="mpBar" style="width:${(foundSize / Math.max(1, subs)) * 100}%"></i></div>
      <p class="status" id="mineStatus" style="margin:.2rem 0 0">${esc(m?.status || (state.demo ? t('mineDemoHint') : ''))}</p>
    </div>

    <!-- RIGHT: LAUNCHPAD, TELEMETRY & WORKER STREAM -->
    <div class="mine-console-col">
      <div class="card">
        <div class="card-head">
          <div>
            <div class="eyebrow">QUANTUM INTERFERENCE WORKER</div>
            <h2>${esc(t('mineTitle'))}</h2>
          </div>
          <span class="pill pill-live">${fmtInt(tk?.lim ?? 100000)} / lot</span>
        </div>

        ${!genesisDeployed() ? `<div class="banner">${esc(t('mineNotStarted'))}</div>` : ''}

        <form id="mineForm">
          <div class="row">
            <div class="field">
              <label for="mineAmt">${esc(t('amount'))} (${esc(TICK)})</label>
              <input id="mineAmt" inputmode="numeric" value="${esc(m?.amt || defaultAmt)}" ${m?.active ? 'disabled' : ''}>
            </div>
            <div class="field" style="flex:0 1 125px">
              <label for="mineWorkers">${esc(t('workers'))}</label>
              <input id="mineWorkers" type="number" min="1" max="32" value="${esc(m?.workerCount || maxWorkers)}" ${m?.active ? 'disabled' : ''}>
            </div>
          </div>

          <div class="chip-row" style="margin:.45rem 0 .45rem">
            <button class="chip" type="button" data-mine-amt="${esc(defaultAmt)}" ${m?.active ? 'disabled' : ''}>${esc(t('mineQuickMax'))} (${fmtInt(defaultAmt)})</button>
            <button class="chip" type="button" data-mine-amt="50000" ${m?.active ? 'disabled' : ''}>50,000</button>
            <button class="chip" type="button" data-mine-amt="10000" ${m?.active ? 'disabled' : ''}>10,000</button>
          </div>

          <p class="status" id="mineEstimate" style="margin:.35rem 0 .65rem"></p>

          <div class="row">
            <button class="btn btn-gold" id="mineStart" type="submit" style="flex:1" ${!genesisDeployed() || m?.active ? 'disabled' : ''}>${BOLT_SVG} ${esc(t('startMining'))}</button>
            <button class="btn btn-danger" id="mineStop" type="button" ${m?.active ? '' : 'disabled'}>${esc(t('stop'))}</button>
          </div>
          <button class="btn btn-primary ${m?.proof ? 'btn-ready-pulse' : ''}" id="mineSend" type="button" style="width:100%;margin-top:.55rem" ${m?.proof ? '' : 'disabled'}>
            ${esc(t('sendMint'))}${m?.proof ? ' (128/128 ✓)' : ''}
          </button>
        </form>
      </div>

      <div class="card">
        <div class="card-head">
          <div><div class="eyebrow">WALLET &amp; NETWORK</div><h3>${esc(t('mineTelemetry'))}</h3></div>
          <span class="mono muted">#${state.chainId ?? expectedChainId()}</span>
        </div>
        <dl class="kv">
          <dt>${esc(t('wallet'))}</dt><dd>${state.account ? addrLink(state.account) : `<span class="amber">${esc(t('notConnected'))}</span>`}</dd>
          <dt>${esc(t('chain'))}</dt><dd class="mono">${state.chainId ?? '—'}${chainMismatch() ? ` <span class="red">(${esc(t('wrongChain'))})</span>` : ''}</dd>
          <dt>${esc(t('ethBalance'))}</dt><dd class="mono">${state.ethBalanceWei != null ? weiToEth(state.ethBalanceWei) + ' ETH' : '—'}</dd>
          <dt>${esc(t('qdcyBalance'))}</dt><dd class="mono">${fmtInt(bal.fungible)} / ${fmtInt(bal.tranche)} / <b class="mint">${fmtInt(bal.total)}</b></dd>
          <dt>${esc(t('maxMintNow'))}</dt><dd class="mono">${fmtInt(tk?.maxMintAmount ?? 100000)}</dd>
        </dl>
      </div>

      <div class="card">
        <div class="card-head" style="margin-bottom:.5rem">
          <h3>${esc(t('mineLogTitle'))}</h3>
          <button class="btn btn-sm btn-ghost" id="mineLogClear" type="button">${esc(t('mineLogClear'))}</button>
        </div>
        <div class="log" id="mineLog">${esc((m?.log || []).join('\n'))}</div>
      </div>
    </div>
  </div>`;

  const est = $('#mineEstimate');
  if (est && tk?.ppm) {
    const per = expectedQuantumTriesPerSubProof(Number(tk.ppm));
    const total = per * Number(tk.subs || 128);
    est.textContent = `${t('expectedWork')}: ~${Math.round(total).toLocaleString()} eval (~${Math.round(per).toLocaleString()} × ${tk.subs}) @ ${fmtInt(tk.ppm)} ppm`;
  }

  // Sub-proof cell hover/click inspector
  const matrixEl = $('#mineMatrix128');
  if (matrixEl) {
    const inspectCell = (ev) => {
      const cell = ev.target.closest('.m-cell');
      if (!cell) return;
      const idx = Number(cell.dataset.sub);
      const rec = state.miner?.found?.get(idx);
      const box = $('#mineProbeInspect');
      if (!box) return;
      if (rec) {
        const msg = `Sub #${idx} · qnonce=${rec.qnonce} · peak=${fmtInt(rec.peakPpm)} ppm`;
        if (state.miner) state.miner.lastInspect = msg;
        box.innerHTML = `<span class="mint">${esc(msg)}</span><span class="pill pill-live">CAPTURED</span>`;
      } else {
        box.innerHTML = `<span class="muted">Sub #${idx} · ${state.miner?.active ? (lang === 'zh' ? '搜索中…' : 'searching…') : (lang === 'zh' ? '待捕获' : 'pending')}</span><span class="muted">16 × ${Math.ceil(subs / 16)}</span>`;
      }
    };
    matrixEl.addEventListener('mouseover', inspectCell);
    matrixEl.addEventListener('click', inspectCell);
  }

  el.querySelectorAll('[data-mine-amt]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const inp = $('#mineAmt');
      if (inp && !inp.disabled) inp.value = chip.dataset.mineAmt;
    });
  });

  $('#mineLogClear')?.addEventListener('click', () => {
    if (state.miner) state.miner.log = [];
    const logEl = $('#mineLog');
    if (logEl) logEl.textContent = '';
  });

  updateMineProgress();
  updateMineDrift();
  $('#mineForm').addEventListener('submit', (ev) => { ev.preventDefault(); startMining().catch((e) => toast(e.message, true)); });
  $('#mineStop').addEventListener('click', stopMining);
  $('#mineSend').addEventListener('click', () => sendMintProof().catch((e) => toast(e.message, true)));
}

function mineLog(line) {
  const m = state.miner; if (!m) return;
  m.log.push(`[${new Date().toLocaleTimeString()}] ${line}`);
  if (m.log.length > 200) m.log.splice(0, m.log.length - 200);
  const el = $('#mineLog'); if (el) { el.textContent = m.log.join('\n'); el.scrollTop = el.scrollHeight; }
}
function setMineStatus(s) { if (state.miner) state.miner.status = s; const el = $('#mineStatus'); if (el) el.textContent = s; }

function updateMineDrift() {
  const m = state.miner;
  const bar = $('#mineDriftBar'), wrap = $('#mineDriftWrap'), txt = $('#mineDriftText');
  if (!bar || !wrap || !txt) return;
  if (!m?.ctx) {
    bar.style.width = '0%';
    wrap.className = 'drift-bar';
    txt.textContent = t('mineDriftIdle');
    return;
  }
  const drift = Math.max(1, Number(m.drift ?? 32));
  const age = Math.max(0, Number(m.anchorAge ?? 5));
  const left = Math.max(0, drift - age);
  const pct = clamp((left / drift) * 100, 0, 100);
  bar.style.width = pct.toFixed(1) + '%';
  wrap.className = 'drift-bar' + (left <= 5 ? ' danger' : left <= 12 ? ' warn' : '');
  txt.textContent = t('mineDriftRemain', { left, drift, anchor: fmtInt(m.ctx.anchor), nonce: m.ctx.txNonce });
}

function onSubProofFound(m, subIndex, qnonce, peakPpm) {
  m.found.set(subIndex, { qnonce, peakPpm });
  m.bestPpm = Math.max(m.bestPpm, peakPpm || 0);
  m.lastInspect = `Sub #${subIndex} · qnonce=${qnonce} · peak=${fmtInt(peakPpm)} ppm`;

  const cell = $(`#mcell-${subIndex}`);
  if (cell) {
    cell.classList.remove('scan', 'just-found');
    cell.classList.add('lit');
    void cell.offsetWidth; // restart keyframe animation cleanly
    cell.classList.add('just-found');
    cell.title = m.lastInspect;
  }
  const box = $('#mineProbeInspect');
  if (box) {
    box.innerHTML = `<span class="mint">${esc(m.lastInspect)}</span><span class="pill pill-live">${m.found.size}/${m.subs}</span>`;
  }
  triggerMineCapture(subIndex, peakPpm);
}

function updateMineProgress() {
  const m = state.miner; if (!m) return;
  const tries = [...m.triesByWorker.values()].reduce((a, b) => a + b, 0);
  const elapsed = Math.max(0.001, (Date.now() - m.startedAt) / 1000);
  const subs = m.subs || 128;
  const pct = (m.found.size / subs) * 100;
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  set('#mpTries', tries.toLocaleString());
  set('#mpFound', String(m.found.size));
  set('#mpRate', Math.round(tries / elapsed).toLocaleString());
  set('#mpBest', m.bestPpm.toLocaleString());
  set('#mineMatrixCounter', String(m.found.size));
  set('#mineRadarCount', `${m.found.size} / ${subs}`);
  set('#mineRadarPct', `${pct.toFixed(1)}% SYNC`);
  const bar = $('#mpBar'); if (bar) bar.style.width = pct + '%';

  // Highlight one active scanning cell for visual feedback while running
  if (m.active) {
    const prev = $(`#mcell-${m.scanCursor}`);
    if (prev && !m.found.has(m.scanCursor)) prev.classList.remove('scan');
    for (let triesLoop = 0; triesLoop < 16; triesLoop++) {
      const cand = Math.floor(Math.random() * subs);
      if (!m.found.has(cand)) {
        m.scanCursor = cand;
        const cEl = $(`#mcell-${cand}`);
        if (cEl) cEl.classList.add('scan');
        break;
      }
    }
  }
}

function terminateWorkers(m) {
  for (const w of m.workers) { try { w.postMessage({ type: 'stop' }); w.terminate(); } catch {} }
  m.workers = [];
  if (m.refreshTimer) { clearInterval(m.refreshTimer); m.refreshTimer = null; }
  if (m.demoTimer) { clearInterval(m.demoTimer); m.demoTimer = null; }
}
function stopMining() {
  const m = state.miner; if (!m) return;
  m.active = false;
  optical.target.mining = false;
  terminateWorkers(m);
  setMineStatus(t('stop') + ' ✓'); mineLog('stopped by user');
  m.resolveAttempt?.('stopped');
  renderMine();
}

async function startMining() {
  if (state.miner?.active) return;
  const tk = token();
  if (!genesisDeployed() || !tk) throw new Error(t('mineNotStarted'));
  if (!state.account) throw new Error(t('connectFirst'));
  if (chainMismatch()) throw new Error(t('wrongChain'));
  const amt = $('#mineAmt').value.trim();
  if (!/^\d+$/.test(amt) || BigInt(amt) === 0n) throw new Error('invalid amount');
  if (tk.maxMintAmount && BigInt(amt) > BigInt(tk.maxMintAmount)) throw new Error(`${t('maxMintNow')}: ${tk.maxMintAmount}`);
  const workerCount = Math.max(1, Math.min(32, parseInt($('#mineWorkers').value, 10) || 1));
  const m = state.miner = {
    active: true, amt, workerCount, subs: Number(tk.subs || 128), ppm: Number(tk.ppm),
    found: new Map(), triesByWorker: new Map(), bestPpm: 0, startedAt: Date.now(),
    workers: [], log: [], status: '', proof: null, restarts: 0, ctx: null,
    drift: Number(tk.drift ?? 32), delay: Number(tk.delay ?? 5), anchorAge: Number(tk.delay ?? 5),
    scanCursor: -1, lastInspect: '',
    refreshTimer: null, demoTimer: null, resolveAttempt: null,
  };
  optical.target.mining = true;
  renderMine();
  if (state.demo) return demoMine(m);
  mineLog(`mining ${amt} ${TICK} @ ${m.ppm} ppm × ${m.subs}, ${workerCount} workers`);
  while (m.active) {
    const outcome = await miningAttempt(m);
    if (outcome === 'done' || outcome === 'stopped' || !m.active) break;
    m.restarts++;
    if (m.restarts > 100) { mineLog('too many restarts, giving up'); break; }
    mineLog(`restart #${m.restarts} (fresh anchor/difficulty)`);
  }
  m.active = false;
  optical.target.mining = false;
  terminateWorkers(m);
  renderMine();
  updateMineProgress();
  updateMineDrift();
}

function demoMine(m) {
  const anchorBlock = (state.overview?.tipBlock || 23451234) - m.delay;
  m.ctx = { chainId: 1, tick: TICK, amt: m.amt, miner: state.account, anchor: anchorBlock, anchorHash: '0x' + '4a'.repeat(32), txNonce: 7 };
  m.anchorAge = m.delay;
  mineLog(`DEMO optical probe: anchor #${anchorBlock}, ${m.ppm} ppm × ${m.subs} subs, ${m.workerCount} workers`);
  setMineStatus(t('mining') + ' (demo)');
  updateMineDrift();

  // Shuffle 0..subs-1 so discoveries pop realistically across the 16x8 matrix like parallel worker shards
  const remaining = Array.from({ length: m.subs }, (_, i) => i);
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }

  let tickCount = 0;
  m.demoTimer = setInterval(() => {
    if (!m.active) return;
    tickCount++;
    const batch = Math.min(remaining.length, 3 + Math.floor(Math.random() * 4));
    for (let k = 0; k < batch; k++) {
      const subIdx = remaining.pop();
      const qnonce = 100000 + subIdx * 7919 + Math.floor(Math.random() * 4096);
      const peakPpm = m.ppm + 120 + Math.floor(Math.random() * 8800);
      onSubProofFound(m, subIdx, qnonce, peakPpm);
      if (k === batch - 1) {
        mineLog(`sub #${subIdx} captured qnonce=${qnonce} peak=${peakPpm.toLocaleString()} ppm (${m.found.size}/${m.subs})`);
      }
    }
    m.triesByWorker.set(0, (m.triesByWorker.get(0) || 0) + 18500 + Math.floor(Math.random() * 6400));
    if (tickCount % 5 === 0) {
      m.anchorAge = Math.min(m.drift - 4, m.anchorAge + 1);
      updateMineDrift();
    }
    updateMineProgress();

    if (remaining.length === 0) {
      clearInterval(m.demoTimer); m.demoTimer = null; m.active = false;
      optical.target.mining = false;
      m.proof = { qnonces: [...m.found.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.qnonce) };
      setMineStatus(t('proofReady') + ' (demo)');
      mineLog('✓ all 128 sub-proofs locked — click "send mint inscription"');
      triggerOpticalPulse('fomo');
      renderMine();
      updateMineProgress();
      updateMineDrift();
    }
  }, 220);
}

async function miningAttempt(m) {
  await loadCore();
  const tk = token(); if (!tk) throw new Error(t('mineNotStarted'));
  m.ppm = Number(tk.ppm); m.subs = Number(tk.subs || 128);
  const delay = Number(tk.delay ?? 5), drift = Number(tk.drift ?? 32);
  m.delay = delay; m.drift = drift; m.anchorAge = delay;
  const tip = parseInt(await providerRequest('eth_blockNumber'), 16);
  const anchor = tip - delay;
  const block = await providerRequest('eth_getBlockByNumber', ['0x' + anchor.toString(16), false]);
  if (!block?.hash) throw new Error('anchor block unavailable');
  const txNonce = parseInt(await providerRequest('eth_getTransactionCount', [state.account, 'pending']), 16);
  const chainId = parseInt(await providerRequest('eth_chainId'), 16);
  m.ctx = { chainId, tick: TICK, amt: m.amt, miner: state.account, anchor, anchorHash: block.hash, txNonce };
  m.found = new Map(); m.triesByWorker = new Map(); m.bestPpm = 0; m.startedAt = Date.now();
  setMineStatus(`${t('mining')} anchor=${anchor} nonce=${txNonce} ppm=${m.ppm} · ${t('anchorExpiresIn', { n: drift - delay })}`);
  mineLog(`attempt: anchor ${anchor} (${block.hash.slice(0, 18)}…), txNonce ${txNonce}, ${m.ppm} ppm`);
  // Clear matrix visual state for new attempt
  for (let i = 0; i < m.subs; i++) {
    const c = $(`#mcell-${i}`);
    if (c) c.className = 'm-cell';
  }
  updateMineProgress();
  updateMineDrift();

  return new Promise((resolve) => {
    m.resolveAttempt = resolve;
    let settled = false;
    const finish = (outcome) => { if (settled) return; settled = true; terminateWorkers(m); resolve(outcome); };
    const base = Math.floor(Math.random() * 1e9) * m.subs;
    const shards = Array.from({ length: m.workerCount }, () => []);
    for (let s = 0; s < m.subs; s++) shards[s % m.workerCount].push(s);
    shards.forEach((subIndices, wi) => {
      if (!subIndices.length) return;
      const worker = new Worker(new URL('./miner-worker.js', import.meta.url), { type: 'module' });
      m.workers.push(worker);
      worker.onmessage = (ev) => {
        const msg = ev.data || {};
        if (msg.tries != null) m.triesByWorker.set(wi, msg.tries);
        if (msg.bestPpm) m.bestPpm = Math.max(m.bestPpm, msg.bestPpm);
        if (msg.type === 'found') {
          onSubProofFound(m, msg.subIndex, msg.qnonce, msg.peakPpm);
          mineLog(`sub ${msg.subIndex} found qnonce=${msg.qnonce} peak=${msg.peakPpm}ppm (${m.found.size}/${m.subs})`);
          if (m.found.size >= m.subs) {
            m.proof = { qnonces: [...m.found.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => v.qnonce) };
            setMineStatus(t('proofReady'));
            mineLog('proof complete — click "send mint inscription"');
            triggerOpticalPulse('fomo');
            finish('done');
          }
        }
        updateMineProgress();
      };
      worker.onerror = (e) => { mineLog('worker error: ' + (e.message || e)); finish('restart'); };
      worker.postMessage({ type: 'start', ctx: m.ctx, thresholdPpm: m.ppm, subs: m.subs, subIndices, base });
    });
    m.refreshTimer = setInterval(async () => {
      if (!m.active || settled) return;
      try {
        const [tipHex] = await Promise.all([providerRequest('eth_blockNumber'), loadCore()]);
        const age = parseInt(tipHex, 16) - m.ctx.anchor;
        m.anchorAge = age;
        updateMineDrift();
        const tkNow = token();
        const ppmNow = tkNow ? Number(tkNow.ppm) : m.ppm;
        setMineStatus(`${t('mining')} anchor=${m.ctx.anchor} · ${t('anchorExpiresIn', { n: Math.max(0, drift - age) })} · ${m.found.size}/${m.subs}`);
        if (age >= drift - 3) { mineLog(`anchor age ${age}/${drift} — restarting`); finish('restart'); }
        else if (ppmNow !== m.ppm) { mineLog(`difficulty changed ${m.ppm} -> ${ppmNow} ppm — restarting`); finish('restart'); }
      } catch (e) { mineLog('refresh failed: ' + e.message); }
    }, 12000);
  });
}

async function sendMintProof() {
  const m = state.miner; if (!m?.proof || !m.ctx) throw new Error('no proof ready');
  if (!state.demo) {
    const tk = token();
    const age = parseInt(await providerRequest('eth_blockNumber'), 16) - m.ctx.anchor;
    if (tk && age > Number(tk.drift ?? 32)) throw new Error(`anchor expired (age ${age} > drift ${tk.drift}); mine again`);
  }
  const obj = inscription('mint', { amt: m.ctx.amt, anchor: m.ctx.anchor, ah: m.ctx.anchorHash.toLowerCase(), qn: m.proof.qnonces, pf: 'quantum' });
  const hash = await sendInscription(obj);
  if (hash) {
    mineLog('mint inscription sent: ' + hash); m.proof = null; renderMine();
    setTimeout(() => { loadCore().then(() => { loadAddress(); renderAll(); }); }, 15000);
  }
}

/* ---------------- Market (Step 5B: Optical Wafer Clearinghouse) ---------------- */
function unitPricePer100k(l) {
  try { const amt = BigInt(l.amt); if (amt === 0n) return null; return (BigInt(l.priceWei) * 100000n / amt).toString(); } catch { return null; }
}
function sortedListings(list) {
  return [...list].sort((a, b) => {
    const ua = unitPricePer100k(a), ub = unitPricePer100k(b);
    if (ua === null) return 1; if (ub === null) return -1;
    return BigInt(ua) < BigInt(ub) ? -1 : BigInt(ua) > BigInt(ub) ? 1 : 0;
  });
}
function myTranches() { return state.addressData?.tranches?.[TICK] || []; }
function trancheOptions(selected = '') {
  return myTranches().filter((tr) => !tr.lockedByDeposit && !tr.lockedByListing)
    .map((tr) => `<option value="${esc(tr.id)}" ${tr.id === selected ? 'selected' : ''}>${fmtInt(tr.amt)} ${esc(TICK)} · ${esc(shortAddr(tr.id))}</option>`).join('');
}

function classifyListingTier(l) {
  let amt = 0n;
  try { amt = BigInt(l.amt || '0'); } catch {}
  if (amt >= 500000n) return { key: 'whale', label: 'WHALE 500K+', cls: 'whale' };
  if (amt === 100000n) return { key: 'std', label: 'STD 100K', cls: 'std' };
  return { key: 'split', label: 'SPLIT LOT', cls: 'split' };
}

function filterListings(listings) {
  const f = state.marketFilter;
  if (f === 'all') return listings;
  if (f === 'tranche') return listings.filter((l) => Boolean(l.tranche));
  return listings.filter((l) => classifyListingTier(l).key === f);
}

function renderMarket() {
  const el = $('#panel-market');
  const s = state.marketStats;
  const tk = token();
  const custody = marketCustody();
  const open = marketOpen();
  const allActive = sortedListings(state.listings.filter((l) => !l.status || l.status === 'active'));
  const pending = state.pendingBuy;
  const demoSwitchBtn = state.demo
    ? `<button class="btn btn-sm btn-ghost" id="demoMarketLockToggle" type="button">${esc(state.demoMarketLocked ? t('demoToggleOpen') : t('demoToggleLock'))}</button>`
    : '';

  if (!open) {
    const maxB = BigInt(tk?.max || String(PROTOCOL_MAX_SUPPLY));
    const consumedB = BigInt(tk?.minted || '0') + BigInt(tk?.decayed || '0');
    const unlockPct = maxB > 0n ? Math.min(100, Number((consumedB * 10000n) / maxB) / 100) : 0;
    const ghostSamples = [
      { amt: '100,000', eth: '0.42 ETH', unit: '0.42 / 100k' },
      { amt: '250,000', eth: '1.10 ETH', unit: '0.44 / 100k' },
      { amt: '500,000', eth: '2.35 ETH', unit: '0.47 / 100k' },
      { amt: '1,000,000', eth: '4.90 ETH', unit: '0.49 / 100k' },
    ];
    el.innerHTML = `
      <div class="forcefield-chamber">
        <div class="forcefield-grid" aria-hidden="true"></div>
        <div class="forcefield-scanline" aria-hidden="true"></div>

        <div class="forcefield-inner">
          <div class="lock-icon">${LOCK_SVG}</div>
          <div class="eyebrow" style="color:var(--gold);margin-bottom:.38rem">${esc(t('marketFieldTag'))}</div>
          <h2 style="font-size:1.22rem;color:#fff;margin:.2rem 0 .45rem">${esc(t('marketLockedTitle'))}</h2>
          <p style="max-width:600px;margin:.35rem auto;color:var(--ink-soft);font-size:.87rem">${esc(t('marketLockedDesc'))}</p>

          <div class="conduit-box">
            <div class="supply-bar-head">
              <span>${lang === 'zh' ? '破封能量导管（已铸造 + 已衰减进度）' : 'Unlock Energy Conduit (Minted + Decayed)'}</span>
              <strong class="mint">${fmtNum(unlockPct)}% / 100%</strong>
            </div>
            <div class="conduit-pipe"><i style="width:${Math.max(4, unlockPct)}%"></i></div>
            <div style="display:flex;justify-content:space-between;gap:.6rem;flex-wrap:wrap;font-family:var(--mono);font-size:.75rem" class="muted">
              <span>${esc(t('remaining'))}: <b class="soft">${fmtInt(tk?.remaining ?? String(PROTOCOL_MAX_SUPPLY))} ${esc(TICK)}</b></span>
              <span class="gold">${lang === 'zh' ? '归零即自动解锁' : 'Auto-unlocks at 0'}</span>
            </div>
          </div>

          <div style="display:flex;justify-content:center;gap:.6rem;flex-wrap:wrap">
            <button class="btn btn-gold" id="lockedGoMine" type="button">${BOLT_SVG} ${esc(t('startMiningCta'))}</button>
            <button class="btn btn-outline-mint" id="lockedGoStudio" type="button">${esc(t('openStudio'))}</button>
            ${demoSwitchBtn}
          </div>

          <div class="ghost-orderbook" aria-hidden="true">
            <div class="ghost-orderbook-tag">${esc(t('marketGhostTag'))}</div>
            <div class="ghost-listings">
              ${ghostSamples.map((g) => `
                <div class="listing">
                  <div class="amt">${g.amt} <span class="muted" style="font-size:.55em">${esc(TICK)}</span></div>
                  <div class="price">${g.eth}</div>
                  <div class="meta">${g.unit}</div>
                  <div class="spacer"></div>
                  <div class="btn btn-gold" style="width:100%">${esc(t('buy'))}</div>
                </div>`).join('')}
            </div>
          </div>
        </div>
      </div>`;
    $('#lockedGoMine')?.addEventListener('click', () => switchTab('mine'));
    $('#lockedGoStudio')?.addEventListener('click', () => switchTab('studio'));
    $('#demoMarketLockToggle')?.addEventListener('click', () => { state.demoMarketLocked = !state.demoMarketLocked; renderAll(); });
    return;
  }

  // Open Market: Compute floor/ceiling unit price metrics for spectrometer & cassettes
  const unitPrices = allActive.map((l) => Number(weiToEth(unitPricePer100k(l), 8)) || 0);
  const floorUnit = unitPrices.length ? Math.min(...unitPrices) : 0;
  const maxUnit = unitPrices.length ? Math.max(...unitPrices) : 1;
  const unitSpan = Math.max(0.0001, maxUnit - floorUnit);

  const sweepMax = allActive.length;
  state.marketSweep = clamp(state.marketSweep || 0, 0, sweepMax);
  const sweepSet = new Set(allActive.slice(0, state.marketSweep).map((l) => String(l.id)));

  const computeSweepStats = (k) => {
    const slice = allActive.slice(0, k);
    let ethWei = 0n, qdcyAmt = 0n;
    for (const l of slice) {
      try { ethWei += BigInt(l.priceWei || '0'); qdcyAmt += BigInt(l.amt || '0'); } catch {}
    }
    const avgPer100kWei = qdcyAmt > 0n ? (ethWei * 100000n) / qdcyAmt : 0n;
    return { count: slice.length, ethWei: ethWei.toString(), qdcyAmt: qdcyAmt.toString(), avgPer100kWei: avgPer100kWei.toString() };
  };
  const sw = computeSweepStats(state.marketSweep);

  // Spectrometer optical vertical bars (up to 16 lowest asks)
  const specSlice = allActive.slice(0, 16);
  const specBarsHtml = specSlice.map((l, idx) => {
    const u = unitPrices[idx] || 0;
    const norm = unitSpan > 0.0001 ? (u - floorUnit) / unitSpan : 0;
    const hPct = clamp(24 + norm * 72, 24, 98);
    const tierCls = norm < 0.28 ? 'tier-floor' : norm < 0.68 ? 'tier-mid' : 'tier-high';
    const inSw = sweepSet.has(String(l.id));
    const dim = state.marketSweep > 0 && !inSw;
    return `<div class="spec-col ${tierCls} ${inSw ? 'in-sweep' : ''} ${dim ? 'dimmed' : ''}" data-spec-id="${esc(l.id)}" data-idx="${idx}" title="#${idx + 1} · ${fmtInt(l.amt)} ${esc(TICK)} @ ${weiToEth(unitPricePer100k(l), 4)} ETH/100k">
      <div class="spec-bar" style="height:${hPct.toFixed(1)}%"></div>
      <span class="spec-lbl">${weiToEth(unitPricePer100k(l), 3)}</span>
    </div>`;
  }).join('');

  const filteredListings = filterListings(allActive);
  const cassetteHtml = filteredListings.map((l) => {
    const globalIdx = allActive.indexOf(l);
    const uVal = unitPrices[globalIdx] || 0;
    const spreadPct = floorUnit > 0 ? ((uVal - floorUnit) / floorUnit) * 100 : 0;
    const isFloor = globalIdx === 0 || spreadPct < 0.05;
    const norm = unitSpan > 0.0001 ? (uVal - floorUnit) / unitSpan : 0;
    const compPct = clamp(100 - norm * 72, 22, 100);
    const tier = classifyListingTier(l);
    const inSw = sweepSet.has(String(l.id));
    const isMine = state.account && l.seller?.toLowerCase() === state.account.toLowerCase();
    const spreadBadge = isFloor
      ? `<span class="pill pill-live">${esc(t('mktFloorTag'))}</span>`
      : `<span class="pill ${spreadPct > 15 ? 'pill-gold' : ''}">+${spreadPct.toFixed(1)}%</span>`;

    return `
      <div class="cassette ${isFloor ? 'is-floor' : ''} ${norm >= 0.68 ? 'tier-high' : ''} ${inSw ? 'in-sweep' : ''}" data-cassette-id="${esc(l.id)}">
        <div class="cassette-top">
          <span class="cassette-tier ${tier.cls}">${CHIP_SVG} ${esc(tier.label)}${l.tranche ? ' · TR' : ''}</span>
          ${spreadBadge}
        </div>

        <div class="cassette-amt-row">
          <span class="cassette-amt">${fmtInt(l.amt)} <span class="muted" style="font-size:.5em">${esc(TICK)}</span></span>
          <span class="mono muted" style="font-size:.72rem">#${globalIdx + 1}</span>
        </div>

        <div class="cassette-price-lcd">
          <div class="cassette-price-main">
            <span class="cassette-eth">${weiToEth(l.priceWei)} ETH</span>
            <span class="cassette-unit">${weiToEth(unitPricePer100k(l), 4)} / 100k</span>
          </div>
          <div class="cassette-comp-track"><i style="width:${compPct.toFixed(1)}%"></i></div>
        </div>

        <div class="cassette-meta">
          <span>${esc(t('seller'))}: ${addrLink(l.seller)}</span>
          <span title="${esc(l.id)}">ID ${esc(shortAddr(String(l.id)))}${l.expiresBlock ? ` · ${esc(t('expires'))} ${fmtInt(l.expiresBlock)}` : ''}</span>
        </div>

        <div style="margin-top:auto;padding-top:.2rem">
          ${isMine
            ? `<button class="btn btn-danger" style="width:100%" data-cancel="${esc(l.id)}" type="button">${esc(t('cancel'))}</button>`
            : `<button class="btn btn-gold" style="width:100%" data-buy="${esc(l.id)}" type="button" ${(!custody && !state.demo) ? 'disabled' : ''}>${BOLT_SVG} ${esc(t('buy'))}</button>`}
        </div>
      </div>`;
  }).join('');

  // Execution Tape items
  const tapeHtml = state.activity.slice(0, 20).map((a) => {
    const evCls = a.type === 'sale' ? 'ev-sale' : a.type === 'cancelled' ? 'ev-cancelled' : 'ev-listed';
    const pillCls = a.type === 'sale' ? 'pill-live' : a.type === 'cancelled' ? 'pill-decay' : '';
    const uEth = weiToEth(unitPricePer100k(a), 4);
    return `
      <div class="tape-item ${evCls}">
        <div><span class="pill ${pillCls}">${esc(String(a.type || '').toUpperCase())}</span></div>
        <div class="tape-main">
          <div class="tape-amt">${fmtInt(a.amt)} <span class="muted" style="font-size:.72em">${esc(TICK)}</span></div>
          <div class="tape-sub">${uEth} ETH/100k · #${fmtInt(a.blockNumber)} · ${txLink(a.txHash)}</div>
        </div>
        <div class="tape-right">
          <div class="tape-eth">${weiToEth(a.priceWei)} ETH</div>
        </div>
      </div>`;
  }).join('');

  el.innerHTML = `
  <!-- TIER 1: OPTICAL CLEARINGHOUSE + FLOOR DEPTH SPECTROMETER + SWEEP CALCULATOR -->
  <div class="card mkt-clearing-card">
    <div class="card-head" style="margin-bottom:.1rem">
      <div>
        <div class="eyebrow">${esc(t('mktEyebrow'))}</div>
        <h2>${esc(t('mktTitle'))}</h2>
      </div>
      <div style="display:flex;align-items:center;gap:.5rem;flex-wrap:wrap">
        ${demoSwitchBtn}
        <span class="pill pill-live"><span class="pulse-dot"></span>${allActive.length} ACTIVE ASKS</span>
      </div>
    </div>

    <div class="mkt-kpi-strip">
      <div class="mkt-kpi"><span>${esc(t('floorPer100k'))}</span><b class="mint">${s?.floorPer100000Wei != null ? weiToEth(s.floorPer100000Wei) + ' ETH' : (allActive.length ? weiToEth(unitPricePer100k(allActive[0])) + ' ETH' : '—')}</b></div>
      <div class="mkt-kpi"><span>${esc(t('floor'))}</span><b>${s?.floorPriceWei != null ? weiToEth(s.floorPriceWei) + ' ETH' : '—'}</b></div>
      <div class="mkt-kpi"><span>${esc(t('volume'))}</span><b class="gold">${s?.volumeWei != null ? weiToEth(s.volumeWei, 4) + ' ETH' : '—'}</b></div>
      <div class="mkt-kpi"><span>${esc(t('listed'))}</span><b>${fmtInt(s?.listed ?? allActive.length)}</b></div>
      <div class="mkt-kpi"><span>${esc(t('sales'))}</span><b class="cyan">${fmtInt(s?.sales)}</b></div>
    </div>

    <div class="spectro-grid">
      <div class="spectro-box">
        <div class="spectro-head">
          <span class="soft">${esc(t('mktSpectroTitle'))}</span>
          <span class="muted" id="spectroHoverReadout">${esc(t('mktSpectroHint'))}</span>
        </div>
        ${specSlice.length
          ? `<div class="spectro-bars" id="spectroBars">${specBarsHtml}</div>`
          : `<p class="muted" style="margin:1.5rem 0;text-align:center">${esc(t('noListings'))}</p>`}
      </div>

      <div class="sweep-panel">
        <div class="sweep-head">
          <div>
            <div class="eyebrow">SWEEP SIMULATOR</div>
            <h3 style="margin-top:.12rem">${esc(t('mktSweepTitle'))}</h3>
          </div>
          <div style="display:flex;align-items:center;gap:.4rem">
            <span class="pill ${state.marketSweep > 0 ? 'pill-gold' : ''}" id="sweepCountPill">${state.marketSweep} / ${sweepMax}</span>
            ${state.marketSweep > 0 ? `<button class="btn btn-sm btn-ghost" id="sweepResetBtn" type="button">${esc(t('mktSweepReset'))}</button>` : ''}
          </div>
        </div>

        <input type="range" id="marketSweepSlider" min="0" max="${sweepMax}" step="1" value="${state.marketSweep}" ${sweepMax === 0 ? 'disabled' : ''} aria-label="Sweep depth">

        <div class="sweep-metrics">
          <div class="sweep-cell">
            <span>${esc(t('mktSweepEth'))}</span>
            <b class="gold" id="sweepEthOut">${state.marketSweep > 0 ? weiToEth(sw.ethWei, 4) + ' ETH' : '0 ETH'}</b>
          </div>
          <div class="sweep-cell">
            <span>${esc(t('mktSweepQdcy'))}</span>
            <b class="mint" id="sweepQdcyOut">${state.marketSweep > 0 ? fmtInt(sw.qdcyAmt) : '0'}</b>
          </div>
          <div class="sweep-cell" style="grid-column:1 / -1">
            <span>${esc(t('mktSweepAvg'))}</span>
            <b class="cyan" id="sweepAvgOut">${state.marketSweep > 0 ? weiToEth(sw.avgPer100kWei, 4) + ' ETH / 100k' : '—'}</b>
          </div>
        </div>
      </div>
    </div>
  </div>

  ${!custody && !state.demo ? `<div class="banner" style="width:100%;margin:0">${esc(t('custodyMissing'))}</div>` : ''}
  ${pending ? `<div class="card card-active"><div class="card-head" style="margin-bottom:.4rem"><h3>⚠ Pending Step 2 Buy Inscription</h3><span class="pill pill-gold">ACTION REQUIRED</span></div>
    <p class="mono">listing ${esc(pending.listingId)} · payment ${txLink(pending.payHash)}</p>
    <button class="btn btn-gold" id="retryBuyBtn" type="button">${BOLT_SVG} Send Step 2 Buy Inscription</button></div>` : ''}

  <!-- TIER 2: ETCHED WAFER CASSETTE ORDERBOOK -->
  <div class="card">
    <div class="mkt-toolbar">
      <div>
        <div class="eyebrow">ETCHED WAFER CASSETTE ORDERBOOK</div>
        <h2>${esc(t('listings'))}</h2>
      </div>
      <div class="chip-row" style="margin:0">
        ${[
          ['all', t('mktFilterAll')],
          ['std', t('mktFilterStd')],
          ['split', t('mktFilterSplit')],
          ['whale', t('mktFilterWhale')],
          ['tranche', t('mktFilterTranche')],
        ].map(([k, lbl]) => `<button class="chip ${state.marketFilter === k ? 'active' : ''}" type="button" data-mkt-filter="${k}">${esc(lbl)}</button>`).join('')}
      </div>
    </div>
    ${filteredListings.length
      ? `<div class="cassette-grid" id="cassetteGrid">${cassetteHtml}</div>`
      : `<p class="muted">${esc(t('noListings'))}</p>`}
  </div>

  <!-- TIER 3: OPTICAL ASK LAUNCHPAD + LIVE EXECUTION TAPE -->
  <div class="grid grid-2">
    <div class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(t('mktLaunchEyebrow'))}</div>
          <h3>${esc(t('listTitle'))}</h3>
        </div>
        <span class="pill pill-live">${floorUnit > 0 ? 'FLOOR ' + floorUnit.toFixed(4) : 'OPEN'}</span>
      </div>

      <form id="listForm">
        <div class="radio-row" style="margin-bottom:.65rem">
          <label><input type="radio" name="listMode" value="amt" checked> ${esc(t('useAmount'))}</label>
          <label><input type="radio" name="listMode" value="tranche"> ${esc(t('useTranche'))}</label>
        </div>
        <div class="row">
          <div class="field" id="listAmtField"><label for="listAmt">${esc(t('listAmt'))} (${esc(TICK)})</label><input id="listAmt" inputmode="numeric" placeholder="100000"></div>
          <div class="field hidden" id="listTrancheField"><label for="listTranche">${esc(t('selectTranche'))}</label><select id="listTranche">${trancheOptions() || `<option value="">—</option>`}</select></div>
          <div class="field"><label for="listPrice">${esc(t('priceEth'))}</label><input id="listPrice" inputmode="decimal" placeholder="0.45"></div>
          <div class="field"><label for="listExp">${esc(t('expiryBlock'))}</label><input id="listExp" inputmode="numeric" placeholder=""></div>
        </div>

        ${floorUnit > 0 ? `<div class="chip-row" style="margin-top:.5rem">
          <button class="chip" type="button" data-price-mult="1.0">${esc(t('mktQuickFloor'))}</button>
          <button class="chip" type="button" data-price-mult="1.05">+5%</button>
          <button class="chip" type="button" data-price-mult="1.10">+10%</button>
        </div>` : ''}

        <div class="placement-meter" id="listPlacementMeter">
          <span class="muted">${esc(t('mktPlaceIdle'))}</span>
        </div>

        <button class="btn btn-gold" type="submit" style="margin-top:.75rem;width:100%" ${(!custody && !state.demo) ? 'disabled' : ''}>${BOLT_SVG} ${esc(t('listBtn'))}</button>
      </form>

      <h3 style="margin-top:1.3rem;margin-bottom:.6rem">${esc(t('myListings'))}</h3>
      ${state.myListings.length ? `<div class="my-list-stack">${state.myListings.map((l) => `
        <div class="my-list-row">
          <div>
            <strong class="soft">${fmtInt(l.amt)} ${esc(TICK)}</strong>
            <span class="muted"> · #${esc(shortAddr(String(l.id)))}</span>
          </div>
          <div style="display:flex;align-items:center;gap:.65rem">
            <span class="mint">${weiToEth(l.priceWei)} ETH</span>
            <button class="btn btn-sm btn-danger" data-cancel="${esc(l.id)}" type="button">${esc(t('cancel'))}</button>
          </div>
        </div>`).join('')}</div>`
        : `<p class="muted">${esc(t('noListings'))}</p>`}
    </div>

    <div class="card">
      <div class="card-head">
        <div>
          <div class="eyebrow">${esc(t('mktTapeEyebrow'))}</div>
          <h3>${esc(t('activity'))}</h3>
        </div>
        <span class="pill">${state.activity.length} EVENTS</span>
      </div>
      ${state.activity.length ? `<div class="exec-tape">${tapeHtml}</div>` : `<p class="muted">${esc(t('noData'))}</p>`}
    </div>
  </div>`;

  // Bind Market Clearinghouse interactions
  $('#demoMarketLockToggle')?.addEventListener('click', () => { state.demoMarketLocked = !state.demoMarketLocked; renderAll(); });

  el.querySelectorAll('[data-mkt-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.marketFilter = btn.dataset.mktFilter;
      renderMarket();
    });
  });

  // Bidirectional highlight between Spectrometer bars and Wafer Cassettes
  const crossHighlight = (listingId, on) => {
    el.querySelectorAll(`[data-spec-id="${CSS.escape(listingId)}"]`).forEach((b) => b.classList.toggle('active', on));
    el.querySelectorAll(`[data-cassette-id="${CSS.escape(listingId)}"]`).forEach((c) => c.classList.toggle('highlighted', on));
    const readout = $('#spectroHoverReadout');
    if (readout) {
      if (on) {
        const l = allActive.find((x) => String(x.id) === String(listingId));
        if (l) readout.innerHTML = `<b class="mint">${fmtInt(l.amt)} ${esc(TICK)}</b> · <b class="gold">${weiToEth(l.priceWei)} ETH</b> (${weiToEth(unitPricePer100k(l), 4)}/100k)`;
      } else {
        readout.textContent = t('mktSpectroHint');
      }
    }
  };

  el.querySelectorAll('[data-spec-id]').forEach((bar) => {
    const id = bar.dataset.specId;
    bar.addEventListener('mouseenter', () => crossHighlight(id, true));
    bar.addEventListener('mouseleave', () => crossHighlight(id, false));
    bar.addEventListener('click', () => {
      const card = el.querySelector(`[data-cassette-id="${CSS.escape(id)}"]`);
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      crossHighlight(id, true);
      setTimeout(() => crossHighlight(id, false), 1400);
    });
  });

  el.querySelectorAll('[data-cassette-id]').forEach((card) => {
    const id = card.dataset.cassetteId;
    card.addEventListener('mouseenter', () => crossHighlight(id, true));
    card.addEventListener('mouseleave', () => crossHighlight(id, false));
  });

  // Live Sweep Depth slider (no full panel re-render -> super smooth)
  const applySweep = (k) => {
    state.marketSweep = clamp(parseInt(k, 10) || 0, 0, sweepMax);
    const cur = computeSweepStats(state.marketSweep);
    const ids = new Set(allActive.slice(0, state.marketSweep).map((l) => String(l.id)));

    const pill = $('#sweepCountPill');
    if (pill) { pill.textContent = `${state.marketSweep} / ${sweepMax}`; pill.className = 'pill ' + (state.marketSweep > 0 ? 'pill-gold' : ''); }
    const e1 = $('#sweepEthOut'), e2 = $('#sweepQdcyOut'), e3 = $('#sweepAvgOut');
    if (e1) e1.textContent = state.marketSweep > 0 ? weiToEth(cur.ethWei, 4) + ' ETH' : '0 ETH';
    if (e2) e2.textContent = state.marketSweep > 0 ? fmtInt(cur.qdcyAmt) : '0';
    if (e3) e3.textContent = state.marketSweep > 0 ? weiToEth(cur.avgPer100kWei, 4) + ' ETH / 100k' : '—';

    el.querySelectorAll('[data-spec-id]').forEach((b) => {
      const hit = ids.has(b.dataset.specId);
      b.classList.toggle('in-sweep', hit);
      b.classList.toggle('dimmed', state.marketSweep > 0 && !hit);
    });
    el.querySelectorAll('[data-cassette-id]').forEach((c) => {
      c.classList.toggle('in-sweep', ids.has(c.dataset.cassetteId));
    });
  };

  $('#marketSweepSlider')?.addEventListener('input', (e) => applySweep(e.target.value));
  $('#sweepResetBtn')?.addEventListener('click', () => { state.marketSweep = 0; renderMarket(); });

  // Live Orderbook Placement Calculator for Listing Launchpad
  const getListingDraftAmt = () => {
    const mode = el.querySelector('input[name=listMode]:checked')?.value || 'amt';
    if (mode === 'tranche') {
      const trId = $('#listTranche')?.value;
      const tr = myTranches().find((x) => x.id === trId);
      return tr ? Number(tr.amt) : 0;
    }
    return Number($('#listAmt')?.value.trim()) || 0;
  };

  const updatePlacementMeter = () => {
    const meter = $('#listPlacementMeter');
    if (!meter) return;
    const amt = getListingDraftAmt();
    const ethVal = Number($('#listPrice')?.value.trim());
    if (!(amt > 0) || !(ethVal > 0)) {
      meter.className = 'placement-meter';
      meter.innerHTML = `<span class="muted">${esc(t('mktPlaceIdle'))}</span>`;
      return;
    }
    const per100k = (ethVal * 100000) / amt;
    const rank = unitPrices.filter((u) => u < per100k).length + 1;
    const isNewFloor = floorUnit <= 0 || per100k <= floorUnit;
    const diffPct = floorUnit > 0 ? ((per100k - floorUnit) / floorUnit) * 100 : 0;
    const diffStr = floorUnit > 0 ? `${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%` : '';

    meter.className = 'placement-meter' + (isNewFloor ? ' is-new-floor' : '');
    meter.innerHTML = `
      <span><strong class="${isNewFloor ? 'mint' : 'cyan'}">${per100k.toFixed(4)} ETH</strong> <span class="muted">/ 100k</span></span>
      <span class="pill ${isNewFloor ? 'pill-live' : 'pill-gold'}">${esc(isNewFloor ? t('mktPlaceNewFloor') : t('mktPlaceRank', { rank }))}${diffStr ? ' · ' + diffStr : ''}</span>`;
  };

  el.querySelectorAll('input[name=listMode]').forEach((r) => r.addEventListener('change', () => {
    const mode = el.querySelector('input[name=listMode]:checked').value;
    $('#listAmtField').classList.toggle('hidden', mode !== 'amt');
    $('#listTrancheField').classList.toggle('hidden', mode !== 'tranche');
    updatePlacementMeter();
  }));
  $('#listAmt')?.addEventListener('input', updatePlacementMeter);
  $('#listTranche')?.addEventListener('change', updatePlacementMeter);
  $('#listPrice')?.addEventListener('input', updatePlacementMeter);

  el.querySelectorAll('[data-price-mult]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const mult = Number(chip.dataset.priceMult) || 1;
      let amt = getListingDraftAmt();
      if (!(amt > 0)) {
        amt = 100000;
        const amtInp = $('#listAmt');
        if (amtInp && !$('#listAmtField').classList.contains('hidden')) amtInp.value = '100000';
      }
      const targetEth = ((floorUnit * mult * amt) / 100000);
      const priceInp = $('#listPrice');
      if (priceInp && Number.isFinite(targetEth) && targetEth > 0) {
        priceInp.value = targetEth.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
        updatePlacementMeter();
      }
    });
  });

  $('#listForm').addEventListener('submit', (ev) => { ev.preventDefault(); submitList().catch((e) => toast(e.message, true)); });
  el.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => openBuyModal(b.dataset.buy)));
  el.querySelectorAll('[data-cancel]').forEach((b) => b.addEventListener('click', () => cancelListing(b.dataset.cancel).catch((e) => toast(e.message, true))));
  $('#retryBuyBtn')?.addEventListener('click', () => retryBuyInscription().catch((e) => toast(e.message, true)));
}

/* ---------------- Dual-Step Optical Custody Settlement Modal ---------------- */
function openBuyModal(listingId) {
  if (!marketOpen()) { toast(t('marketClosed'), true); return; }
  const listing = state.listings.find((l) => String(l.id) === String(listingId));
  if (!listing) { toast('listing not found', true); return; }
  state.buyModal = { listing, step: 0, busy: false, payHash: null, error: null };
  $('#buyOverlay')?.classList.remove('hidden');
  $('#buyModal')?.classList.remove('hidden');
  renderBuyModal();
}

function closeBuyModal(force = false) {
  if (state.buyModal?.busy && !force) return;
  state.buyModal = null;
  $('#buyOverlay')?.classList.add('hidden');
  $('#buyModal')?.classList.add('hidden');
}

function renderBuyModal() {
  const bm = state.buyModal;
  const body = $('#buyModalBody');
  if (!bm || !body) return;
  const l = bm.listing;
  const custody = marketCustody() || l.custody;
  const s1Cls = bm.step === 1 ? 'active' : bm.step >= 2 ? 'done' : '';
  const s2Cls = bm.step === 2 ? 'active' : bm.step >= 3 ? 'done' : '';

  body.innerHTML = `
    <div class="settle-summary">
      <div><span>${esc(t('amount'))}</span><b class="mint">${fmtInt(l.amt)} ${esc(TICK)}</b></div>
      <div><span>${esc(t('priceEth'))}</span><b class="gold">${weiToEth(l.priceWei)} ETH</b></div>
      <div><span>${esc(t('per100k'))}</span><b>${weiToEth(unitPricePer100k(l), 4)} ETH</b></div>
      <div><span>${esc(t('seller'))}</span><b>${addrLink(l.seller)}</b></div>
      <div style="grid-column:1 / -1"><span>${esc(t('custody'))}</span><div class="mono soft" style="font-size:.76rem;margin-top:.12rem">${custody ? addrLink(custody) : '—'}</div></div>
    </div>

    <div class="settle-conduit">
      <div class="settle-step ${s1Cls}">
        <div class="settle-step-num"><i class="bus-led ${bm.step >= 2 ? '' : bm.step === 1 ? 'gold' : 'locked'}"></i>STEP 01</div>
        <div class="settle-step-title">${esc(t('buyStep1Title'))}</div>
        <div class="settle-step-sub">${bm.payHash ? txLink(bm.payHash) : esc(t('buyStep1Sub'))}</div>
      </div>
      <div class="settle-wire" aria-hidden="true"></div>
      <div class="settle-step ${s2Cls}">
        <div class="settle-step-num"><i class="bus-led ${bm.step >= 3 ? '' : bm.step === 2 ? 'gold' : 'locked'}"></i>STEP 02</div>
        <div class="settle-step-title">${esc(t('buyStep2Title'))}</div>
        <div class="settle-step-sub">${esc(t('buyStep2Sub'))}</div>
      </div>
    </div>

    ${state.demo ? `<div class="banner info" style="margin:0">${esc(t('buyDemoNote'))}</div>` : ''}
    ${bm.error ? `<div class="banner error" style="margin:0">${esc(bm.error)}</div>` : ''}

    <div style="display:flex;gap:.6rem;justify-content:flex-end;flex-wrap:wrap">
      <button class="btn btn-ghost" id="buyModalCancel" type="button" ${bm.busy ? 'disabled' : ''}>${esc(t('buyCancelBtn'))}</button>
      <button class="btn btn-gold" id="buyModalConfirm" type="button" ${bm.busy ? 'disabled' : ''}>
        ${BOLT_SVG} ${esc(bm.busy ? t('buyExecuting') : t('buyConfirmBtn'))}
      </button>
    </div>`;

  $('#buyModalCancel')?.addEventListener('click', () => closeBuyModal());
  $('#buyModalConfirm')?.addEventListener('click', () => executeModalBuy());
}

async function executeModalBuy() {
  const bm = state.buyModal;
  if (!bm || bm.busy) return;
  const listing = bm.listing;
  const listingId = listing.id;

  if (state.demo) {
    bm.busy = true; bm.step = 1; bm.error = null; renderBuyModal();
    await new Promise((r) => setTimeout(r, 420));
    bm.payHash = '0x' + 'demo'.repeat(16);
    bm.step = 2; renderBuyModal();
    await new Promise((r) => setTimeout(r, 420));
    bm.step = 3; bm.busy = false; renderBuyModal();
    toast(t('demoSent') + `pay ${weiToEth(listing.priceWei)} ETH to custody, data=qdecay-market:${listingId}\nthen buy inscription {listing:"${listingId}",pay:"0x…"}`);
    setTimeout(() => closeBuyModal(true), 600);
    return;
  }

  try {
    if (!state.account) throw new Error(t('connectFirst'));
    if (chainMismatch()) throw new Error(t('wrongChain'));
    const custody = marketCustody() || listing.custody;
    if (!isAddr(custody)) throw new Error(t('custodyMissing'));

    bm.busy = true; bm.step = 1; bm.error = null; renderBuyModal();
    toast('Step 1/2: sending ETH payment…');
    const payHash = await providerRequest('eth_sendTransaction', [{
      from: state.account, to: custody,
      value: '0x' + BigInt(listing.priceWei).toString(16),
      data: textDataHex('qdecay-market:' + listingId),
    }]);
    bm.payHash = payHash;
    state.pendingBuy = { listingId, payHash };
    localStorage.setItem('qdecay-pending-buy', JSON.stringify(state.pendingBuy));
    renderBuyModal();

    await waitReceipt(payHash);
    bm.step = 2; renderBuyModal();
    toast('Step 2/2: sending buy inscription…');
    await retryBuyInscription();
    bm.step = 3; bm.busy = false; renderBuyModal();
    setTimeout(() => closeBuyModal(true), 500);
  } catch (e) {
    bm.busy = false;
    bm.error = e.message || String(e);
    toast(bm.error, true);
    renderBuyModal();
  }
}

async function submitList() {
  if (!marketOpen()) throw new Error(t('marketClosed'));
  const custody = marketCustody(); if (!custody && !state.demo) throw new Error(t('custodyMissing'));
  if (!state.account) throw new Error(t('connectFirst'));
  const mode = document.querySelector('input[name=listMode]:checked').value;
  const priceWei = ethToWei($('#listPrice').value); if (BigInt(priceWei) === 0n) throw new Error('price must be > 0');
  const fields = { price: priceWei, to: custody || '0x2222222222222222222222222222222222222222' };
  if (mode === 'amt') {
    const amt = $('#listAmt').value.trim(); if (!/^\d+$/.test(amt) || BigInt(amt) === 0n) throw new Error('invalid amount');
    fields.amt = amt;
  } else {
    const tranche = $('#listTranche').value; if (!tranche) throw new Error(t('selectTranche'));
    fields.tranche = tranche;
  }
  const exp = $('#listExp').value.trim();
  if (exp) { if (!/^\d+$/.test(exp)) throw new Error('invalid expiry block'); fields.exp = Number(exp); }
  const hash = await sendInscription(inscription('list', fields));
  if (hash) setTimeout(() => loadMarket().then(renderMarket), 15000);
}
async function cancelListing(listingId) {
  if (!state.account) throw new Error(t('connectFirst'));
  const hash = await sendInscription(inscription('cancel-list', { listing: listingId }));
  if (hash) setTimeout(() => loadMarket().then(renderMarket), 15000);
}
async function retryBuyInscription() {
  const pending = state.pendingBuy; if (!pending) throw new Error('no pending buy');
  const hash = await sendInscription(inscription('buy', { listing: pending.listingId, pay: pending.payHash }));
  if (hash || state.demo) {
    state.pendingBuy = null; localStorage.removeItem('qdecay-pending-buy');
    toast('Buy inscription sent: ' + (hash || '(demo)'));
    setTimeout(() => { loadMarket().then(renderMarket); loadAddress(); }, 15000);
    renderMarket();
  }
}

/* ---------------- Studio (Step 4: 2.5D Optical Laser Slicer + IC Chip Tranches + Cryo wQDCY) ---------------- */
function parseSliceAmounts(raw) {
  const parts = String(raw || '').split(/[,\s]+/).filter(Boolean).map((s) => Number(s)).filter((n) => Number.isFinite(n) && n > 0);
  return parts.length ? parts : [50000, 50000];
}

function buildSlicerAmounts(total, count, ratioPct) {
  const tot = Math.max(2, Math.round(Number(total) || 100000));
  const c = clamp(Math.round(Number(count) || 2), 2, 5);
  if (c === 2) {
    const a = clamp(Math.round((tot * clamp(ratioPct, 1, 99)) / 100), 1, tot - 1);
    return [a, tot - a];
  }
  const base = Math.floor(tot / c);
  const arr = Array(c).fill(base);
  arr[c - 1] += tot - base * c;
  return arr;
}

// Render 2.5D Isometric Silicon Wafer Bar + Glowing Vertical Laser Cut Beams (Direction C)
function renderLaserSlicerSvg(amounts) {
  const list = amounts.length ? amounts : [50000, 50000];
  const total = list.reduce((a, b) => a + b, 0) || 100000;
  const W = 560, H = 196;
  // Isometric bar axis from bottom-left (x0, y0) to top-right (x1, y1)
  const x0 = 66, y0 = 148;
  const dx = 376, dy = -66; // length vector along the bar
  const wx = 56, wy = 28;   // width vector (isometric depth)
  const thick = 14;         // wafer bar thickness (extrusion downward)
  const gapFrac = list.length > 1 ? 0.032 : 0;
  const usable = Math.max(0.5, 1 - gapFrac * (list.length - 1));

  let cursor = 0;
  let piecesSvg = '';
  let lasersSvg = '';
  const palette = ['#00e599', '#38bdf8', '#eab308', '#34d399', '#a78bfa'];

  list.forEach((amt, idx) => {
    const frac = (amt / total) * usable;
    const uA = cursor;
    const uB = cursor + frac;
    cursor = uB + gapFrac;

    const p = (u, wv, z = 0) => [
      (x0 + dx * u + wx * wv).toFixed(1),
      (y0 + dy * u + wy * wv + z).toFixed(1),
    ];

    const tl = p(uA, 0, 0), tr = p(uB, 0, 0), br = p(uB, 1, 0), bl = p(uA, 1, 0);
    const blD = p(uA, 1, thick), brD = p(uB, 1, thick), trD = p(uB, 0, thick);
    const col = palette[idx % palette.length];

    // Top die wafer face + extruded front & right walls
    piecesSvg += `
      <g class="wafer-slice">
        <polygon points="${bl.join(',')} ${br.join(',')} ${brD.join(',')} ${blD.join(',')}" fill="rgba(8,18,24,0.95)" stroke="${col}" stroke-opacity="0.48" stroke-width="0.9"/>
        <polygon points="${br.join(',')} ${tr.join(',')} ${trD.join(',')} ${brD.join(',')}" fill="rgba(5,12,18,0.98)" stroke="${col}" stroke-opacity="0.35" stroke-width="0.9"/>
        <polygon points="${tl.join(',')} ${tr.join(',')} ${br.join(',')} ${bl.join(',')}" fill="url(#waferTopGrad)" stroke="${col}" stroke-opacity="0.88" stroke-width="1.2"/>
        <line x1="${p(uA + frac * 0.15, 0.35, 0)[0]}" y1="${p(uA + frac * 0.15, 0.35, 0)[1]}" x2="${p(uB - frac * 0.15, 0.35, 0)[0]}" y2="${p(uB - frac * 0.15, 0.35, 0)[1]}" stroke="${col}" stroke-opacity="0.28" stroke-width="0.8"/>
        <line x1="${p(uA + frac * 0.15, 0.68, 0)[0]}" y1="${p(uA + frac * 0.15, 0.68, 0)[1]}" x2="${p(uB - frac * 0.15, 0.68, 0)[0]}" y2="${p(uB - frac * 0.15, 0.68, 0)[1]}" stroke="${col}" stroke-opacity="0.22" stroke-width="0.8"/>
      </g>`;

    // Callout label above/below piece midpoint
    const midU = (uA + uB) / 2;
    const labelPt = p(midU, idx % 2 === 0 ? -0.42 : 1.55, idx % 2 === 0 ? -6 : 16);
    const anchorPt = p(midU, idx % 2 === 0 ? 0.15 : 0.85, 0);
    piecesSvg += `
      <line x1="${anchorPt[0]}" y1="${anchorPt[1]}" x2="${labelPt[0]}" y2="${labelPt[1]}" stroke="${col}" stroke-opacity="0.45" stroke-dasharray="2 2"/>
      <text x="${labelPt[0]}" y="${Number(labelPt[1]) + (idx % 2 === 0 ? -4 : 11)}" text-anchor="middle" fill="${col}" font-size="11" font-weight="700" font-family="ui-monospace,monospace">${esc(fmtInt(amt))}</text>`;

    // Vertical Optical Laser Cut Beam inside each gap between slices
    if (idx < list.length - 1) {
      const cutU = uB + gapFrac * 0.5;
      const cutMid = p(cutU, 0.5, 0);
      const cutBack = p(cutU, 0, 0);
      const cutFront = p(cutU, 1, 0);
      lasersSvg += `
        <g class="slicer-laser-beam">
          <line x1="${cutMid[0]}" y1="6" x2="${cutMid[0]}" y2="${cutMid[1]}" stroke="#00e599" stroke-width="10" stroke-opacity="0.18" filter="url(#sliceGlow)"/>
          <line x1="${cutMid[0]}" y1="6" x2="${cutMid[0]}" y2="${cutMid[1]}" stroke="#00e599" stroke-width="3.2" stroke-opacity="0.72"/>
          <line x1="${cutMid[0]}" y1="6" x2="${cutMid[0]}" y2="${cutMid[1]}" stroke="#ecfff8" stroke-width="1.2" stroke-opacity="0.96"/>
          <line x1="${cutBack[0]}" y1="${cutBack[1]}" x2="${cutFront[0]}" y2="${cutFront[1]}" stroke="#ffffff" stroke-width="1.6" stroke-opacity="0.92" filter="url(#sliceGlow)"/>
          <circle cx="${cutMid[0]}" cy="${cutMid[1]}" r="8" fill="url(#laserSparkGrad)"/>
          <circle cx="${cutMid[0]}" cy="${cutMid[1]}" r="2.2" fill="#ffffff"/>
        </g>`;
    }
  });

  return `
  <svg class="slicer-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid meet">
    <defs>
      <linearGradient id="waferTopGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#17343c"/>
        <stop offset="55%" stop-color="#0d1f28"/>
        <stop offset="100%" stop-color="#08131a"/>
      </linearGradient>
      <radialGradient id="laserSparkGrad" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffffff" stop-opacity="0.95"/>
        <stop offset="35%" stop-color="#00e599" stop-opacity="0.75"/>
        <stop offset="100%" stop-color="#00e599" stop-opacity="0"/>
      </radialGradient>
      <filter id="sliceGlow" x="-30%" y="-20%" width="160%" height="140%">
        <feGaussianBlur stdDeviation="2.6" result="b"/>
        <feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge>
      </filter>
    </defs>
    <!-- Laser emitter rail at top -->
    <line x1="50" y1="8" x2="510" y2="8" stroke="rgba(160,220,205,0.22)" stroke-width="1.2"/>
    <text x="14" y="20" fill="#6c8093" font-size="9.5" font-family="ui-monospace,monospace">LASER CUTTING PLANE · ${esc(fmtInt(total))} ${esc(TICK)}</text>
    ${piecesSvg}
    ${lasersSvg}
  </svg>`;
}

function reserveRows() {
  const r = state.reserve;
  if (!r) return `<p class="muted">${esc(t('reserveUnavailable'))}${state.reserveError ? ` <span class="mono">(${esc(state.reserveError)})</span>` : ''}</p>`;
  const rows = [];
  const walk = (obj, prefix) => {
    for (const [k, v] of Object.entries(obj || {})) {
      if (v === null || v === undefined) continue;
      if (typeof v === 'object' && !Array.isArray(v)) walk(v, prefix + k + '.');
      else if (!Array.isArray(v)) rows.push([prefix + k, v]);
    }
  };
  walk(r, '');
  return `<dl class="kv">${rows.map(([k, v]) => {
    const label = I18N[lang]['rKey_' + k] || k;
    let valHtml;
    if (typeof v === 'boolean') valHtml = `<span class="pill ${v ? 'pill-live' : 'pill-locked'}">${v ? (lang === 'zh' ? '是' : 'YES') : (lang === 'zh' ? '否' : 'NO')}</span>`;
    else if (isAddr(v)) valHtml = addrLink(v);
    else if (/^\d+$/.test(String(v))) valHtml = fmtInt(v);
    else valHtml = esc(v);
    return `<dt>${esc(label)}</dt><dd class="mono">${valHtml}</dd>`;
  }).join('')}</dl>`;
}

function renderStudio() {
  const el = $('#panel-studio');
  const bal = myBalances();
  const tranches = myTranches();
  const deposits = state.addressData?.deposits || [];
  const depDefault = 'dep_' + Date.now().toString(36);
  const bridgeIsOpen = bridgeOpen();
  const bridgeDisabled = bridgeIsOpen ? '' : 'disabled';
  const parsedSlices = parseSliceAmounts(state.slicerAmts);
  const sliceSum = parsedSlices.reduce((a, b) => a + b, 0);

  el.innerHTML = `
  <div class="grid grid-stats">
    ${statCard(fmtInt(bal.fungible), `${t('fungible')} ${TICK}`)}
    ${statCard(fmtInt(bal.tranche), t('trancheBal'))}
    ${statCard(`<span class="mint">${fmtInt(bal.total)}</span>`, `${t('total')} ${TICK}`)}
    ${statCard(state.ethBalanceWei != null ? weiToEth(state.ethBalanceWei) + ' ETH' : '—', t('ethBalance'))}
  </div>
  ${!state.account ? `<div class="banner" style="width:100%;margin:0">${esc(t('connectFirst'))}</div>` : ''}

  <!-- TIER 1: IC CHIP TRANCHE TICKET MATRIX -->
  <div class="card">
    <div class="card-head">
      <div><div class="eyebrow">UTXO LOT MANAGEMENT</div><h2>${esc(t('tranches'))} <span class="muted">(${tranches.length})</span></h2></div>
      <span class="pill pill-live">${lang === 'zh' ? '10万标准张 · 勾选多张一键合并' : '100k std lot · check 2+ to merge'}</span>
    </div>
    ${tranches.length ? `
      <div class="tranche-grid">
        ${tranches.map((tr) => {
          const isLocked = Boolean(tr.lockedByDeposit || tr.lockedByListing);
          const lockLabel = tr.lockedByDeposit ? 'deposit ' + shortAddr(String(tr.lockedByDeposit))
            : tr.lockedByListing ? 'listing ' + shortAddr(String(tr.lockedByListing)) : t('unlocked');
          const isStd = String(tr.amt) === '100000';
          return `<label class="tranche-ticket ${isLocked ? 'locked' : ''}" data-amt="${esc(tr.amt)}">
            <div class="tranche-head">
              <div class="tranche-ticket-row">
                <span class="ic-chip-icon">${CHIP_SVG}</span>
                <div>
                  <div class="tranche-amt">${fmtInt(tr.amt)} <span class="muted" style="font-size:.6em">${esc(TICK)}</span></div>
                  <div class="mono muted" style="font-size:.73rem" title="${esc(tr.id)}">${esc(shortAddr(tr.id))}</div>
                </div>
              </div>
              <input type="checkbox" class="merge-check" value="${esc(tr.id)}" ${isLocked ? 'disabled' : ''}>
            </div>
            <div class="tranche-head" style="margin-top:.25rem">
              <span class="pill ${isStd ? '' : 'pill-gold'}">${isStd ? 'STD 100K' : 'SPLIT'}</span>
              <span class="pill ${isLocked ? 'pill-locked' : 'pill-live'}">${esc(lockLabel)}</span>
            </div>
          </label>`;
        }).join('')}
      </div>
      <div class="merge-bar hidden" id="mergeBar">
        <span class="mono mint" id="mergeSummary"></span>
        <button class="btn btn-primary btn-sm" id="mergeBtn" type="button">${esc(t('merge'))}</button>
      </div>`
      : `<p class="muted">${esc(t('noData'))}</p>`}
  </div>

  <!-- TIER 2: 2.5D OPTICAL LASER SLICER BENCH + TRANSFERS -->
  <div class="studio-slicer-grid">
    <div class="card slicer-card">
      <div class="card-head" style="margin-bottom:.1rem">
        <div>
          <div class="eyebrow">${esc(t('slicerEyebrow'))}</div>
          <h2>${esc(t('slicerTitle'))}</h2>
        </div>
        <span class="pill pill-live" id="slicerSumBadge">${fmtInt(sliceSum)} ${esc(TICK)} · ${parsedSlices.length} ${esc(t('slicerPieces'))}</span>
      </div>

      <div class="slicer-stage" id="slicerStage">${renderLaserSlicerSvg(parsedSlices)}</div>

      <div class="slicer-toolbar">
        <div class="slicer-stepper">
          <span class="muted">${esc(t('slicerPieces'))}:</span>
          <button class="step-btn" id="sliceDecBtn" type="button" ${state.slicerCount <= 2 ? 'disabled' : ''}>−</button>
          <strong class="mint" id="sliceCountVal" style="min-width:1.4rem;text-align:center">${state.slicerCount}</strong>
          <button class="step-btn" id="sliceIncBtn" type="button" ${state.slicerCount >= 5 ? 'disabled' : ''}>+</button>
        </div>

        <div class="slicer-ratio-wrap" style="flex:1;justify-content:flex-end">
          <span class="muted">${esc(t('slicerRatio'))}:</span>
          <input type="range" id="sliceRatioSlider" min="1" max="99" step="1" value="${state.slicerRatio}" aria-label="Split ratio">
          <strong class="cyan" id="sliceRatioText" style="min-width:4.4rem;text-align:right">${state.slicerRatio}% / ${100 - state.slicerRatio}%</strong>
        </div>
      </div>

      <div class="slicer-pieces-list" id="slicerPiecesList">
        ${parsedSlices.map((v, i) => `<span class="slice-pill"><small>#${i + 1}</small> ${fmtInt(v)} ${esc(TICK)}</span>`).join('')}
      </div>

      <form id="splitForm">
        <div class="row">
          <div class="field" style="flex:0 1 160px">
            <label for="sliceTotalInput">${esc(t('slicerLotLabel'))}</label>
            <input id="sliceTotalInput" inputmode="numeric" value="${esc(state.slicerTotal)}">
          </div>
          <div class="field">
            <label for="splitAmts">${esc(t('splitAmts'))}</label>
            <input id="splitAmts" value="${esc(state.slicerAmts)}" placeholder="50000, 50000">
          </div>
        </div>
        <div class="chip-row" style="margin:.5rem 0 .65rem">
          <button class="chip" type="button" data-split="50000, 50000">50k / 50k</button>
          <button class="chip" type="button" data-split="25000, 25000, 50000">25k / 25k / 50k</button>
          <button class="chip" type="button" data-split="10000, 10000, 10000, 10000, 10000">10k × 5</button>
          <button class="chip" type="button" data-split="1000, 99000">1k / 99k</button>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:.65rem;flex-wrap:wrap">
          <span class="muted" style="font-size:.75rem">${esc(t('slicerManualHint'))}</span>
          <button class="btn btn-gold" type="submit">${BOLT_SVG} ${esc(t('slicerSendBtn'))}</button>
        </div>
      </form>
    </div>

    <div class="studio-transfer-stack">
      <div class="card" style="flex:1">
        <div class="card-head">
          <div><div class="eyebrow">PEER-TO-PEER FUNGIBLE</div><h3>${esc(t('transfer'))}</h3></div>
          <span class="pill pill-live">OPEN</span>
        </div>
        <form id="transferForm">
          <div class="row">
            <div class="field"><label for="transferAmt">${esc(t('amount'))}</label><input id="transferAmt" inputmode="numeric" placeholder="10000"></div>
            <div class="field"><label for="transferTo">${esc(t('to'))}</label><input id="transferTo" placeholder="0x…"></div>
          </div>
          <button class="btn btn-primary" type="submit" style="margin-top:.8rem;width:100%">${esc(t('send'))}</button>
        </form>
      </div>

      <div class="card" style="flex:1">
        <div class="card-head">
          <div><div class="eyebrow">WHOLE LOT TRANSFER</div><h3>${esc(t('transferTranche'))}</h3></div>
          <span class="pill pill-live">OPEN</span>
        </div>
        <form id="transferTrancheForm">
          <div class="row">
            <div class="field"><label for="ttId">${esc(t('selectTranche'))}</label><select id="ttId">${trancheOptions() || '<option value="">—</option>'}</select></div>
            <div class="field"><label for="ttTo">${esc(t('to'))}</label><input id="ttTo" placeholder="0x…"></div>
          </div>
          <button class="btn btn-primary" type="submit" style="margin-top:.8rem;width:100%">${esc(t('send'))}</button>
        </form>
      </div>
    </div>
  </div>

  <!-- TIER 3: CRYO-STANDBY wQDCY BRIDGE & RESERVE PROOF -->
  <div class="grid grid-2">
    <div class="card bridge-standby">
      <div class="card-head">
        <div><div class="eyebrow">ERC-20 WRAPPER BRIDGE · CRYO STANDBY</div><h3>${esc(t('deposit'))}</h3></div>
        <span class="pill ${bridgeIsOpen ? 'pill-live' : 'pill-locked'}">
          <span class="${bridgeIsOpen ? 'pulse-dot' : 'cryo-dot'}"></span>
          ${esc(bridgeIsOpen ? t('bridgeOpenBadge') : t('bridgeStandbyBadge'))}
        </span>
      </div>
      <div class="swap-preview">
        <div class="swap-box"><small>INSCRIPTION</small><strong>${esc(TICK)}</strong></div>
        <div class="muted">⇄</div>
        <div class="swap-box"><small>ERC-20 CONTRACT</small><strong class="soft">w${esc(TICK)}</strong></div>
      </div>
      ${bridgeIsOpen ? '' : `<div class="banner info" role="status">${esc(t('bridgeClosed'))}</div>`}
      <form id="depositForm">
        <div class="radio-row" style="margin-bottom:.6rem">
          <label><input type="radio" name="depMode" value="amt" checked ${bridgeDisabled}> ${esc(t('useAmount'))}</label>
          <label><input type="radio" name="depMode" value="tranche" ${bridgeDisabled}> ${esc(t('useTranche'))}</label>
        </div>
        <div class="row">
          <div class="field" id="depAmtField"><label for="depAmt">${esc(t('amount'))}</label><input id="depAmt" inputmode="numeric" placeholder="100000" ${bridgeDisabled}></div>
          <div class="field hidden" id="depTrancheField"><label for="depTranche">${esc(t('selectTranche'))}</label><select id="depTranche" ${bridgeDisabled}>${trancheOptions() || '<option value="">—</option>'}</select></div>
          <div class="field"><label for="depTo">${esc(t('custody'))}</label><input id="depTo" value="${esc(custodyAddress() || '')}" placeholder="0x…" ${bridgeDisabled}></div>
          <div class="field"><label for="depId">${esc(t('depId'))}</label><input id="depId" value="${esc(depDefault)}" ${bridgeDisabled}></div>
        </div>
        <button class="btn btn-gold" type="submit" style="margin-top:.75rem" ${bridgeDisabled}>${esc(t('send'))}</button>
      </form>
    </div>

    <div class="card bridge-standby">
      <div class="card-head">
        <div><div class="eyebrow">MAINNET CONTRACT &amp; RESERVE</div><h3>w${esc(TICK)} ${esc(t('reserve'))}</h3></div>
        ${wrapperAddress() ? `<button class="btn btn-sm btn-ghost" id="copyWrapperBtn" type="button">${esc(t('copy'))}</button>` : ''}
      </div>
      <div class="code-box" style="margin-bottom:.85rem">
        <span>${wrapperAddress() ? addrLink(wrapperAddress()) : '—'}</span>
        <span class="pill pill-locked"><span class="cryo-dot"></span> DEPLOYED</span>
      </div>
      ${reserveRows()}
      <h3 style="margin-top:1.1rem;margin-bottom:.55rem">${esc(t('deposits'))}</h3>
      ${deposits.length ? `<div class="table-wrap"><table><thead><tr><th>ID</th><th class="num">${esc(t('amount'))}</th><th>Status</th><th>Tx</th></tr></thead>
        <tbody>${deposits.map((d) => `<tr><td class="mono">${esc(d.dep)}</td><td class="num">${fmtInt(d.amt)}</td>
          <td><span class="pill">${esc(d.status || '—')}</span></td><td>${txLink(d.txHash)}</td></tr>`).join('')}</tbody></table></div>`
        : `<p class="muted">${esc(t('noData'))}</p>`}
    </div>
  </div>`;

  const afterSend = (hash) => { if (hash) setTimeout(() => loadAddress().then(renderStudio), 15000); };
  const guard = (fn) => (ev) => { ev.preventDefault(); fn().then(afterSend).catch((e) => toast(e.message, true)); };

  // Live 2.5D Laser Slicer state & DOM updater (no full panel re-render -> buttery smooth dragging)
  const updateSlicerView = (amtsArr, flash = false) => {
    const clean = amtsArr.length ? amtsArr : [50000, 50000];
    const sum = clean.reduce((a, b) => a + b, 0);
    const stage = $('#slicerStage');
    if (stage) {
      stage.innerHTML = renderLaserSlicerSvg(clean);
      if (flash) {
        stage.classList.remove('cut-flash');
        void stage.offsetWidth;
        stage.classList.add('cut-flash');
      }
    }
    const badge = $('#slicerSumBadge');
    if (badge) badge.textContent = `${fmtInt(sum)} ${TICK} · ${clean.length} ${t('slicerPieces')}`;
    const listEl = $('#slicerPiecesList');
    if (listEl) {
      listEl.innerHTML = clean.map((v, i) => `<span class="slice-pill"><small>#${i + 1}</small> ${fmtInt(v)} ${esc(TICK)}</span>`).join('');
    }
    const cntVal = $('#sliceCountVal');
    if (cntVal) cntVal.textContent = String(state.slicerCount);
    const decB = $('#sliceDecBtn'), incB = $('#sliceIncBtn');
    if (decB) decB.disabled = state.slicerCount <= 2;
    if (incB) incB.disabled = state.slicerCount >= 5;
    const rt = $('#sliceRatioText');
    if (rt) rt.textContent = `${state.slicerRatio}% / ${100 - state.slicerRatio}%`;
  };

  const recomputeFromControls = (flash = false) => {
    const arr = buildSlicerAmounts(state.slicerTotal, state.slicerCount, state.slicerRatio);
    state.slicerAmts = arr.join(', ');
    const inp = $('#splitAmts');
    if (inp) inp.value = state.slicerAmts;
    updateSlicerView(arr, flash);
  };

  $('#sliceDecBtn')?.addEventListener('click', () => {
    if (state.slicerCount > 2) { state.slicerCount--; recomputeFromControls(true); }
  });
  $('#sliceIncBtn')?.addEventListener('click', () => {
    if (state.slicerCount < 5) { state.slicerCount++; recomputeFromControls(true); }
  });
  $('#sliceRatioSlider')?.addEventListener('input', (e) => {
    state.slicerCount = 2;
    state.slicerRatio = clamp(parseInt(e.target.value, 10) || 50, 1, 99);
    recomputeFromControls(false);
  });
  $('#sliceTotalInput')?.addEventListener('input', (e) => {
    const v = parseInt(e.target.value, 10);
    if (Number.isFinite(v) && v >= 2) {
      state.slicerTotal = v;
      recomputeFromControls(false);
    }
  });
  $('#splitAmts')?.addEventListener('input', (e) => {
    state.slicerAmts = e.target.value;
    const arr = parseSliceAmounts(state.slicerAmts);
    state.slicerCount = clamp(arr.length, 2, 5);
    const sum = arr.reduce((a, b) => a + b, 0);
    if (arr.length === 2 && sum > 0) {
      state.slicerRatio = clamp(Math.round((arr[0] / sum) * 100), 1, 99);
      const sl = $('#sliceRatioSlider'); if (sl) sl.value = String(state.slicerRatio);
    }
    updateSlicerView(arr, false);
  });

  el.querySelectorAll('[data-split]').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.slicerAmts = chip.dataset.split;
      const inp = $('#splitAmts'); if (inp) inp.value = state.slicerAmts;
      const arr = parseSliceAmounts(state.slicerAmts);
      state.slicerCount = clamp(arr.length, 2, 5);
      const sum = arr.reduce((a, b) => a + b, 0);
      if (sum >= 2) {
        state.slicerTotal = sum;
        const totInp = $('#sliceTotalInput'); if (totInp) totInp.value = String(sum);
      }
      if (arr.length === 2 && sum > 0) {
        state.slicerRatio = clamp(Math.round((arr[0] / sum) * 100), 1, 99);
        const sl = $('#sliceRatioSlider'); if (sl) sl.value = String(state.slicerRatio);
      }
      updateSlicerView(arr, true);
    });
  });

  const syncMerge = () => {
    const checks = [...el.querySelectorAll('.merge-check')];
    let count = 0, sum = 0n;
    for (const c of checks) {
      const card = c.closest('.tranche-ticket');
      card?.classList.toggle('selected', c.checked);
      if (c.checked) { count++; try { sum += BigInt(card?.dataset.amt || '0'); } catch {} }
    }
    $('#mergeBar')?.classList.toggle('hidden', count === 0);
    const summary = $('#mergeSummary');
    if (summary) summary.textContent = t('mergeCount', { n: count, amt: fmtInt(sum.toString()) });
  };
  el.querySelectorAll('.merge-check').forEach((c) => c.addEventListener('change', syncMerge));
  $('#mergeBtn')?.addEventListener('click', () => {
    const ids = [...el.querySelectorAll('.merge-check:checked')].map((c) => c.value);
    if (ids.length < 2) { toast(lang === 'zh' ? '请至少选择 2 张票据进行合并' : 'select at least 2 tranches', true); return; }
    sendInscription(inscription('merge', { ids })).then(afterSend).catch((e) => toast(e.message, true));
  });

  $('#splitForm').addEventListener('submit', guard(async () => {
    const amts = $('#splitAmts').value.split(/[,\s]+/).filter(Boolean);
    if (!amts.length || amts.some((a) => !/^\d+$/.test(a) || BigInt(a) === 0n)) throw new Error('invalid amounts');
    updateSlicerView(amts.map(Number), true);
    return sendInscription(inscription('split', { amts }));
  }));
  $('#transferForm').addEventListener('submit', guard(async () => {
    const amt = $('#transferAmt').value.trim(), to = $('#transferTo').value.trim();
    if (!/^\d+$/.test(amt) || BigInt(amt) === 0n) throw new Error('invalid amount');
    if (!isAddr(to)) throw new Error('invalid recipient');
    return sendInscription(inscription('transfer', { amt, to }));
  }));
  $('#transferTrancheForm').addEventListener('submit', guard(async () => {
    const id = $('#ttId').value, to = $('#ttTo').value.trim();
    if (!id) throw new Error(t('selectTranche'));
    if (!isAddr(to)) throw new Error('invalid recipient');
    return sendInscription(inscription('transfer-tranche', { id, to }));
  }));
  el.querySelectorAll('input[name=depMode]').forEach((r) => r.addEventListener('change', () => {
    const mode = el.querySelector('input[name=depMode]:checked').value;
    $('#depAmtField').classList.toggle('hidden', mode !== 'amt');
    $('#depTrancheField').classList.toggle('hidden', mode !== 'tranche');
  }));
  $('#depositForm').addEventListener('submit', guard(async () => {
    if (!bridgeOpen()) throw new Error(t('bridgeClosed'));
    const mode = el.querySelector('input[name=depMode]:checked').value;
    const to = $('#depTo').value.trim(), dep = $('#depId').value.trim();
    if (!isAddr(to)) throw new Error('invalid custody address');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(dep)) throw new Error('invalid deposit id');
    const fields = { dep, to };
    if (mode === 'amt') {
      const amt = $('#depAmt').value.trim();
      if (!/^\d+$/.test(amt) || BigInt(amt) === 0n) throw new Error('invalid amount');
      fields.amt = amt;
    } else {
      const tranche = $('#depTranche').value; if (!tranche) throw new Error(t('selectTranche'));
      fields.tranche = tranche;
    }
    return sendInscription(inscription('deposit', fields));
  }));
  $('#copyWrapperBtn')?.addEventListener('click', () => copyText(wrapperAddress()));
}

/* ---------------- Verifiable Ledger Slide-Over Drawer (Step 4: Optical Hash Scan Sweep) ---------------- */
function openAuditDrawer() { $('#auditOverlay').classList.remove('hidden'); $('#auditDrawer').classList.remove('hidden'); renderAuditDrawer(); }
function closeAuditDrawer() { $('#auditOverlay').classList.add('hidden'); $('#auditDrawer').classList.add('hidden'); }

async function runAddressAudit(rawAddr) {
  const addr = String(rawAddr || '').trim();
  state.auditQuery = addr;
  if (!isAddr(addr)) {
    state.auditError = lang === 'zh' ? '请输入合法的 0x 以太坊地址（42 位）' : 'Enter a valid 0x address (42 chars)';
    state.auditResult = null; renderAuditDrawer(); return;
  }
  state.auditLoading = true;
  state.auditError = null;
  state.auditResult = null;
  renderAuditDrawer();

  const minScanDelay = new Promise((r) => setTimeout(r, 340));
  try {
    let data;
    if (state.demo) {
      const lower = addr.toLowerCase();
      if (lower === DEMO_ACCOUNT.toLowerCase()) data = state.addressData;
      else {
        const hit = (state.holders || []).find((h) => h.address.toLowerCase() === lower);
        data = {
          address: addr, balances: { [TICK]: hit ? hit.balance : '0' },
          trancheBalances: { [TICK]: '0' }, totalBalances: { [TICK]: hit ? hit.balance : '0' }, tranches: { [TICK]: [] },
        };
      }
    } else {
      data = await api(`/api/address/${addr}`);
    }
    await minScanDelay;
    state.auditResult = data;
    triggerOpticalPulse('subproof');
  } catch (e) {
    await minScanDelay;
    state.auditError = e.message || String(e);
    state.auditResult = null;
  } finally {
    state.auditLoading = false;
    renderAuditDrawer();
  }
}

function renderAuditDrawer() {
  const body = $('#auditBody'); if (!body) return;
  const root = state.overview?.stateRoot || state.config?.stateRoot || null;
  const tip = state.overview?.tipBlock;
  const topHolder = state.holders?.[0]?.address || '';
  const r = state.auditResult;
  const replayCmd = 'npm run indexer';
  body.innerHTML = `
  <div class="card">
    <div class="card-head"><h3>${esc(t('auditStateTitle'))}</h3><span class="pill pill-live"><span class="pulse-dot"></span>SYNCED</span></div>
    <dl class="kv">
      <dt>${esc(t('chain'))}</dt><dd class="mono">${esc(expectedChainId())}</dd>
      <dt>${esc(t('tip'))}</dt><dd class="mono">${tip != null && tip >= 0 ? '#' + fmtInt(tip) : 'PRE-GENESIS'}</dd>
      <dt>${esc(t('stateRoot'))}</dt><dd class="mono">${root ? `<span class="mint">${esc(root)}</span>` : `<span class="muted">${esc(t('stateRootPending'))}</span>`}</dd>
    </dl>
    ${root ? `<button class="btn btn-sm btn-ghost" id="copyRootBtn" type="button" style="margin-top:.7rem">${esc(t('copy'))} State Root</button>` : ''}
  </div>
  <div class="card">
    <div class="card-head"><h3>${esc(t('verifyAddrTitle'))}</h3></div>
    <form id="auditAddrForm"><div class="row">
      <div class="field"><input id="auditAddrInput" value="${esc(state.auditQuery)}" placeholder="${esc(t('verifyAddrPlaceholder'))}"></div>
      <button class="btn btn-gold" type="submit" ${state.auditLoading ? 'disabled' : ''}>${esc(state.auditLoading ? t('loading') : t('verifyBtn'))}</button>
    </div></form>
    <div class="chip-row">
      ${topHolder ? `<button class="chip" type="button" id="auditPickTop">${esc(t('quickTopHolder'))}</button>` : ''}
      ${state.account ? `<button class="chip" type="button" id="auditPickMe">${esc(t('quickMyWallet'))}</button>` : ''}
    </div>
    ${state.auditLoading ? `<div class="audit-scan-box"><div class="audit-scan-bar"></div><span>${esc(t('auditScanning'))}</span></div>` : ''}
    ${state.auditError ? `<p class="decay mono" style="font-size:.8rem">${esc(state.auditError)}</p>` : ''}
    ${r ? `<div class="audit-verified-card">
      <div class="card-head" style="margin-bottom:.5rem">
        <span class="pill pill-live">✓ ${esc(t('auditVerified'))}</span>
        <span class="mono muted" style="font-size:.72rem">${tip != null && tip >= 0 ? '#' + fmtInt(tip) : 'DEMO'}</span>
      </div>
      <div class="mono" style="margin:0 0 .65rem">${addrLink(r.address || state.auditQuery)}</div>
      <dl class="kv">
        <dt>${esc(t('fungible'))}</dt><dd class="mono">${fmtInt(r.balances?.[TICK] ?? '0')} ${esc(TICK)}</dd>
        <dt>${esc(t('trancheBal'))}</dt><dd class="mono">${fmtInt(r.trancheBalances?.[TICK] ?? '0')} ${esc(TICK)}</dd>
        <dt>${esc(t('total'))}</dt><dd class="mono mint"><b>${fmtInt(r.totalBalances?.[TICK] ?? '0')} ${esc(TICK)}</b></dd>
        <dt>${esc(t('tranches'))}</dt><dd class="mono">${(r.tranches?.[TICK] || []).length}</dd>
      </dl>
    </div>` : ''}
  </div>
  <div class="card">
    <div class="card-head"><h3>${esc(t('replayTitle'))}</h3></div>
    <p class="soft" style="font-size:.82rem">${esc(t('replayDesc'))}</p>
    <div class="code-box"><code>${replayCmd}</code><button class="btn btn-sm btn-ghost" id="copyReplayBtn" type="button">${esc(t('copy'))}</button></div>
  </div>`;
  $('#copyRootBtn')?.addEventListener('click', () => copyText(root));
  $('#copyReplayBtn')?.addEventListener('click', () => copyText(replayCmd));
  $('#auditAddrForm')?.addEventListener('submit', (e) => { e.preventDefault(); runAddressAudit($('#auditAddrInput')?.value); });
  $('#auditPickTop')?.addEventListener('click', () => runAddressAudit(topHolder));
  $('#auditPickMe')?.addEventListener('click', () => runAddressAudit(state.account));
}

/* ---------------- Shell / Boot ---------------- */
function switchTab(nextTab) {
  state.tab = nextTab;
  renderAll();
  if (!state.demo && state.tab === 'market') loadMarket().then(renderMarket).catch(() => {});
  if (!state.demo && state.tab === 'studio') {
    loadAddress().then(renderStudio).catch(() => {});
    loadReserve().then(renderStudio).catch(() => {});
  }
  if (!state.demo && state.tab === 'mine') {
    refreshWallet().then(() => { loadAddress().then(renderMine); }).catch(() => {});
  }
}

function renderAll() {
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : lang;
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  $('#langSelect').value = lang;
  document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === state.tab));
  for (const name of ['overview', 'mine', 'market', 'studio']) {
    $('#panel-' + name).classList.toggle('hidden', name !== state.tab);
  }
  renderBanner();
  renderOverview();
  if (!state.miner?.active) renderMine(); else updateMineProgress();
  renderMarket();
  renderStudio();
  if (!$('#auditDrawer').classList.contains('hidden')) renderAuditDrawer();
}

async function setDemo(on) {
  state.demo = on;
  state.simFomo = null;
  const url = new URL(location.href);
  if (on) url.searchParams.set('demo', '1'); else url.searchParams.delete('demo');
  history.replaceState(null, '', url);
  if (state.miner?.active) stopMining();
  state.miner = null;
  if (on) { applyDemo(); await refreshWallet(); }
  else {
    state.account = null; state.addressData = null;
    await loadCore(); await refreshWallet();
    await Promise.all([loadMarket(), loadAddress(), loadReserve()]);
  }
  renderAll();
}

async function boot() {
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  $('#langSelect').addEventListener('change', (e) => {
    if (!LANGS.includes(e.target.value)) return;
    lang = e.target.value;
    localStorage.setItem('qdecay-lang', lang);
    renderAll();
  });
  $('#fxToggle')?.addEventListener('click', () => {
    state.fxEnabled = !state.fxEnabled;
    localStorage.setItem('qdecay-fx', state.fxEnabled ? '1' : '0');
    renderBanner();
  });
  $('#connectBtn').addEventListener('click', connectWallet);
  $('#auditBtn').addEventListener('click', openAuditDrawer);
  $('#auditClose').addEventListener('click', closeAuditDrawer);
  $('#auditOverlay').addEventListener('click', closeAuditDrawer);
  $('#buyModalClose')?.addEventListener('click', () => closeBuyModal());
  $('#buyOverlay')?.addEventListener('click', () => closeBuyModal());
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeAuditDrawer(); closeBuyModal(); } });

  if (eth()?.on) {
    eth().on('accountsChanged', async () => { await refreshWallet(); await loadAddress(); renderAll(); });
    eth().on('chainChanged', async () => { await refreshWallet(); renderAll(); });
  }

  if (state.demo) { applyDemo(); await refreshWallet(); }
  else {
    await loadCore();
    await refreshWallet();
    await Promise.all([loadMarket(), loadAddress(), loadReserve()]);
  }
  renderAll();
  if (!optical.rafId) optical.rafId = requestAnimationFrame(renderWaferFrame);

  setInterval(() => { renderCountdownLock();
    renderCountdownLock();
    const cd = $('#decayCountdown');
    if (cd) cd.textContent = formatHourCountdown();
  }, 1000);

  setInterval(async () => {
    if (state.demo || document.hidden) return;
    await loadCore();
    if (state.tab === 'market') await loadMarket();
    if (state.tab === 'studio') { await loadAddress(); await loadReserve(); }
    const ae = document.activeElement;
    if (ae && ['INPUT', 'SELECT', 'TEXTAREA'].includes(ae.tagName)) { renderBanner(); }
    else renderAll();
  }, 20000);
}

boot().catch((e) => { console.error(e); toast(e.message || String(e), true); });
