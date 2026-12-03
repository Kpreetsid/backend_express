#!/bin/bash
set -euo pipefail

echo "Installing system dependencies..."

# Update package list
apt-get update -y

# Install the same Node major used by CI when the host does not already use it.
if ! command -v node > /dev/null 2>&1 || [[ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]]; then
    echo "Installing Node.js 24..."
    curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
    apt-get install -y nodejs
fi
if [[ "$(node -p 'process.versions.node.split(".")[0]')" != 24 ]]; then
    echo "Deployment requires Node.js 24 on PATH" >&2
    exit 1
fi
node --version
npm --version

# Install PM2 globally if not installed
if ! command -v pm2 &> /dev/null; then
    echo "Installing PM2 globally..."
    npm install -g pm2
    
    # Setup PM2 to start on boot
    pm2 startup systemd -u ubuntu --hp /home/ubuntu
    
    echo "PM2 installed successfully"
else
    echo "PM2 is already installed"
fi

pm2 -v

echo "Dependencies installation completed"
