#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CODE_DIR="$ROOT_DIR/code-base"
FRONTEND_DIR="$CODE_DIR/frontend"
LOG_DIR="/tmp/notarial-crowdfunding-logs"

mkdir -p "$LOG_DIR"

HARDHAT_PID=""
IPFS_PID=""

cleanup() {
  echo ""
  echo "[stop] Shutting down background services..."
  if [ -n "$HARDHAT_PID" ] && kill -0 "$HARDHAT_PID" 2>/dev/null; then
    kill "$HARDHAT_PID" 2>/dev/null || true
    wait "$HARDHAT_PID" 2>/dev/null || true
  fi
  if [ -n "$IPFS_PID" ] && kill -0 "$IPFS_PID" 2>/dev/null; then
    kill "$IPFS_PID" 2>/dev/null || true
    wait "$IPFS_PID" 2>/dev/null || true
  fi
  echo "[stop] Done."
}

trap cleanup EXIT INT TERM

is_port_open() {
  local port="$1"
  node -e "
    const net = require('node:net');
    const socket = net.connect({ host: '127.0.0.1', port: ${port} });
    socket.on('connect', () => { socket.destroy(); process.exit(0); });
    socket.on('error', () => process.exit(1));
    setTimeout(() => { socket.destroy(); process.exit(1); }, 500);
  " 2>/dev/null
}

wait_for_rpc() {
  local retries=60
  local count=0
  while [ "$count" -lt "$retries" ]; do
    if ! kill -0 "$HARDHAT_PID" 2>/dev/null; then
      echo "[error] Hardhat node exited unexpectedly. Check $LOG_DIR/hardhat.log"
      exit 1
    fi
    if is_port_open 8545; then
      return 0
    fi
    sleep 0.5
    count=$((count + 1))
  done
  echo "[error] Timed out waiting for Hardhat RPC on 127.0.0.1:8545."
  exit 1
}

# 1. Verify prerequisites
for cmd in node npm; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "[error] Required command '$cmd' not found in PATH."
    exit 1
  fi
done

# 2. Guard against port conflicts
if is_port_open 8545; then
  echo "[error] Port 8545 is already in use. Stop the existing Ethereum node before running start.sh."
  exit 1
fi

if is_port_open 5173; then
  echo "[error] Port 5173 is already in use. Stop the existing Vite server before running start.sh."
  exit 1
fi

# 3. Install dependencies if missing
if [ ! -d "$CODE_DIR/node_modules" ]; then
  echo "[setup] Installing smart contract dependencies..."
  npm --prefix "$CODE_DIR" install
fi

if [ ! -d "$FRONTEND_DIR/node_modules" ]; then
  echo "[setup] Installing frontend dependencies..."
  npm --prefix "$FRONTEND_DIR" install
fi

# 4. Optional local IPFS Kubo daemon
if command -v ipfs >/dev/null 2>&1; then
  if is_port_open 5001; then
    echo "[ipfs] Kubo API already running on http://127.0.0.1:5001"
  else
    echo "[ipfs] Configuring CORS and starting local IPFS Kubo daemon..."
    bash "$CODE_DIR/scripts/setup-ipfs-cors.sh"
    ipfs daemon --offline >"$LOG_DIR/ipfs.log" 2>&1 &
    IPFS_PID=$!
  fi
else
  echo "[ipfs] 'ipfs' binary not found in PATH; skipping local IPFS Kubo daemon."
fi

# 5. Start local Hardhat node directly so HARDHAT_PID owns port 8545
echo "[hardhat] Starting local Hardhat node on http://127.0.0.1:8545 (chainId: 31337)..."
(
  cd "$CODE_DIR"
  exec ./node_modules/.bin/hardhat node
) >"$LOG_DIR/hardhat.log" 2>&1 &
HARDHAT_PID=$!
wait_for_rpc
echo "[hardhat] Node is ready. Test accounts are logged in $LOG_DIR/hardhat.log"

# 6. Deploy protocol contracts, sync deployments.local.json, and seed demo data
echo "[deploy] Deploying contracts to localhost..."
npm --prefix "$CODE_DIR" run deploy:local
echo "[seed] Seeding local KYC accounts, mock campaigns, dividends, and market listing..."
npm --prefix "$CODE_DIR" run seed:local

# 7. Print summary and start Vite frontend in foreground
echo ""
echo "============================================================"
echo " Notarial Crowdfunding - Local Test Stack"
echo "============================================================"
echo " Frontend   : http://localhost:5173"
echo " Hardhat RPC: http://127.0.0.1:8545 (chainId: 31337)"
if command -v ipfs >/dev/null 2>&1; then
  echo " IPFS API   : http://127.0.0.1:5001"
  echo " IPFS GW    : http://127.0.0.1:8080"
fi
echo " Logs       : $LOG_DIR"
echo " Press Ctrl+C to stop all services."
echo "============================================================"
echo ""

npm --prefix "$FRONTEND_DIR" run dev
