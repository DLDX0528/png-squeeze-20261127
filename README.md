# png-squeeze-01 entry v5

Lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`.

v5 changes over v4 (practice 742,919 -> 745,443, kit grade-local verified):
- `nice` 128 -> 160 in the hash-chain matcher: waiting for a longer match
  finds longer matches more often. 192 was measured (+2,400 pts over 160)
  but costs ~2.6s more and leaves too little margin under the 60s wall on a
  1-CPU grader, so 160.
- Exact far-candidate reject in the matcher: a far candidate (dist > 4096)
  that cannot beat `bestLen` is useless for both trackers, so its `matchLen`
  call is skipped; the nice-break check still runs exactly as before, so the
  walk breaks at the same point and the match arrays are bit-identical
  (verified by full checksum). Saves ~2s.
- No close-candidate DP re-rank (v4/v5-draft had one): it costs ~6s per
  challenger instance with unbounded variance across sets, for ~460 pts
  on practice. Dropped for time safety.

Pipeline (unchanged from v4): colour-type reduction (palette/grey/RGB/RGBA +
tRNS) + per-row filter screening (fixed filters, minsum, pairs, brute) ranked by
zlib level 6, then a hand-written DEFLATE (hash-chain LZ77, maxChain 1024,
nice 160, multi-candidate optimal-parse DP with 4 Huffman-cost iterations,
256 KiB blocks). Own implementation of the PNG codec; no kit code copied.

Verification (practice set, kit grade-local): 8/8 pixel-exact, passed,
score 745,443; two direct runs byte-identical; wall ~50.9s (budget 60s).
