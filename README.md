# png-squeeze-01 entry

A lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`:
screenshots (1280x720 RGBA) squeezed into the smallest PNG.

Approach (all original code, Node built-ins only):

- Decode the stored RGBA input PNG.
- Colour-type reduction: palette (<=256 colours, by count / by luminance),
  grey / grey+alpha, RGB / RGBA, and a tRNS key when a single transparent
  value is used.
- Per-row filter choice: fixed filters, minimum-sum and fewest-pairs
  heuristics, plus brute force (each filter tried per row, weighed by a
  zlib trial over the preceding 32 KiB).
- The best form/filter combination is written with zlib level 9.

Practice set (kit): **701,039 / 1,000,000** (house baseline fixed-paeth 1.0.0:
420,399). Deterministic: two runs write byte-identical outputs. Single-core
runtime for a set of 8 is about 18 s (wall budget 60 s).

Run: `node main.ts` (reads `/input/<id>/image.png`, writes
`/output/<id>/image.png`; `MAKEFUN_INPUT_DIR` / `MAKEFUN_OUTPUT_DIR`
override the paths).

License: MIT.
