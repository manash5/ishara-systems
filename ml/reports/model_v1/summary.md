# Fingerspelling model v1 — results

Test signers **S3, S11** were never used for training, validation or any choice (model, epochs, threshold). Training pool: S1, S2, S7, S8, S10, S12.

## H1 (≥ 85 % signer-independent accuracy)

**Not met.** Chosen model (MLP, picked on validation): per-clip accuracy **74.1 %** on 85 test clips (baseline RandomForest: 49.4 %).

| | MLP | RandomForest |
|---|---|---|
| Per-clip accuracy (headline) | 74.1 % | 49.4 % |
| Per-frame accuracy (incl. `_other`) | 84.4 % | 50.0 % |
| Macro-F1 (per frame) | 0.774 | 0.441 |
| Letters only, `_other` excluded from the choice | 89.6 % | 61.5 % |
| Consonants, per clip | 76.4 % (72 clips) | 47.2 % |
| Vowels, per clip | 61.5 % (13 clips) | 61.5 % |
| Letters with movement, per clip | 44.4 % (9 clips) | 44.4 % |
| Signer S3, per clip | 61.2 % | 49.0 % |
| Signer S11, per clip | 91.7 % | 50.0 % |

Validation (out-of-fold, signer folds) for comparison: MLP per-clip 75.7 %, RandomForest 53.6 %.

## Best and worst letters (test, per-frame F1)

Best: घ `gha` 1.00, उ `u` 1.00, ई `ii` 1.00, अ `a` 1.00, त `ta` 0.99, ज्ञ `gya` 0.99, श `sha` 0.99, च `cha` 0.98

Worst: ए `e` 0.00, औ `au` 0.00, अं `am` 0.00, अः `ah` 0.00, भ `bha` 0.00, आ `aa` 0.38, थ `tha` 0.41, स `sa` 0.41

## Most-confused pairs (test, share of the true letter's frames)

- भ `bha` → र `ra`: 66 frames (100 %) — similar finger configuration in a single frame (likely differs in thumb/finger detail or orientation)
- स `sa` → _other `_other`: 48 frames (63 %) — transition frames near the hold look like the letter
- थ `tha` → ठ `ttha`: 36 frames (61 %) — retroflex/dental pair: closely related hand shapes
- अः `ah` → भ `bha`: 12 frames (100 %) — a letter with movement: one frame cannot show the movement that tells them apart
- र `ra` → ठ `ttha`: 12 frames (14 %) — similar finger configuration in a single frame (likely differs in thumb/finger detail or orientation)
- आ `aa` → अं `am`: 10 frames (56 %) — a letter with movement: one frame cannot show the movement that tells them apart
- औ `au` → आ `aa`: 8 frames (100 %) — a letter with movement: one frame cannot show the movement that tells them apart
- स `sa` → व `va`: 8 frames (10 %) — similar finger configuration in a single frame (likely differs in thumb/finger detail or orientation)

## Threshold (chosen on validation)

Probabilities are smoothed over the last 8 frames of a clip, as in the app. The lowest threshold with < 5 % wrong-letter accepts on validation is **0.85**: validation true accepts 42.2 %, wrong accepts 4.5 %, letter frames not accepted 54.7 %. On the test signers at the same threshold: true accepts 61.0 %, wrong accepts 1.5 %, not accepted 38.8 %. Full table in `metrics.json` → `threshold`.

## Limitations

- Vowels: only two training signers (S1, S2) and one test clip per vowel (S3's camera video), so the vowel number rests on 13 clips.
- A single-frame classifier cannot see movement: for आ उ ऊ ए ऐ ओ औ अं अः it classifies the held/stillest pose only.
- S1/S2 contribute four versions (bright/dark, original/cropped) of their takes; they add lighting and resolution variety, not new signers.
- `_other` is built from transition frames of the per-letter clips; real learners' random hand shapes may differ.
- Four NSL23 signers (S4, S5, S13, S14) and two segmented videos (S6, S9) contribute nothing because their long videos could not be split reliably.
- Test S3 per-letter consonant clips are short (4–17 hold frames each).

## Analysis notes (diagnosis only — nothing was retrained or tuned on these)

- **`_other` is almost never predicted** (test recall 1 %). Transition frames of per-letter clips are too close to
  the letters to be learned as a separate class; in the app the threshold (not `_other`) is what rejects.
- **Label consistency check:** each training signer's median pose per letter was compared with the other training
  signers'. For S1, S2 and S7 the pose labelled र `ra` is closest to the *other* signers' भ `bha`, and no training
  signer's थ `tha` is closest to the other signers' `tha` (S1/S2 call it `THAA`, S7–S12 `THH`; ठ `ttha` is
  inconsistent too). So bha→ra (100 % on both test signers) and tha→ttha are more likely **label/mapping
  inconsistencies between signers** (the ML1 name mapping for `THH`/`THA`/`SA` was never visually confirmed) than
  model errors. These need a human check of the clips before retraining.
- **S3 vs S11:** S11 reaches 91.7 % per clip; S3 only 61.2 %. S3's consonant test clips come from the small cropped
  per-letter files (4–17 hold frames each) and its vowels from one long video.
