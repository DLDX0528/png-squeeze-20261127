# png-squeeze-01 entry v4

A lossless PNG re-compressor for make.fun's `png-squeeze-01-run-20261127`:
1280x720 RGBA screenshots in, smallest possible pixel-exact PNG out.

## How it works

- **Forms**: palette (colour type 3, by count or by luminance) when the image
  has at most 256 colours; grey (0) / grey+alpha (4) when every pixel is grey;
  RGB (2) / RGBA (6) otherwise; a single fully-transparent value keys a tRNS
  chunk instead of an alpha channel when possible. Every form is screened by
  zlib level 6 size (including PLTE/tRNS chunk bytes); the smallest wins.
- **Filters**: per row, one fixed filter, or the row's own choice by minimum
  sum, fewest distinct byte pairs, or brute force (each of the five filters
  compressed by zlib after the 32 KiB written before it, smallest kept).
- **DEFLATE** (hand-written, no kit code): hash-chain LZ77. Each position
  records two candidates: the longest match and the best match within
  distance 4096; the optimal-parse DP (shortest path over length-code
  boundaries) tries the near candidate whenever the longest match's distance
  is expensive. Huffman costs are iterated 4 times and the best-scoring parse
  is kept (self-consistent body bits). Blocks are 256 KiB with dynamic,
  fixed, or stored encoding chosen per block, whichever is smallest.
- **v4 change vs v3**: longer hash chains (1024 vs 512) — deep chains find
  far better matches on repetitive screenshots (notably the alpha images);
  `nice` early-exit lowered to 128 to keep the longer chains affordable,
  Huffman iterations trimmed 6 -> 4 (converged by then on the practice set).

## Practice-set result (kit official scorer)

736,367 (v3) -> **742,919 / 1,000,000** on the 8-image practice set
(vs baseline fixed-paeth 420,399), all 8 pixel-exact, ~48 s for the set
(60 s budget), deterministic (two runs byte-identical).
