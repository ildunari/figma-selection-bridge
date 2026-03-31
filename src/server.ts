#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { WebSocketServer, WebSocket } from "ws";
import { createServer } from "net";

// --- Types ---

interface Paint {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: { r: number; g: number; b: number };
}

interface NodeData {
  id: string;
  name: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fills?: Paint[];
  strokes?: Paint[];
  cornerRadius?: number | number[];
  opacity: number;
  blendMode: string;
  rotation: number;
  characters?: string;
  fontName?: { family: string; style: string };
  fontSize?: number;
  lineHeight?: unknown;
  letterSpacing?: unknown;
  textCase?: string;
  layoutMode?: string;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  itemSpacing?: number;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  layoutSizingHorizontal?: string;
  layoutSizingVertical?: string;
  constraints?: unknown;
  componentType?: string;
  mainComponentId?: string;
  mainComponentName?: string;
  variantProperties?: Record<string, string>;
  parentId?: string;
  parentName?: string;
  childCount?: number;
  children?: { id: string; name: string; type: string }[];
  siblings?: { id: string; name: string; type: string }[];
  boundVariables?: Record<string, { id: string; name: string }>;
  textStyleId?: string;
  textStyleName?: string;
  effectStyleId?: string;
  effectStyleName?: string;
}

interface SelectionData {
  timestamp: number;
  page: { id: string; name: string; childCount: number };
  selection: NodeData[];
  editor?: { zoom: number; center: { x: number; y: number } };
}

// --- State ---

let latestData: SelectionData | null = null;
let pluginConnected = false;
let wss: WebSocketServer | null = null;

// --- Config ---

const DEFAULT_PORT = 9800;
const WS_PORT = parseInt(process.env.FIGMA_BRIDGE_PORT ?? String(DEFAULT_PORT), 10);

// --- Helpers ---

function log(msg: string) {
  process.stderr.write(`[figma-bridge] ${msg}\n`);
}

function notConnected() {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            connected: false,
            message:
              "Figma plugin not connected. Open Figma and run the Selection Bridge plugin.",
          },
          null,
          2
        ),
      },
    ],
  };
}

function result(data: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data, null, 2),
      },
    ],
  };
}

// --- Port availability check ---

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => {
      server.close(() => resolve(true));
    });
    server.listen(port);
  });
}

async function killProcessOnPort(port: number): Promise<boolean> {
  const { exec } = await import("child_process");
  return new Promise((resolve) => {
    exec(`lsof -ti:${port}`, (err, stdout) => {
      if (err || !stdout.trim()) {
        resolve(false);
        return;
      }
      const pids = stdout.trim().split("\n");
      for (const pid of pids) {
        // Don't kill ourselves
        if (parseInt(pid, 10) === process.pid) continue;
        try {
          process.kill(parseInt(pid, 10), "SIGTERM");
        } catch {
          // Process may have already exited
        }
      }
      // Give it a moment to die
      setTimeout(() => resolve(true), 500);
    });
  });
}

// --- WebSocket Server ---

async function startWebSocketServer(): Promise<WebSocketServer> {
  let available = await isPortAvailable(WS_PORT);

  if (!available) {
    log(`Port ${WS_PORT} in use — killing stale process...`);
    const killed = await killProcessOnPort(WS_PORT);
    if (killed) {
      available = await isPortAvailable(WS_PORT);
    }
    if (!available) {
      log(`Port ${WS_PORT} still in use after cleanup. Set FIGMA_BRIDGE_PORT to use a different port.`);
      process.exit(1);
    }
  }

  const server = new WebSocketServer({ port: WS_PORT });

  server.on("connection", (ws: WebSocket) => {
    pluginConnected = true;
    log("Plugin connected");

    ws.on("message", (raw: Buffer) => {
      try {
        latestData = JSON.parse(raw.toString()) as SelectionData;
      } catch (e) {
        log(`Bad message: ${e}`);
      }
    });

    ws.on("close", () => {
      // Only mark disconnected if no other clients remain
      const remaining = [...server.clients].filter(
        (c) => c !== ws && c.readyState === WebSocket.OPEN
      );
      if (remaining.length === 0) {
        pluginConnected = false;
        log("Plugin disconnected");
      }
    });
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    log(`WebSocket server error: ${err.message}`);
    if (err.code === "EADDRINUSE") {
      log("Port conflict — exiting. MCP host will restart the server.");
      process.exit(1);
    }
  });

  log(`WebSocket server listening on port ${WS_PORT}`);
  return server;
}

// --- MCP Server ---

const mcp = new McpServer({
  name: "figma-selection",
  version: "1.1.0",
});

// Tool: get_selection
mcp.tool("get_selection", "Get full selection data from Figma editor", {}, () => {
  if (!pluginConnected || !latestData) return notConnected();
  return result({
    connected: true,
    timestamp: latestData.timestamp,
    page: latestData.page,
    selected: latestData.selection,
  });
});

// Tool: get_current_page
mcp.tool("get_current_page", "Get current Figma page info", {}, () => {
  if (!pluginConnected || !latestData) return notConnected();
  return result({
    connected: true,
    page: latestData.page,
  });
});

// Tool: get_selection_hierarchy
mcp.tool(
  "get_selection_hierarchy",
  "Get parent chain, children, and siblings for selected nodes",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    if (latestData.selection.length === 0) {
      return result({ connected: true, selected: [] });
    }
    const hierarchy = latestData.selection.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
      parent: node.parentId
        ? { id: node.parentId, name: node.parentName }
        : null,
      childCount: node.childCount ?? 0,
      children: node.children ?? [],
      siblings: node.siblings ?? [],
    }));
    return result({ connected: true, hierarchy });
  }
);

// Tool: get_selection_text
mcp.tool(
  "get_selection_text",
  "Get text content and typography properties from selected text layers",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    const textNodes = latestData.selection.filter(
      (node) => node.type === "TEXT"
    );
    if (textNodes.length === 0) {
      return result({
        connected: true,
        textNodes: [],
        message: "No text layers in selection",
      });
    }
    const texts = textNodes.map((node) => ({
      id: node.id,
      name: node.name,
      characters: node.characters,
      fontName: node.fontName,
      fontSize: node.fontSize,
      lineHeight: node.lineHeight,
      letterSpacing: node.letterSpacing,
      textCase: node.textCase,
      textStyleId: node.textStyleId,
      textStyleName: node.textStyleName,
    }));
    return result({ connected: true, textNodes: texts });
  }
);

// Tool: get_selection_layout
mcp.tool(
  "get_selection_layout",
  "Get auto layout properties from selected frames",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    const frames = latestData.selection.filter(
      (node) => node.layoutMode !== undefined
    );
    if (frames.length === 0) {
      return result({
        connected: true,
        layouts: [],
        message: "No auto-layout frames in selection",
      });
    }
    const layouts = frames.map((node) => ({
      id: node.id,
      name: node.name,
      layoutMode: node.layoutMode,
      padding: {
        top: node.paddingTop,
        right: node.paddingRight,
        bottom: node.paddingBottom,
        left: node.paddingLeft,
      },
      itemSpacing: node.itemSpacing,
      primaryAxisAlignItems: node.primaryAxisAlignItems,
      counterAxisAlignItems: node.counterAxisAlignItems,
      layoutSizingHorizontal: node.layoutSizingHorizontal,
      layoutSizingVertical: node.layoutSizingVertical,
      constraints: node.constraints,
    }));
    return result({ connected: true, layouts });
  }
);

// Tool: get_selection_component_context
mcp.tool(
  "get_selection_component_context",
  "Get component, instance, and variant info for selected nodes",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    const components = latestData.selection.map((node) => ({
      id: node.id,
      name: node.name,
      componentType: node.componentType ?? null,
      mainComponentId: node.mainComponentId,
      mainComponentName: node.mainComponentName,
      variantProperties: node.variantProperties,
    }));
    return result({ connected: true, components });
  }
);

// Tool: get_selection_tokens
mcp.tool(
  "get_selection_tokens",
  "Get variable bindings, applied text styles, and effect styles for selected nodes",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    if (latestData.selection.length === 0) {
      return result({ connected: true, tokens: [] });
    }
    const tokens = latestData.selection.map((node) => ({
      id: node.id,
      name: node.name,
      boundVariables: node.boundVariables ?? {},
      textStyleId: node.textStyleId,
      textStyleName: node.textStyleName,
      effectStyleId: node.effectStyleId,
      effectStyleName: node.effectStyleName,
    }));
    return result({ connected: true, tokens });
  }
);

// Tool: get_editor_context
mcp.tool(
  "get_editor_context",
  "Get Figma editor viewport state (zoom, center)",
  {},
  () => {
    if (!pluginConnected || !latestData) return notConnected();
    return result({
      connected: true,
      editor: latestData.editor ?? { zoom: 1, center: { x: 0, y: 0 } },
      page: latestData.page,
      selectionCount: latestData.selection.length,
    });
  }
);

// --- Graceful Shutdown ---

function shutdown(signal: string) {
  log(`${signal} received — shutting down...`);
  if (wss) {
    for (const client of wss.clients) {
      client.close(1001, "Server shutting down");
    }
    wss.close();
  }
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGHUP", () => shutdown("SIGHUP"));

// --- Start ---

async function main() {
  wss = await startWebSocketServer();
  const transport = new StdioServerTransport();
  await mcp.connect(transport);
  log("MCP server running on stdio");
}

main().catch((err) => {
  log(`Fatal: ${err}`);
  process.exit(1);
});
