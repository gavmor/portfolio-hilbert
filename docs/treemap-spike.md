# Spike: Hilbert curve vs squarified treemap (2026-12-10)

Gavin's decision: **replace the Hilbert-curve tiling with a squarified treemap.** Prototypes: `docs/prototypes/mosaic-preview.html` and `docs/prototypes/treemap-preview.html` (open through a static server from the repo root; both read `data/repos.json` and the treemap one imports `node_modules/d3-hierarchy`).

> **Historical.** This records the decision and the numbers at the time, when the treemap was weighted by push recency. The shipped page now sizes tiles by commit-count band and colours them by primary language (see [`design.md`](./design.md) §18); the "weighted by recency" lines below describe the prototype, not current behaviour.

## Why the curve was wrong

A Hilbert curve only tiles squares of `2^k × 2^k`, so 126 projects need `4^4 = 256` cells: 49% of the canvas was empty, in one contiguous dead region at the end of the curve.

## What was tried

1. **Literal quaternary mosaic** (each quadrant takes a share of the sequence and recurses). Built and measured over the 126 real repos:
   - Balanced splits bottom out at a uniform depth, so the result is a regular grid, not a mosaic: 2 distinct tile sizes, largest 142px and smallest 100px on a 1132px canvas.
   - The version that fills 100% needs capacity split like `126 = 64+32+16+8+4+2`, so neighbouring tiles differ up to 4×. That stops reading as a grid at all.
   - Verdict: rejected. It keeps the curve's ordering but either wastes the space or abandons the grid.

2. **Squarified treemap** (`d3-hierarchy`'s `treemapSquarify`). Area weighted by recency, order preserved as a serpentine:
   - Fill 100%, largest side 109px, smallest 38px on a 1132px canvas.
   - Aspect ratios stay near square by construction.
   - On phone width (390px) the smallest tile is still 38px, and there is no horizontal overflow.
   - Verdict: chosen. It keeps the ordering idea, fills the canvas, and gives recent work visibly more room.

## Numbers (126 repos, 1132px canvas)

| layout | fill | distinct sizes | largest | smallest |
| --- | --- | --- | --- | --- |
| Hilbert order 4 | 49% | 1 | 75px | 75px |
| quaternary mosaic | 100% | 2 | 142px | 100px |
| squarified treemap | 100% | many | 109px | 38px |

## Weight

`weight = 1 + 5 · exp(-ageDays / 300)`: the newest project is about 6× the area of the oldest. This is the one tunable, and it should stay in one named constant.

## What must survive the swap

Tile DOM and interaction model (button per project, roving tabindex, arrow navigation, hover tooltip, click/Esc drawer, Prev/Next, phone bottom sheet), the list view, the legend, the data gate in `scripts/build.mjs`, and the private/fork exclusions. Only the geometry module and the curve-specific e2e assertions should change.
