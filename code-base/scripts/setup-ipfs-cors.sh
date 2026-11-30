#!/usr/bin/env bash
set -euo pipefail

# Idempotent initialization of the local IPFS Kubo repository if not present
if [ ! -d "${IPFS_PATH:-$HOME/.ipfs}" ]; then
  ipfs init --profile=test
fi

# Strict CORS allowlist scoped to the local Vite development server
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Origin '["http://localhost:5173", "http://127.0.0.1:5173"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Methods '["PUT", "POST", "GET"]'
ipfs config --json API.HTTPHeaders.Access-Control-Allow-Headers '["Authorization", "Content-Type"]'

# Disable public DHT routing for deterministic offline local demonstrations
ipfs config Routing.Type none

echo "Local IPFS Kubo CORS and offline routing profile configured."
