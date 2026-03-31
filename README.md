# Figma Selection Bridge

Bridge live Figma editor selection state to AI coding agents via WebSocket + MCP.

The official Figma MCP server runs headless and can't see what you've selected in the editor. This plugin + server combo solves that: a Figma plugin watches your selection and streams it over WebSocket to a local bridge server, which exposes it as MCP tools.

Works with **Claude Code**, **Codex**, and any MCP-compatible agent.

## Quick Start

### 1. Install

```bash
# Global install (recommended)
npm install -g figma-selection-bridge

# Or use npx (no install)
npx figma-selection-bridge
```

### 2. Add to your agent's MCP config

**Claude Code** — add to `.claude/settings.json` or project `.mcp.json`:

```json
{
  "mcpServers": {
    "figma-selection": {
      "command": "npx",
      "args": ["-y", "figma-selection-bridge"]
    }
  }
}
```

**Or if installed globally:**

```json
{
  "mcpServers": {
    "figma-selection": {
      "command": "figma-selection-bridge"
    }
  }
}
```

### 3. Install the Figma plugin

In Figma desktop app:

1. Menu > Plugins > Development > Import plugin from manifest...
2. Select `plugin/manifest.json` from this package

> After npm install, the plugin files are at `node_modules/figma-selection-bridge/plugin/manifest.json`

### 4. Use it

1. Open Figma and run the "Selection Bridge" plugin (Plugins > Development > Selection Bridge)
2. The bridge server starts automatically when your agent launches (via MCP config)
3. Select elements in Figma — the agent can now see what you've selected

## Tools

| Tool | Description |
|------|-------------|
| `get_selection` | Full selection data (geometry, fills, strokes, etc.) |
| `get_current_page` | Current page name and child count |
| `get_selection_hierarchy` | Parent chain, children, siblings |
| `get_selection_text` | Text content and typography properties |
| `get_selection_layout` | Auto layout mode, padding, spacing, sizing |
| `get_selection_component_context` | Component/instance/variant info |
| `get_selection_tokens` | Variable bindings, text/effect styles |
| `get_editor_context` | Zoom level, viewport center, selection count |

## Configuration

| Environment Variable | Default | Description |
|---------------------|---------|-------------|
| `FIGMA_BRIDGE_PORT` | `9800` | WebSocket port for plugin connection |

## Architecture

```
Figma Editor                    Your Agent
+-----------+   WebSocket    +--------------+   stdio    +---------+
|  Plugin   |--------------->| Bridge Server|<---------->|  Agent  |
| (code.js) |  port 9800    |  (server.ts) |    MCP     |         |
+-----------+                +--------------+            +---------+
```

The plugin runs inside Figma's sandbox and uses a hidden UI iframe to maintain the WebSocket connection (Figma plugins can't do raw network I/O from the main thread).

## Features

- **Port conflict recovery** — automatically kills stale server processes
- **Graceful shutdown** — clean SIGTERM/SIGINT/SIGHUP handling
- **Reconnect-friendly** — the Figma plugin auto-reconnects with exponential backoff
- **Configurable port** — set `FIGMA_BRIDGE_PORT` env var for custom port

## License

MIT
