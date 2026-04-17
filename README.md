# DS Token Linter — Figma Plugin

A Figma plugin that scans your page or entire file for design values that aren't linked to variables or styles, then lets you walk through each issue and fix them one by one.

---

## What it detects

| Category | What's checked |
|---|---|
| 🎨 **Colors** | Fill colors and stroke colors not linked to a color variable or paint style |
| ✏️ **Typography** | Text nodes not linked to a text style |
| 📐 **Spacing** | Auto-layout gap and padding values not linked to a spacing variable |

---

## Installation (Local Plugin)

1. Open Figma desktop app
2. Go to **Plugins → Development → Import plugin from manifest…**
3. Select the `manifest.json` file from this folder
4. The plugin will appear under **Plugins → Development → DS Token Linter**

---

## How to use

1. **Choose scope** — scan just the current page, or the entire file
2. **Click Scan** — the plugin walks every node and checks for unlinked values
3. **Browse issues** — filter by Colors / Typography / Spacing using the chips
4. **Click any issue** — Figma selects and zooms to that node on the canvas
5. **Link the value** — use Figma's right panel to attach the correct variable or style
6. **Navigate** — use Prev / Next buttons to step through issues in sequence

---

## How linking works in Figma

After clicking an issue to select the node:

- **Fill / Stroke color** → In the right panel, click the swatch → click the grid icon (⊞) to browse and apply a color variable or paint style
- **Text style** → In the right panel, click the text style selector (top of the text section) → choose a style from your library
- **Spacing** → In the right panel, hover over any padding/gap value → a variable icon appears → click to bind a spacing variable

---

## Notes

- The plugin only flags **solid color fills/strokes** (not gradients or images — these can't be bound to color variables in the same way)
- Typography detection looks at the whole text node. Mixed-style nodes (with multiple styles applied) are also flagged
- Spacing only checks auto-layout frames (frames with `layoutMode` set to `HORIZONTAL` or `VERTICAL`)
- The plugin doesn't modify anything — it's read-only and guides you to fix things manually

---

## File structure

```
ds-linter-plugin/
├── manifest.json   — Plugin metadata (name, API version, entry points)
├── code.js         — Main plugin logic (runs in Figma sandbox)
└── ui.html         — Plugin UI (iframe)
```
