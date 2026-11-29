# png-squeeze-01 entry v7

Lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`.

v7 changes over v6 (practice 748,470 -> 745,443, kit grade-local verified):
- `nice` back to 160 for all data (v5 params). v6's `nice` 258 on small
  filtered data timed out the official 60 s dev grading, so v6 scored 0.
  v5's nice-160 params passed that grading (745,443). Finishing inside the
  budget beats a faster-looking entry that scores 0. Candidates nice 224 /
  192 on small data only (+2,324 / +1,599 pts) were measured and dropped:
  only ~1.2 s / ~1.5 s faster than v6, still too close to the 60 s wall.

Pipeline (unchanged from v5): colour-type reduction (palette/grey/RGB/RGBA +
tRNS) + per-row filter screening (fixed filters, minsum, pairs, brute) ranked by
zlib level 6, then a hand-written DEFLATE (hash-chain LZ77, maxChain 1024,
multi-candidate optimal-parse DP with 4 Huffman-cost iterations, 256 KiB
blocks). Own implementation of the PNG codec; no kit code copied.

Verification (practice set, kit grade-local): 8/8 pixel-exact, passed,
score 745,443; wall ~50 s (budget 60 s).

Rejected in this round (measured, lab notes in `~/workspace/makefun/lab-v6/`):
- nice 258 on small images only (v6: +3,027 pts but timed out officially).
- nice 192 / 176 on all images (+2,320 / +1,502 pts but +5.0 s / +4.1 s CPU).
- chain 512 (-11,806 pts) and good-match chain cut at 32 (-12,764 pts):
  match quality is extremely chain-sensitive, both far too lossy.
- chain 1536 on small images only (+960 pts for ~+4 s CPU).
- dpIter 5 (+121 pts for +4.7 s), adaptive DP early-stop (-184 pts),
  near-candidate gate dc >= 14 (0 bytes, +2.3 s), block 128 KiB (-1,614 pts)
  and 512 KiB (-1,137 pts), screen at zlib level 4 (-10,388 pts: ranking
  mis-picks brute), brute filter context 128 KiB (no change), palette
  nearest-neighbour / RGB orders (no change), per-block DP refinement
  (oscillates, ~-58 B/image for ~+4 s/image-set, dropped).
