#!/usr/bin/env bash
set -euo pipefail

# Cellophane installer for NanoClaw
# Usage: cd /path/to/nanoclaw && /path/to/cellophane/install.sh

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NANOCLAW_DIR="${1:-$(pwd)}"

# Validate target is a nanoclaw repo
if [[ ! -f "$NANOCLAW_DIR/src/channels/registry.ts" ]]; then
  echo "Error: $NANOCLAW_DIR does not look like a nanoclaw repo"
  echo "Usage: cd /path/to/nanoclaw && $0"
  echo "   or: $0 /path/to/nanoclaw"
  exit 1
fi

echo "Installing Cellophane into $NANOCLAW_DIR..."

# 1. Copy cellophane container skill
echo "  [1/4] Installing cellophane skill..."
mkdir -p "$NANOCLAW_DIR/container/skills/cellophane"
cp "$SCRIPT_DIR/nanoclaw/container/skills/cellophane/SKILL.md" \
   "$NANOCLAW_DIR/container/skills/cellophane/SKILL.md"

# 2. Copy BlueBubbles channel
echo "  [2/4] Installing BlueBubbles channel..."
cp "$SCRIPT_DIR/nanoclaw/src/channels/bluebubbles.ts" \
   "$NANOCLAW_DIR/src/channels/bluebubbles.ts"

# 3. Copy test file
echo "  [3/4] Installing BlueBubbles tests..."
cp "$SCRIPT_DIR/nanoclaw/src/channels/bluebubbles.test.ts" \
   "$NANOCLAW_DIR/src/channels/bluebubbles.test.ts"

# 4. Register channel in barrel file (idempotent)
echo "  [4/4] Registering BlueBubbles channel..."
BARREL="$NANOCLAW_DIR/src/channels/index.ts"
if ! grep -q 'bluebubbles' "$BARREL" 2>/dev/null; then
  echo "" >> "$BARREL"
  echo "// bluebubbles (iMessage via BlueBubbles server)" >> "$BARREL"
  echo "import './bluebubbles.js';" >> "$BARREL"
  echo "  Added import to $BARREL"
else
  echo "  Already registered in $BARREL"
fi

echo ""
echo "Cellophane installed successfully!"
echo ""
echo "Next steps:"
echo "  1. Cellophane skill is ready — ask your agent to 'analyze this message'"
echo "  2. For BlueBubbles (iMessage), add to .env:"
echo "     BLUEBUBBLES_SERVER_URL=https://your-mac.ngrok.io"
echo "     BLUEBUBBLES_PASSWORD=your-server-password"
echo "     BLUEBUBBLES_WEBHOOK_PORT=3200"
echo "  3. Rebuild: npm run build"
echo "  4. Restart nanoclaw"
