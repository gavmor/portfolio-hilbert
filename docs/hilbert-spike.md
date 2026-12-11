# Spike: choosing the Hilbert-curve implementation

> **Historical — not shipping documentation.** This spike was written for the
> Hilbert-curve tiling that `lib/hilbert-layout.mjs` implemented at the time.
> That module, its `4^order` cell lattice, its empty tail and its drawn curve have
> all been removed: the page now ships a recency-weighted squarified treemap
> (`lib/treemap-layout.mjs`), and [`treemap-spike.md`](./treemap-spike.md) records
> why the curve was dropped. Nothing below describes current behaviour. It is kept
> because it documents the library comparison itself — a curve-shaped project
> would still have to make the `d3-hilbert` vs `hilbert-curve` choice.

Issue #1 says "do not hand-roll the geometry" and names two candidates:
`d3-hilbert` 1.5.0 and `hilbert-curve` 2.0.5. Both were installed and driven
over a full order-3 curve (64 cells) plus the order 0/1 edge cases.

## What was measured

| | `d3-hilbert` 1.5.0 | `hilbert-curve` 2.0.5 |
| --- | --- | --- |
| API | `hilbert().order(n).getXyAtVal(d)` / `.getValAtXY(x, y)` | `indexToPoint(d, order)` / `pointToIndex({x, y}, order)` |
| Coordinates agree with the other library | yes, 0 mismatches over 64 cells | yes |
| Round trip `d → xy → d` | 0/64 failures **only after** `canvasWidth(2^order)`; 63/64 failures with the default `canvasWidth` of 1 | 0/64 failures, no configuration |
| Dependencies | none | `@mhyfritz/bin-data` (inlined in the published dist) |
| Published size | 4.5 kB min (UMD), 9.8 kB ESM | 9.3 kB min (UMD), 21.6 kB ESM |
| Extra machinery | d3-style layout: `cellWidth`, `startCell`, `pathVertices`, `simplifyCurves`, BigInt distances past order 26 | index ↔ cell mapping only |
| Out-of-range index | returns `null` from `getXyAtVal` | silently returns `{x: 0, y: 0}` |
| Order 0 | single cell, works | single cell, works |

## Decision

**`hilbert-curve` 2.0.5**, wrapped by `lib/hilbert-layout.mjs`.

The deciding factor is the coordinate contract, not the byte count. `d3-hilbert`
interprets its arguments as *canvas* units scaled by `canvasWidth`, so asking it
for the cell of distance `d` gives wrong answers unless `canvasWidth` is kept
equal to `2^order` — the 63/64 round-trip failures above. That is a stateful
footgun for a build step that only needs index ↔ cell. `hilbert-curve` answers
the question directly and correctly with no state, and it is the library whose
cell-numbering the issue's own table shows.

`d3-hilbert` is 5 kB smaller and has zero dependencies, but its real advantage —
`pathVertices` for drawing the curve polyline with `simplifyCurves` — is not
needed here. The faint path through empty cells is the same polyline through the
centres of consecutive cells, which `curveCells(order)` already yields.

Both libraries return plausible-looking garbage for out-of-range input, so
`lib/hilbert-layout.mjs` validates distances, coordinates and orders itself
rather than passing bad numbers through.

## Follow-up found while integrating

`hilbert-curve` publishes two builds with different shapes. The CJS/UMD build
(`main`) puts the functions on `module.exports`, so `import hilbertCurve from
'hilbert-curve'` works in Node through CJS interop. The ES build (`module`, which
bundlers and browsers pick) exports `construct`, `indexToPoint` and `pointToIndex`
as **named exports only** — there is no default export, so that same import form
silently yields `undefined` in the browser. `lib/hilbert-layout.mjs` therefore
resolves the module by checking for `indexToPoint` on the namespace first, and
`test/hilbert-layout.test.mjs` asserts the ES build's export clause, so the
browser build cannot regress unnoticed. Node's own test run cannot catch this
class of bug on its own.

