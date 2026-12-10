# portfolio-hilbert

Every project as a tile on a Hilbert curve: order follows recency, colour follows
recency. Rendered from generated data, deployed to GitHub Pages.

Source of truth for the build: [issue #1](https://github.com/gavmor/portfolio-hilbert/issues/1).

## Layout engine (`lib/hilbert-layout.mjs`)

The pure geometry: no data fetching, no DOM, no rendering. Give it an ordered
list of items and it returns grid cells sitting on a Hilbert curve with the pixel
geometry needed to draw them.

```js
import { layoutItems, d2xy, xy2d, orderForCount, curveCells } from './lib/hilbert-layout.mjs';

// `repos` is already sorted newest-push-first; position in the list is curve order.
const layout = layoutItems(repos, { width: 900, gap: 4 });

layout.order;      // 2 — smallest order whose 4^n cells hold the items
layout.side;       // 4 — cells per side
layout.cellCount;  // 16 — cells on the curve; trailing ones stay empty
layout.size;       // cell side in px

for (const cell of layout.cells) {
  cell.item;     // the repo you passed in, untouched
  cell.index;    // 0-based position in the input list
  cell.distance; // distance along the curve (same as index)
  cell.col;      // grid column, 0 .. side-1
  cell.row;      // grid row, 0 .. side-1
  cell.x;        // top-left pixel corner
  cell.y;
  cell.size;     // cell side in px
}
```

Exports:

| Function | Purpose |
| --- | --- |
| `layoutItems(items, { width = 1000, gap = 0 })` | Items → cells with pixel geometry (`x`, `y`, `size`) plus curve metadata |
| `orderForCount(count)` | Smallest curve order `n` such that `4^n >= count` |
| `d2xy(distance, order)` | Distance along the curve → `{ x, y }` grid cell |
| `xy2d({ x, y }, order)` | Grid cell → distance along the curve |
| `curveCells(order)` | All `4^order` cells in curve order, for drawing the faint path through empty cells |
| `cellCount(order)` / `sideLength(order)` | `4^order` / `2^order` |
| `MAX_ORDER` / `DEFAULT_WIDTH` | `26` (largest exactly representable cell count) / `1000` |

Notes:

- `orderForCount(0)` and `orderForCount(1)` are both `0` — a single cell. Exact
  powers of four fit tightly (`orderForCount(4) === 1`), one item past bumps the
  order (`orderForCount(5) === 2`).
- Items are placed at curve distances `0 .. items.length - 1`, so the first item
  sits at the start of the curve and trailing cells are left deliberately empty
  rather than squeezed. Drawing the curve faintly through them is a design
  decision to make visible, not hide.
- Out-of-range distances, coordinates and orders throw `RangeError` instead of
  returning plausible garbage; `layoutItems` throws `RangeError` when the gap
  leaves no room for cells.
- Geometry is delegated to [`hilbert-curve`](https://www.npmjs.com/package/hilbert-curve)
  2.0.5, not hand-rolled (issue #1). The comparison against `d3-hilbert` that led
  to that choice is in [docs/hilbert-spike.md](docs/hilbert-spike.md).
- The dependency ships a CJS/UMD build (functions on `module.exports`) and an ES
  build (named exports only, no default). `lib/hilbert-layout.mjs` resolves
  whichever one it is handed, so the module works under Node, a bundler, and a
  plain browser with no build step:

  ```html
  <script type="importmap">
    { "imports": { "hilbert-curve": "./node_modules/hilbert-curve/dist/hilbert-curve.esm.js" } }
  </script>
  <script type="module">
    import { layoutItems } from './lib/hilbert-layout.mjs';
  </script>
  ```

  That import-map setup was verified in a real browser: 20 items laid out on an
  order-3 curve, 20 rects rendered, curve path drawn through all 64 cells.

## Tests

```bash
pnpm install
pnpm test      # node --test test/
```

Covers round-trip `d2xy`/`xy2d` over every cell of orders 0–5, adjacency of
consecutive distances, full coverage without revisits, known small-order tables,
integer input validation, the order-selection edge cases (0, 1, exact and
non-exact powers of four), and the cell geometry (flush edges, gaps, empty and
single-item layouts).

## Design

- [docs/design.md](docs/design.md) — the visual and interaction spec: colour bands, typography,
  tile states, tooltip, panel, keyboard model, responsive rules, empty/loading states, assumptions.
- [docs/design-tokens.css](docs/design-tokens.css) — the CSS variables to drop in (light + dark).
- [docs/design-mock.html](docs/design-mock.html) — static, self-contained mock of the grid, tooltip,
  drawer and mobile sheet (open it in a browser; add `?hover=1` to force the tooltip).

