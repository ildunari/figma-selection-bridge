// Figma Selection Bridge — Plugin Code
// Runs inside Figma's plugin sandbox. Communicates with the bridge server
// via a hidden UI iframe that holds the WebSocket connection.

figma.showUI(__html__, { visible: false, width: 0, height: 0 });

// Track connection status
let wsConnected = false;

figma.ui.onmessage = (msg) => {
  if (msg.type === 'ws-status') {
    wsConnected = msg.connected;
    if (wsConnected) {
      // Send initial state on connect
      sendSelectionData();
    }
  }
};

// --- Serialization helpers ---

function serializePaint(paint) {
  const base = { type: paint.type, visible: paint.visible, opacity: paint.opacity };
  if (paint.type === 'SOLID') {
    base.color = { r: paint.color.r, g: paint.color.g, b: paint.color.b };
  }
  return base;
}

function serializeChildren(node) {
  if (!('children' in node)) return undefined;
  return node.children.slice(0, 50).map((c) => ({
    id: c.id,
    name: c.name,
    type: c.type,
  }));
}

function serializeSiblings(node) {
  const parent = node.parent;
  if (!parent || !('children' in parent)) return undefined;
  return parent.children
    .filter((c) => c.id !== node.id)
    .slice(0, 20)
    .map((c) => ({ id: c.id, name: c.name, type: c.type }));
}

function serializeNode(node) {
  const data = {
    id: node.id,
    name: node.name,
    type: node.type,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    opacity: 'opacity' in node ? node.opacity : 1,
    blendMode: 'blendMode' in node ? node.blendMode : 'NORMAL',
    rotation: 'rotation' in node ? node.rotation : 0,
  };

  // Fills and strokes
  if ('fills' in node && node.fills !== figma.mixed) {
    data.fills = node.fills.map(serializePaint);
  }
  if ('strokes' in node) {
    data.strokes = node.strokes.map(serializePaint);
  }

  // Corner radius
  if ('cornerRadius' in node) {
    if (node.cornerRadius !== figma.mixed) {
      data.cornerRadius = node.cornerRadius;
    } else if ('topLeftRadius' in node) {
      data.cornerRadius = [
        node.topLeftRadius,
        node.topRightRadius,
        node.bottomRightRadius,
        node.bottomLeftRadius,
      ];
    }
  }

  // Text-specific properties
  if (node.type === 'TEXT') {
    data.characters = node.characters;
    if (node.fontName !== figma.mixed) {
      data.fontName = node.fontName;
    }
    if (node.fontSize !== figma.mixed) {
      data.fontSize = node.fontSize;
    }
    if (node.lineHeight !== figma.mixed) {
      data.lineHeight = node.lineHeight;
    }
    if (node.letterSpacing !== figma.mixed) {
      data.letterSpacing = node.letterSpacing;
    }
    if (node.textCase !== figma.mixed) {
      data.textCase = node.textCase;
    }
    // Text style binding
    if (node.textStyleId && node.textStyleId !== figma.mixed) {
      data.textStyleId = node.textStyleId;
      try {
        const style = figma.getStyleById(node.textStyleId);
        if (style) data.textStyleName = style.name;
      } catch (_) {}
    }
  }

  // Layout-specific properties (frames)
  if ('layoutMode' in node) {
    data.layoutMode = node.layoutMode;
    if (node.layoutMode !== 'NONE') {
      data.paddingTop = node.paddingTop;
      data.paddingRight = node.paddingRight;
      data.paddingBottom = node.paddingBottom;
      data.paddingLeft = node.paddingLeft;
      data.itemSpacing = node.itemSpacing;
      data.primaryAxisAlignItems = node.primaryAxisAlignItems;
      data.counterAxisAlignItems = node.counterAxisAlignItems;
    }
    data.layoutSizingHorizontal = node.layoutSizingHorizontal;
    data.layoutSizingVertical = node.layoutSizingVertical;
  }

  // Constraints
  if ('constraints' in node) {
    data.constraints = node.constraints;
  }

  // Component-specific
  if (node.type === 'COMPONENT') {
    data.componentType = 'COMPONENT';
  } else if (node.type === 'COMPONENT_SET') {
    data.componentType = 'COMPONENT_SET';
  } else if (node.type === 'INSTANCE') {
    data.componentType = 'INSTANCE';
    try {
      const main = node.mainComponent;
      if (main) {
        data.mainComponentId = main.id;
        data.mainComponentName = main.name;
      }
    } catch (_) {}
    if (node.variantProperties) {
      data.variantProperties = node.variantProperties;
    }
  }

  // Hierarchy
  if (node.parent) {
    data.parentId = node.parent.id;
    data.parentName = node.parent.name;
  }
  if ('children' in node) {
    data.childCount = node.children.length;
    data.children = serializeChildren(node);
  }
  data.siblings = serializeSiblings(node);

  // Variable bindings (tokens)
  if ('boundVariables' in node) {
    const bound = node.boundVariables;
    if (bound && Object.keys(bound).length > 0) {
      data.boundVariables = {};
      for (const [prop, binding] of Object.entries(bound)) {
        if (binding && typeof binding === 'object' && 'id' in binding) {
          try {
            const variable = figma.variables.getVariableById(binding.id);
            data.boundVariables[prop] = {
              id: binding.id,
              name: variable ? variable.name : 'unknown',
            };
          } catch (_) {
            data.boundVariables[prop] = { id: binding.id, name: 'unknown' };
          }
        }
      }
    }
  }

  // Effect style
  if ('effectStyleId' in node && node.effectStyleId) {
    data.effectStyleId = node.effectStyleId;
    try {
      const style = figma.getStyleById(node.effectStyleId);
      if (style) data.effectStyleName = style.name;
    } catch (_) {}
  }

  return data;
}

function sendSelectionData() {
  if (!wsConnected) return;

  const page = figma.currentPage;
  const selection = figma.currentPage.selection;

  const payload = {
    timestamp: Date.now(),
    page: {
      id: page.id,
      name: page.name,
      childCount: page.children.length,
    },
    selection: selection.map(serializeNode),
    editor: {
      zoom: figma.viewport.zoom,
      center: figma.viewport.center,
    },
  };

  figma.ui.postMessage({ type: 'selection-data', payload });
}

// --- Event listeners ---

figma.on('selectionchange', () => {
  sendSelectionData();
});

figma.on('currentpagechange', () => {
  sendSelectionData();
});

// Send initial data
sendSelectionData();
