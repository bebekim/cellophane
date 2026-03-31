# Cellophane

Communication protection + iMessage channel for [NanoClaw](https://github.com/anthropics/nanoclaw).

Two components:

1. **Cellophane Skill** — Gottman's Four Horsemen toxicity analysis framework as a container skill. Graduated responses from relay-clean to block-entirely.
2. **BlueBubbles Channel** — iMessage/SMS channel via [BlueBubbles](https://bluebubbles.app/) server.

## Install

### Via Claude Code (recommended)

```
claude "/install" --from ~/repositories/cellophane
```

Or run the install skill from any Claude Code session pointed at your nanoclaw repo.

### Manual

```bash
cd /path/to/nanoclaw
./path/to/cellophane/install.sh
```

## Configuration

### Cellophane Skill

The skill auto-syncs to all groups. No configuration needed for manual mode (ask the agent to analyze messages).

For automatic protection on all inbound messages, add to a group's `CLAUDE.md`:

```
## Cellophane Protection
cellophane: auto
```

### BlueBubbles Channel

Add to nanoclaw's `.env`:

```
BLUEBUBBLES_SERVER_URL=https://your-mac.ngrok.io
BLUEBUBBLES_PASSWORD=your-server-password
BLUEBUBBLES_WEBHOOK_PORT=3200
```

Requires a BlueBubbles server running on a Mac with iMessage access.

## What It Does

### Four Horsemen Analysis

Based on Gottman's research on relationship deterioration:

| Horseman | Description | Weight |
|---|---|---|
| Criticism | Character attacks ("you always...") | Normal |
| Contempt | Mockery, superiority, disgust | **Highest** (escalates to HIGH alone) |
| Defensiveness | Blame-shifting, victim-playing | Normal |
| Stonewalling | Withdrawal, silent treatment | Normal |

### Graduated Response

| Threat Level | Action |
|---|---|
| SAFE | Relay clean |
| LOW | Add context note |
| MEDIUM | Flag harmful content |
| HIGH | Extract facts only |
| CRITICAL | Block and warn |

## License

MIT
