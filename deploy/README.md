# QDECAY server deployment

Target: Ubuntu 24.04, 2 vCPU / 4 GB RAM / 40 GB disk or better.

1. Install Node.js 24 and Caddy.
2. Create system user `qdecay`; unpack this project to `/opt/qdecay`.
3. Copy `deploy/indexer.env.example` to `/etc/qdecay/indexer.env` (mode 600).
   Replace RPC URL and set `QDECAY_START_BLOCK` to the current Ethereum
   block height before genesis. Keep `QDECAY_BRIDGE_OPEN=0`.
4. Copy `deploy/qdecay-indexer.service` to `/etc/systemd/system/`.
5. Point the domain A/AAAA records to the server, adapt
   `deploy/Caddyfile.example`, and reload Caddy for automatic HTTPS.
6. Start and verify:

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now qdecay-indexer
curl -fsS http://127.0.0.1:8787/api/config
curl -fsS https://YOUR_DOMAIN/api/config
```

Do not put deployer or mining private keys in the indexer environment.
Back up `/opt/qdecay/data/indexer-state.json` regularly.
