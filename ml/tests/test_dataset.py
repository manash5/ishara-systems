"""Dataset building blocks and the signer-independent split (synthetic data + the real split file if present)."""

import json

import numpy as np
import pandas as pd
import pytest

from ishara_ml import config
from ishara_ml import dataset as ds
from ishara_ml import landmarks as lm

VOWELS, CONSONANTS = lm.alphabet("vowel"), lm.alphabet("consonant")


def fake_data(test_drop: str | None = None) -> pd.DataFrame:
    """Rows for S1/S2 (vowels + consonants), S7/S8/S10/S12 (consonants) and test S3 (all) + S11 (consonants)."""
    rows = []
    plan = {
        "S1": VOWELS + CONSONANTS,
        "S2": VOWELS + CONSONANTS,
        "S3": VOWELS + CONSONANTS,
        "S7": CONSONANTS,
        "S8": CONSONANTS,
        "S10": CONSONANTS,
        "S11": CONSONANTS,
        "S12": CONSONANTS,
    }
    for signer, letters in plan.items():
        for label in [*letters, ds.OTHER]:
            if signer == "S11" and label == test_drop:
                continue
            for f in range(3):
                group = "vowel" if label in VOWELS else ds.OTHER if label == ds.OTHER else "consonant"
                rows.append(
                    {"signer": signer, "clip_id": f"{signer}/{label}", "label": label, "group": group, "frame_idx": f}
                )
    return pd.DataFrame(rows)


def test_folds_and_test_signers_never_overlap() -> None:
    data = fake_data()
    pool = [s for s in sorted(data["signer"].unique(), key=ds.signer_key) if s not in ds.TEST_SIGNERS]
    folds, _ = ds.make_folds(data, pool)
    assert sorted(s for f in folds for s in f) == sorted(pool)  # every pool signer validates exactly once
    for val in folds:
        train = set(pool) - set(val)
        assert not (train & set(val))
        assert not (train & set(ds.TEST_SIGNERS)) and not (set(val) & set(ds.TEST_SIGNERS))
        # vowels exist only for S1/S2: each fold must still train on vowels
        assert set(data.loc[data["signer"].isin(train), "label"]) >= set(VOWELS)


def test_coverage_check_catches_a_missing_test_letter() -> None:
    assert ds.coverage_problems(fake_data()) == []
    problems = ds.coverage_problems(fake_data(test_drop="nna"))
    assert any("S11" in p and "nna" in p for p in problems)


def test_other_mask_keeps_a_margin_around_the_hold() -> None:
    phase = np.array(["none"] + ["transition"] * 6 + ["hold"] * 5 + ["transition"] * 6)
    mask = ds.other_mask(phase, margin=3)
    assert mask.tolist() == [False] + [True] * 3 + [False] * 3 + [False] * 5 + [False] * 3 + [True] * 3


def test_cap_other_limits_and_spreads_over_signers() -> None:
    letters = pd.DataFrame({"signer": ["S1"] * 20 + ["S2"] * 20, "label": ["a"] * 20 + ["b"] * 20})
    other = pd.DataFrame({"signer": ["S1"] * 100 + ["S2"] * 5, "label": [ds.OTHER] * 105})
    out = ds.cap_other(pd.concat([letters, other], ignore_index=True), factor=2.0, seed=0)
    kept = out[out["label"] == ds.OTHER]
    assert len(kept) == 40  # 2 x mean letter class (20)
    assert kept["signer"].value_counts().to_dict() == {"S1": 35, "S2": 5}
    assert (out["label"] != ds.OTHER).sum() == 40  # letters untouched


def test_unverified_long_videos_are_never_used() -> None:
    for source in ds.UNVERIFIED_LONG:
        use, _ = ds.source_decision({"kind": "long_video", "status": "done", "source": source})
        assert not use
    use, _ = ds.source_decision({"kind": "long_video", "status": "skipped", "source": "x", "expected": 13})
    assert not use


@pytest.mark.skipif(not config.SPLIT_PATH.exists(), reason="split_v1.json not built (data are git-ignored)")
def test_real_split_is_signer_independent() -> None:
    split = json.loads(config.SPLIT_PATH.read_text(encoding="utf-8"))
    test, pool = set(split["test_signers"]), set(split["train_pool_signers"])
    assert not (test & pool)
    vals = [set(f["val_signers"]) for f in split["validation"]["folds"]]
    assert set().union(*vals) == pool and sum(len(v) for v in vals) == len(pool)
    assert split["landmark_spec_version"] == config.LANDMARK_SPEC_VERSION
    if config.DATASET_PATH.exists():
        data = pd.read_parquet(config.DATASET_PATH, columns=["signer", "clip_id"])
        assert set(data["signer"]) == test | pool
        # a clip never spans signers, so no clip can leak between splits
        assert (data.groupby("clip_id")["signer"].nunique() == 1).all()
