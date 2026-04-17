// DS Token Linter v5 — code.js
// Requires manifest: "permissions": ["currentuser", "teamlibrary"]

figma.showUI(__html__, { width: 420, height: 640, themeColors: true });

// ─── Helpers ──────────────────────────────────────────────────────────────────

function toHex2(v) { var s = Math.round(v * 255).toString(16); return s.length === 1 ? '0' + s : s; }
function rgbToHex(r, g, b) { return ('#' + toHex2(r) + toHex2(g) + toHex2(b)).toUpperCase(); }

function paintLabel(paint) {
  if (paint.type === 'SOLID') {
    var hex = rgbToHex(paint.color.r, paint.color.g, paint.color.b);
    var a = (paint.opacity !== undefined) ? paint.opacity : 1;
    return (a < 1) ? hex + ' / ' + Math.round(a * 100) + '%' : hex;
  }
  return paint.type;
}

function hexToRgb(hex) {
  var n = parseInt(hex.replace('#', ''), 16);
  return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
}

function colorDist(a, b) {
  var dr = (a.r - b.r) * 255, dg = (a.g - b.g) * 255, db = (a.b - b.b) * 255;
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

function hasFillVar(node) {
  try {
    var bv = node.boundVariables;
    if (!bv || !bv.fills) return false;
    if (Array.isArray(bv.fills)) { for (var i = 0; i < bv.fills.length; i++) { if (bv.fills[i] && bv.fills[i].id) return true; } return false; }
    return !!bv.fills;
  } catch (e) { return false; }
}

function hasStrokeVar(node) {
  try {
    var bv = node.boundVariables;
    if (!bv || !bv.strokes) return false;
    if (Array.isArray(bv.strokes)) { for (var i = 0; i < bv.strokes.length; i++) { if (bv.strokes[i] && bv.strokes[i].id) return true; } return false; }
    return !!bv.strokes;
  } catch (e) { return false; }
}

function isBoundTo(node, field) {
  try { var bv = node.boundVariables; return !!(bv && bv[field]); } catch (e) { return false; }
}

var NO_SPACING = { VECTOR: 1, BOOLEAN_OPERATION: 1, STAR: 1, ELLIPSE: 1, POLYGON: 1, LINE: 1, CONNECTOR: 1 };

// ─── Token loading strategies ─────────────────────────────────────────────────
//
// Strategy A: figma.variables.getVariableCollectionsAsync()
//   Unlike getLocalVariableCollectionsAsync(), this returns ALL collections
//   visible to the file — including those from enabled library files.
//   This is the key API that was missing before.
//
// Strategy B: figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync()
//   Requires "teamlibrary" permission in manifest. Lists library collections
//   even if no variable from them has been used yet.
//
// Strategy C: Scrape boundVariables from existing nodes
//   Last resort — finds variables already applied somewhere in the doc.
//
// We try all three and deduplicate by variable ID.

async function loadAllVariables(sendProgress) {
  var colorVars = [], numberVars = [];
  var seen = {};
  var sources = [];

  function addVar(v) {
    if (!v || seen[v.id]) return;
    seen[v.id] = true;
    if (v.resolvedType === 'COLOR') colorVars.push(v);
    if (v.resolvedType === 'FLOAT') numberVars.push(v);
  }

  // ── Strategy A: getVariableCollectionsAsync (sees library vars!) ────────────
  if (sendProgress) sendProgress('Loading variable collections...');
  try {
    var allCols = await figma.variables.getVariableCollectionsAsync();
    for (var ci = 0; ci < allCols.length; ci++) {
      var col = allCols[ci];
      var isLibrary = col.remote === true;
      var sourceName = (isLibrary ? 'Library: ' : 'Local: ') + col.name;
      var loaded = 0;
      for (var vi = 0; vi < col.variableIds.length; vi++) {
        try {
          var v = await figma.variables.getVariableByIdAsync(col.variableIds[vi]);
          if (v) { addVar(v); loaded++; }
        } catch (e) {}
      }
      if (loaded > 0) sources.push({ name: sourceName, count: loaded, method: 'A' });
    }
  } catch (e) {
    console.warn('Strategy A failed:', e);
  }

  // ── Strategy B: teamLibrary API (needs "teamlibrary" permission) ────────────
  if (sendProgress) sendProgress('Checking team libraries...');
  try {
    var libCols = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
    for (var li = 0; li < libCols.length; li++) {
      var libCol = libCols[li];
      try {
        var libVars = await figma.teamLibrary.getVariablesInLibraryCollectionAsync(libCol.key);
        var libLoaded = 0;
        for (var lvi = 0; lvi < libVars.length; lvi++) {
          try {
            var imported = await figma.variables.importVariableByKeyAsync(libVars[lvi].key);
            if (imported) { addVar(imported); libLoaded++; }
          } catch (e) {}
        }
        if (libLoaded > 0) {
          sources.push({ name: (libCol.libraryName || libCol.name) + ' / ' + libCol.name, count: libLoaded, method: 'B' });
        }
      } catch (e) {}
    }
  } catch (e) {
    console.warn('Strategy B failed (may need teamlibrary permission):', e);
  }

  // ── Strategy C: scrape boundVariables from nodes ────────────────────────────
  if (sendProgress) sendProgress('Scanning for applied variables...');
  var scraped = 0;
  try {
    var stack = [];
    for (var p = 0; p < figma.root.children.length; p++) {
      var pg = figma.root.children[p];
      for (var c = 0; c < pg.children.length; c++) stack.push(pg.children[c]);
    }
    var checked = 0;
    while (stack.length > 0 && checked < 8000) {
      var node = stack.pop();
      checked++;
      try {
        var bv = node.boundVariables;
        if (bv) {
          var bvKeys = Object.keys(bv);
          for (var ki = 0; ki < bvKeys.length; ki++) {
            var ref = bv[bvKeys[ki]];
            var refs = [];
            if (ref && ref.id) refs.push(ref);
            else if (Array.isArray(ref)) { for (var ri = 0; ri < ref.length; ri++) { if (ref[ri] && ref[ri].id) refs.push(ref[ri]); } }
            for (var ai = 0; ai < refs.length; ai++) {
              if (!seen[refs[ai].id]) {
                try {
                  var sv = await figma.variables.getVariableByIdAsync(refs[ai].id);
                  if (sv) { addVar(sv); scraped++; }
                } catch (e) {}
              }
            }
          }
        }
      } catch (e) {}
      if (node.children) { for (var ni = node.children.length - 1; ni >= 0; ni--) stack.push(node.children[ni]); }
    }
    if (scraped > 0) sources.push({ name: 'Variables already applied in document', count: scraped, method: 'C' });
  } catch (e) {
    console.warn('Strategy C failed:', e);
  }

  return { colorVars: colorVars, numberVars: numberVars, sources: sources };
}

async function loadStyles() {
  var textStyles = [], paintStyles = [];
  try { var ts = await figma.getLocalTextStylesAsync(); for (var i = 0; i < ts.length; i++) textStyles.push(ts[i]); } catch (e) {}
  try { var ps = await figma.getLocalPaintStylesAsync(); for (var i = 0; i < ps.length; i++) paintStyles.push(ps[i]); } catch (e) {}
  return { textStyles: textStyles, paintStyles: paintStyles };
}

// ─── Discovery: build source list for picker ──────────────────────────────────

async function discoverSources() {
  var sources = [];

  // All variable collections (local + library)
  try {
    var allCols = await figma.variables.getVariableCollectionsAsync();
    for (var ci = 0; ci < allCols.length; ci++) {
      var col = allCols[ci];
      sources.push({
        id: 'col:' + col.id,
        label: col.name,
        sublabel: (col.remote ? 'Library collection' : 'Local collection') + ' — ' + col.variableIds.length + ' variables',
        type: col.remote ? 'library_col' : 'local_col',
        collectionId: col.id,
        variableIds: col.variableIds
      });
    }
  } catch (e) {}

  // Team library collections not yet imported
  try {
    var libCols = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
    for (var li = 0; li < libCols.length; li++) {
      var lc = libCols[li];
      var alreadyListed = false;
      for (var si = 0; si < sources.length; si++) {
        if (sources[si].label === lc.name) { alreadyListed = true; break; }
      }
      if (!alreadyListed) {
        sources.push({
          id: 'lib:' + lc.key,
          label: lc.name,
          sublabel: (lc.libraryName || 'Team library') + ' — not yet imported',
          type: 'team_lib',
          collectionKey: lc.key
        });
      }
    }
  } catch (e) {}

  // Styles
  var styles = await loadStyles();
  var styleCount = styles.textStyles.length + styles.paintStyles.length;
  if (styleCount > 0) {
    sources.push({
      id: 'styles',
      label: 'Local styles',
      sublabel: styleCount + ' paint + text styles',
      type: 'styles',
      _styles: styles
    });
  }

  return sources;
}

// ─── Build tokens from selected source IDs ────────────────────────────────────

async function buildTokensFromSelected(sources, selectedIds) {
  var colorVars = [], numberVars = [], textStyles = [], paintStyles = [];
  var seen = {};

  function addVar(v) {
    if (!v || seen[v.id]) return;
    seen[v.id] = true;
    if (v.resolvedType === 'COLOR') colorVars.push(v);
    if (v.resolvedType === 'FLOAT') numberVars.push(v);
  }

  for (var si = 0; si < sources.length; si++) {
    var src = sources[si];
    if (!selectedIds[src.id]) continue;

    if (src.type === 'local_col' || src.type === 'library_col') {
      for (var vi = 0; vi < src.variableIds.length; vi++) {
        try {
          var v = await figma.variables.getVariableByIdAsync(src.variableIds[vi]);
          if (v) addVar(v);
        } catch (e) {}
      }
    }

    if (src.type === 'team_lib') {
      try {
        var libVars = await figma.teamLibrary.getVariablesInLibraryCollectionAsync(src.collectionKey);
        for (var lvi = 0; lvi < libVars.length; lvi++) {
          try {
            var imported = await figma.variables.importVariableByKeyAsync(libVars[lvi].key);
            if (imported) addVar(imported);
          } catch (e) {}
        }
      } catch (e) {}
    }

    if (src.type === 'styles' && src._styles) {
      for (var tsi = 0; tsi < src._styles.textStyles.length; tsi++) textStyles.push(src._styles.textStyles[tsi]);
      for (var psi = 0; psi < src._styles.paintStyles.length; psi++) paintStyles.push(src._styles.paintStyles[psi]);
    }
  }

  // Always include styles
  if (!selectedIds['styles']) {
    var extraStyles = await loadStyles();
    for (var i = 0; i < extraStyles.textStyles.length; i++) textStyles.push(extraStyles.textStyles[i]);
    for (var j = 0; j < extraStyles.paintStyles.length; j++) paintStyles.push(extraStyles.paintStyles[j]);
  }

  return {
    colorVars: colorVars, numberVars: numberVars,
    textStyles: textStyles, paintStyles: paintStyles,
    totalTokens: colorVars.length + numberVars.length + textStyles.length + paintStyles.length
  };
}

// ─── Suggestions ──────────────────────────────────────────────────────────────

function suggestColors(hexValue, tokens) {
  var suggestions = [], target = hexToRgb(hexValue);
  for (var i = 0; i < tokens.colorVars.length; i++) {
    var v = tokens.colorVars[i];
    try {
      var val = Object.values(v.valuesByMode)[0];
      if (val && val.r !== undefined) {
        suggestions.push({ id: v.id, name: v.name, type: 'COLOR_VAR', hex: rgbToHex(val.r, val.g, val.b), distance: colorDist(target, val) });
      }
    } catch (e) {}
  }
  for (var j = 0; j < tokens.paintStyles.length; j++) {
    var ps = tokens.paintStyles[j];
    try {
      var paint = ps.paints[0];
      if (paint && paint.type === 'SOLID') {
        suggestions.push({ id: ps.id, name: ps.name, type: 'PAINT_STYLE', hex: rgbToHex(paint.color.r, paint.color.g, paint.color.b), distance: colorDist(target, paint.color) });
      }
    } catch (e) {}
  }
  suggestions.sort(function(a, b) { return a.distance - b.distance; });
  return suggestions.slice(0, 8);
}

function suggestNumbers(rawNum, tokens) {
  var suggestions = [];
  for (var i = 0; i < tokens.numberVars.length; i++) {
    var v = tokens.numberVars[i];
    try {
      var val = Object.values(v.valuesByMode)[0];
      if (typeof val === 'number') {
        suggestions.push({ id: v.id, name: v.name, type: 'NUMBER_VAR', value: val + 'px', distance: Math.abs(val - rawNum) });
      }
    } catch (e) {}
  }
  suggestions.sort(function(a, b) { return a.distance - b.distance; });
  return suggestions.slice(0, 8);
}

function suggestText(tokens) {
  var out = [];
  for (var i = 0; i < Math.min(tokens.textStyles.length, 8); i++) {
    var s = tokens.textStyles[i];
    out.push({ id: s.id, name: s.name, type: 'TEXT_STYLE', value: s.fontName.family + ' ' + s.fontName.style + ' / ' + s.fontSize + 'px', distance: 0 });
  }
  return out;
}

// ─── Node walker ──────────────────────────────────────────────────────────────

function collectNodes(scope) {
  var result = [], stack = [], roots;
  if (scope === 'page') {
    roots = figma.currentPage.children;
  } else {
    roots = [];
    for (var p = 0; p < figma.root.children.length; p++) {
      var pg = figma.root.children[p];
      for (var c = 0; c < pg.children.length; c++) roots.push(pg.children[c]);
    }
  }
  for (var r = 0; r < roots.length; r++) stack.push(roots[r]);
  while (stack.length > 0) {
    var node = stack.pop();
    if (node.visible === false) continue;
    result.push(node);
    if (node.children) { for (var i = node.children.length - 1; i >= 0; i--) stack.push(node.children[i]); }
  }
  return result;
}

// ─── Chunked scanner ──────────────────────────────────────────────────────────

var CHUNK = 200;

async function scanChunked(scope) {
  var nodes = collectNodes(scope);
  var total = nodes.length;
  var issues = [];
  var cC = 0, tC = 0, sC = 0;
  var CC = 500, TC = 300, SC = 500;
  var sf = ['itemSpacing', 'paddingTop', 'paddingBottom', 'paddingLeft', 'paddingRight'];

  for (var start = 0; start < total; start += CHUNK) {
    var end = Math.min(start + CHUNK, total);
    figma.ui.postMessage({ type: 'progress', done: start, total: total });
    for (var ni = start; ni < end; ni++) {
      var node = nodes[ni], nt = node.type;
      if (node.fills && Array.isArray(node.fills) && cC < CC) {
        if (!(node.fillStyleId && node.fillStyleId !== '') && !hasFillVar(node)) {
          for (var fi = 0; fi < node.fills.length; fi++) {
            var fill = node.fills[fi];
            if (fill.type === 'SOLID' && fill.visible !== false) {
              issues.push({ id: node.id, name: node.name, type: nt, category: 'color', subtype: 'fill', value: paintLabel(fill) });
              cC++; break;
            }
          }
        }
      }
      if (node.strokes && Array.isArray(node.strokes) && cC < CC) {
        if (!(node.strokeStyleId && node.strokeStyleId !== '') && !hasStrokeVar(node)) {
          for (var si2 = 0; si2 < node.strokes.length; si2++) {
            var stroke = node.strokes[si2];
            if (stroke.type === 'SOLID' && stroke.visible !== false) {
              issues.push({ id: node.id, name: node.name, type: nt, category: 'color', subtype: 'stroke', value: paintLabel(stroke) });
              cC++; break;
            }
          }
        }
      }
      if (nt === 'TEXT' && tC < TC && (!node.textStyleId || node.textStyleId === '')) {
        var fsize = (typeof node.fontSize === 'number') ? node.fontSize : 0;
        var ffam = (node.fontName && typeof node.fontName === 'object') ? node.fontName.family : '';
        var fstyle = (node.fontName && typeof node.fontName === 'object') ? node.fontName.style : '';
        issues.push({ id: node.id, name: node.name, type: nt, category: 'typography', subtype: 'text-style', value: ffam + ' ' + fstyle + ' / ' + fsize + 'px', fontSize: fsize, fontFamily: ffam });
        tC++;
      }
      if (!NO_SPACING[nt] && node.layoutMode && node.layoutMode !== 'NONE' && sC < SC) {
        for (var sfi = 0; sfi < sf.length; sfi++) {
          var val = node[sf[sfi]];
          if (typeof val === 'number' && val > 0 && !isBoundTo(node, sf[sfi])) {
            issues.push({ id: node.id, name: node.name, type: nt, category: 'spacing', subtype: sf[sfi], value: val + 'px', rawNumber: val });
            sC++;
          }
        }
      }
    }
    await new Promise(function(resolve) { setTimeout(resolve, 0); });
  }
  figma.ui.postMessage({ type: 'progress', done: total, total: total });
  return issues;
}

function enrichIssues(issues, tokens) {
  var hexCache = {}, numCache = {}, textSugs = null, out = [];
  for (var i = 0; i < issues.length; i++) {
    var iss = issues[i], sug = [];
    if (iss.category === 'color' && iss.value && iss.value.charAt(0) === '#') {
      var hk = iss.value.split(' ')[0];
      if (!hexCache[hk]) hexCache[hk] = suggestColors(hk, tokens);
      sug = hexCache[hk];
    } else if (iss.category === 'typography') {
      if (!textSugs) textSugs = suggestText(tokens);
      sug = textSugs;
    } else if (iss.category === 'spacing') {
      var nk = String(iss.rawNumber);
      if (!numCache[nk]) numCache[nk] = suggestNumbers(iss.rawNumber, tokens);
      sug = numCache[nk];
    }
    var o = { id: iss.id, name: iss.name, type: iss.type, category: iss.category, subtype: iss.subtype, value: iss.value, suggestions: sug };
    if (iss.rawNumber !== undefined) o.rawNumber = iss.rawNumber;
    if (iss.fontSize !== undefined) o.fontSize = iss.fontSize;
    if (iss.fontFamily !== undefined) o.fontFamily = iss.fontFamily;
    out.push(o);
  }
  return out;
}

// ─── Apply fix ────────────────────────────────────────────────────────────────

async function applyFix(nodeId, issue, suggestion) {
  var node = await figma.getNodeByIdAsync(nodeId);
  if (!node) return { ok: false, error: 'Node not found' };
  try {
    if (suggestion.type === 'COLOR_VAR') {
      var variable = await figma.variables.getVariableByIdAsync(suggestion.id);
      if (!variable) return { ok: false, error: 'Variable not found' };
      if (issue.subtype === 'fill' && node.fills) {
        var fills = []; for (var i = 0; i < node.fills.length; i++) fills.push(node.fills[i]);
        if (fills.length > 0 && fills[0].type === 'SOLID') node.fills = [figma.variables.setBoundVariableForPaint(fills[0], 'color', variable)];
      } else if (issue.subtype === 'stroke' && node.strokes) {
        var strokes = []; for (var j = 0; j < node.strokes.length; j++) strokes.push(node.strokes[j]);
        if (strokes.length > 0 && strokes[0].type === 'SOLID') node.strokes = [figma.variables.setBoundVariableForPaint(strokes[0], 'color', variable)];
      }
      return { ok: true };
    }
    if (suggestion.type === 'PAINT_STYLE') {
      if (issue.subtype === 'fill') node.fillStyleId = suggestion.id;
      else if (issue.subtype === 'stroke') node.strokeStyleId = suggestion.id;
      return { ok: true };
    }
    if (suggestion.type === 'TEXT_STYLE' && node.type === 'TEXT') { node.textStyleId = suggestion.id; return { ok: true }; }
    if (suggestion.type === 'NUMBER_VAR') {
      var numVar = await figma.variables.getVariableByIdAsync(suggestion.id);
      if (!numVar) return { ok: false, error: 'Variable not found' };
      node.setBoundVariable(issue.subtype, numVar);
      return { ok: true };
    }
    return { ok: false, error: 'No fix strategy matched' };
  } catch (e) { return { ok: false, error: String(e) }; }
}

async function bulkFix(fixes) {
  var applied = 0, failed = 0;
  for (var i = 0; i < fixes.length; i++) {
    var r = await applyFix(fixes[i].nodeId, fixes[i].issue, fixes[i].suggestion);
    if (r.ok) applied++; else failed++;
  }
  return { applied: applied, failed: failed };
}

// ─── State ────────────────────────────────────────────────────────────────────

var tokenCache = null;
var discoveredSources = [];
var selectedSourceIds = {};

// ─── Messages ─────────────────────────────────────────────────────────────────

figma.ui.onmessage = async function(msg) {

  if (msg.type === 'discover') {
    figma.ui.postMessage({ type: 'discovering' });
    discoveredSources = await discoverSources();
    // Auto-select all by default
    selectedSourceIds = {};
    for (var i = 0; i < discoveredSources.length; i++) {
      selectedSourceIds[discoveredSources[i].id] = true;
    }
    figma.ui.postMessage({ type: 'sources', sources: discoveredSources, selected: selectedSourceIds });
  }

  if (msg.type === 'set-sources') {
    selectedSourceIds = msg.selected || {};
    figma.ui.postMessage({ type: 'loading-tokens' });
    tokenCache = await buildTokensFromSelected(discoveredSources, selectedSourceIds);
    figma.ui.postMessage({ type: 'sources-confirmed', totalTokens: tokenCache.totalTokens });
  }

  if (msg.type === 'scan') {
    if (!tokenCache) {
      tokenCache = await buildTokensFromSelected(discoveredSources, selectedSourceIds);
    }
    var issues = await scanChunked(msg.scope);
    var enriched = enrichIssues(issues, tokenCache);
    figma.ui.postMessage({ type: 'results', issues: enriched, totalTokens: tokenCache.totalTokens });
  }

  if (msg.type === 'apply-fix') {
    var result = await applyFix(msg.nodeId, msg.issue, msg.suggestion);
    figma.ui.postMessage({ type: 'fix-result', nodeId: msg.nodeId, result: result, issueIndex: msg.issueIndex });
  }

  if (msg.type === 'bulk-fix') {
    var bulkResult = await bulkFix(msg.fixes);
    figma.ui.postMessage({ type: 'bulk-result', result: bulkResult });
    var newIssues = await scanChunked(msg.scope);
    figma.ui.postMessage({ type: 'results', issues: enrichIssues(newIssues, tokenCache), totalTokens: tokenCache.totalTokens });
  }

  if (msg.type === 'focus-node') {
    try {
      var node = await figma.getNodeByIdAsync(msg.nodeId);
      if (node && node.absoluteBoundingBox) {
        figma.currentPage.selection = [node];
        figma.viewport.scrollAndZoomIntoView([node]);
      }
    } catch (e) {}
  }
};