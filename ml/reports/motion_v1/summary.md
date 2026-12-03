# Movement letters — motion templates v1 (practice feedback)

Leave-one-signer-out: every NSL23 take is compared only with templates from the other signers.

## Feature weights (chosen on held-out nearest-letter accuracy among the 9 movement letters)

| Path weight | z weight | Nearest-letter accuracy |
|---:|---:|---:|
| 0.0 | 0.0 | 68.3 % |
| 0.5 | 0.0 | 58.5 % |
| 1.0 | 0.0 | 58.5 % |
| 2.0 | 0.0 | 56.1 % |
| 0.0 | 1.0 | 63.4 % |
| 0.5 | 1.0 | 65.8 % |
| 1.0 | 1.0 | 63.4 % |
| 2.0 | 1.0 | 56.1 % |

Chosen: path weight **0.0**, z weight **0.0** (path 0 = hand shape only; z 0 = no depth). Held-out nearest-letter accuracy **68.3 %** on 41 takes (per signer: S1 72 %, S2 61 %, S3 80 %).

Motion check: "correct" also needs at least 50% of the movement of the closest template take (path + hand-shape change), so holding the final shape still is never correct.

## Per letter (held out, at its thresholds)

| Letter | Takes (signers) | correct | almost | Right take → correct | → almost or better | Right → correct w/o motion check | Held still within correct distance | Other letters → correct |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| aa | 5 (3) | 0.8647 | 2.0611 | 40 % | 100 % | 40 % | 40 % | 3 % |
| ah | 5 (3) | 0.8091 | 1.9772 | 80 % | 100 % | 80 % | 60 % | 0 % |
| ai | 5 (3) | 2.0598 | 2.6904 | 20 % | 80 % | 40 % | 60 % | 6 % |
| am | 4 (2) | 0.8239 | 2.088 | 50 % | 100 % | 75 % | 75 % | 0 % |
| au | 5 (3) | 1.1999 | 2.1207 | 0 % | 60 % | 0 % | 0 % | 6 % |
| e | 5 (3) | 2.0479 | 2.5541 | 60 % | 80 % | 80 % | 80 % | 3 % |
| o | 4 (2) | 2.0243 | 2.5082 | 25 % | 75 % | 75 % | 50 % | 0 % |
| u | 4 (2) | 2.7309 | 3.8205 | 75 % | 75 % | 75 % | 25 % | 5 % |
| uu | 4 (2) | 2.743 | 3.6219 | 0 % | 50 % | 0 % | 0 % | 5 % |

## Limitations

- Only NSL23 signers S1, S2 (two takes each, bright/dark) and S3 (long video) sign the vowels, so each template rests on 2–3 people and every held-out check on the other 1–2.
- Thresholds are set on the same held-out distances that are reported: the per-letter numbers are optimistic. Treat this as practice feedback, not verified recognition.
- Learners record from a phone's front camera; NSL23 was filmed on other cameras and distances.
