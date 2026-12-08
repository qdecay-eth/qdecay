# QDECAY 上线清单（genesis 前）

状态（2026-12-08 核对）：wQDCY 包装合约已部署以太坊主网
`0xde667d41e83b395a29c305260abd28b7cd42db6d`；QDCY genesis 铭文未部署，
衰减时钟未开始；测试 90/90 通过；CUDA/WebGPU 矿工未在真实 GPU 上
编译运行，4070 约 30 秒/批是校准目标、不是实测值。

## genesis 前必须完成

1. **GPU 实测校准**：在一台 RTX 4070 级机器上编译 CUDA 矿工，
   先 `--selftest`，再 `--benchmark --evals 200000`（含 `--batch 128/512`
   对比）。实测 eval/s 若明显偏离约 150,000，先调难度再 genesis——
   genesis 参数一经部署不可改。
2. **服务器 + 域名**：索引器需要 24 小时运行的机器（2 核 4G、40G 起步）、
   以太坊主网 RPC（建议主备两个）、域名 + HTTPS、数据文件备份。
   前端与 API 同源部署最简单（索引器同时托管 `public/`），
   反向代理做 HTTPS，索引器本身绑 127.0.0.1。
3. **索引器预启动（顺序关键）**：主网模式拒绝 `QDECAY_START_BLOCK=0`，
   而 genesis 区块号要部署后才知道。正确做法是 genesis 之前就把索引器
   跑起来，`QDECAY_START_BLOCK` 填预启动时的当前区块高度（必须 ≤ genesis
   区块），`QDECAY_CONFIRMATIONS=12`，桥保持关闭（不设
   `QDECAY_BRIDGE_OPEN=1`）。genesis 铭文发出后索引器会自动扫到，
   等 12 个确认后前端显示已开始。不要等 genesis 后再装服务器——
   衰减从 genesis 起每小时烧 2,100 万额度，装机时间就是白烧的额度。
4. **公布 genesis 时间**，再由官方部署地址
   `0xdAc3322Ad33dc5C6573005644A938041aa557dc2` 发 genesis 铭文
   （参数与 genesis pinning 逐字段一致，CLI dry-run 先核对再 `--broadcast`）。
5. **小额冒烟**：genesis 后先自己挖 1 批、转账 1 笔，确认索引器记账、
   前端余额、拆分/合并都正常，再对外公布开始。

## 可以推迟、不挡 genesis 的事

- **桥多签 / attester 轮换**：包装与流动性按决定先不开，桥关闭期间
  不需要。开桥之前再把 attester 从部署地址轮换到多签。
- **市场托管地址**：市场在铸造全部完成后才自动开放，开放前设置
  `QDECAY_MARKET_CUSTODY_ADDRESS` 并重启索引器即可。
- **独立审计 / 第二索引器对账**：未做，是已知风险；genesis 前做不做
  由项目方决定，不在代码里假装已完成。

## 索引器环境变量（主网预启动）

```bash
QDECAY_CHAIN_ID=1
QDECAY_RPC_URL=<主网 RPC，可逗号分隔主备>
QDECAY_START_BLOCK=<预启动时当前区块高度>
QDECAY_CONFIRMATIONS=12
QDECAY_WRAPPER_ADDRESS=0xde667d41e83b395a29c305260abd28b7cd42db6d
QDECAY_BRIDGE_OPEN=0
QDECAY_HOST=127.0.0.1
QDECAY_PORT=8787
QDECAY_DATA_FILE=./data/indexer-state.json
# 前端若与 API 不同源，再设 QDECAY_CORS_ORIGINS=<前端 origin>
npm run indexer
```

私钥只放部署/挖矿的专用热钱包，不进服务器的索引器环境。
