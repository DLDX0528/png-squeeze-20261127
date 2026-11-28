# png-squeeze-01 entry v6

Lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`.

v6 changes over v5 (practice 745,443 -> 748,470, kit grade-local verified):
- `nice` 160 -> 258 for small filtered data only (single byte per pixel:
  palette / grey, 922,320 bytes). Those images' matchers are cheap and longer
  matches pay off most there: i005 -406 B, i008 -232 B, i001 -81 B, i004
  ~unchanged. Larger data (RGB/RGBA) keeps nice 160: nice 192 there gains only
  ~+700 pts for ~+3 s and is content-dependent, not worth the wall budget.

Pipeline (unchanged from v5): colour-type reduction (palette/grey/RGB/RGBA +
tRNS) + per-row filter screening (fixed filters, minsum, pairs, brute) ranked by
zlib level 6, then a hand-written DEFLATE (hash-chain LZ77, maxChain 1024,
multi-candidate optimal-parse DP with 4 Huffman-cost iterations, 256 KiB
blocks). Own implementation of the PNG codec; no kit code copied.

Verification (practice set, kit grade-local): 8/8 pixel-exact, passed,
score 748,470; two direct runs byte-identical; wall ~55 s (budget 60 s).

Rejected in this round (measured, lab notes in `~/workspace/makefun/lab-v6/`):
- nice 192 / 176 on all images (+2,320 / +1,502 pts but +5.0 s / +4.1 s CPU);
  nice 192 on small images only (+1,599) is dominated by nice 258 (+3,027).
- chain 512 (-11,806 pts) and good-match chain cut at 32 (-12,764 pts):
  match quality is extremely chain-sensitive, both far too lossy.
- chain 1536 on small images only (+960 pts for ~+4 s CPU).
- dpIter 5 (+121 pts for +4.7 s), adaptive DP early-stop (-184 pts),
  near-candidate gate dc >= 14 (0 bytes, +2.3 s), block 128 KiB (-1,614 pts)
  and 512 KiB (-1,137 pts), screen at zlib level 4 (-10,388 pts: ranking
  mis-picks brute), brute filter context 128 KiB (no change), palette
  nearest-neighbour / RGB orders (no change), per-block DP refinement
  (oscillates, ~-58 B/image for ~+4 s/image-set, dropped).
