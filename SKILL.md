---
name: install
description: Install Cellophane (communication protection + iMessage) into a NanoClaw instance
allowed-tools: Bash, Read, Write, Edit, Glob
---

# Install Cellophane into NanoClaw

This skill installs two components into a NanoClaw instance:

1. **Cellophane container skill** — Four Horsemen toxicity analysis with graduated responses
2. **BlueBubbles channel** — iMessage/SMS via BlueBubbles server

## Installation Steps

Run the install script, pointing it at the nanoclaw repo:

```bash
bash /home/yhk/repositories/cellophane/install.sh /path/to/nanoclaw
```

If the current working directory IS the nanoclaw repo:

```bash
bash /home/yhk/repositories/cellophane/install.sh
```

## After Installation

1. Verify the skill exists: `ls container/skills/cellophane/SKILL.md`
2. Verify the channel exists: `ls src/channels/bluebubbles.ts`
3. Verify registration: `grep bluebubbles src/channels/index.ts`
4. Type-check: `npx tsc --noEmit`
5. Run tests: `npx vitest run src/channels/bluebubbles.test.ts`
6. Rebuild: `npm run build`

## BlueBubbles Setup

If the user wants iMessage support, guide them through:

1. Install BlueBubbles server on a Mac that has iMessage
2. Set up a tunnel (ngrok, Cloudflare Tunnel, or Dynamic DNS)
3. Add to nanoclaw's `.env`:
   ```
   BLUEBUBBLES_SERVER_URL=https://your-tunnel-url
   BLUEBUBBLES_PASSWORD=your-server-password
   BLUEBUBBLES_WEBHOOK_PORT=3200
   ```
4. Configure BlueBubbles webhook to point back at `http://nanoclaw-host:3200`
5. Restart nanoclaw
