# png-squeeze-01 entry v2

A lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`:
screenshots (1280x720 RGBA) squeezed into the smallest PNG.

v2 builds on v1 (same PNG codec, colour-type reduction and per-row filter
screening) and replaces the final zlib level-9 pass with a hand-written
DEFLATE encoder, then keeps whichever of two parses is smaller per image.

Approach (all original code, Node built-ins only):

- Decode the stored RGBA input PNG.
- Colour-type reduction: palette (<=256 colours, by count / by luminance),
  grey / grey+alpha, RGB / RGBA, and a tRNS key when a single transparent
  value is used.
- Per-row filter choice: fixed filters, minimum-sum and fewest-pairs
  heuristics, plus brute force (each filter tried per row, weighed by a
  zlib trial over the preceding 32 KiB). Candidates are ranked with zlib
  level 6, which picks the same winner as level 9 on the practice set at
  roughly half the time; the final bytes come from the encoder below.
- Custom DEFLATE (own implementation, no kit code): hash-chain LZ77
  matching, optimal (length-limited) Huffman codes, dynamic/fixed/stored
  block selection with exact bit-cost accounting, and block splitting.
- Two parses per image, keep the smaller:
  - lazy matching (longest match, 1-step lookahead), maxChain 4096;
  - optimal parsing (shortest-path DP over match lengths, two Huffman-cost
    iterations), maxChain 512. The DP tries, at each position, the longest
    length in every DEFLATE length-code range, so it finds the globally
    cheapest alignment instead of the locally longest match.
- Deterministic: no clock, no randomness, no environment input; two runs
  write byte-identical outputs.

Practice set (kit, official scorer): **726,612 / 1,000,000**
(v1: 701,039; house baseline fixed-paeth 1.0.0: 420,399).
Per instance: i001 722, i002 736, i003 710, i004 728, i005 764, i006 712,
i007 703, i008 736. All 8 answered, pixel-exact.
Single-core runtime for a set of 8 is about 50 s (wall budget 60 s).
