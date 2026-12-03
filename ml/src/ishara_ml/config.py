"""Shared constants, paths and seeding for the ML pipeline."""

from __future__ import annotations

import os
import random
from pathlib import Path

import numpy as np

SEED = 42

# Normalisation spec (docs/landmark-spec.md). Bump on any spec change, regenerate the parity fixture, retrain.
LANDMARK_SPEC_VERSION = 1
NUM_LANDMARKS = 21
COORDS_PER_LANDMARK = 3
FEATURE_DIM = NUM_LANDMARKS * COORDS_PER_LANDMARK  # 63

ML_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = ML_ROOT.parent
DATA_DIR = ML_ROOT / "data"  # git-ignored: public datasets only
RAW_DIR = DATA_DIR / "raw"
NSL23_DIR = RAW_DIR / "nsl23"  # the 4 NSL23 zips extracted with their folder structure untouched
SELF_RECORDED_DIR = RAW_DIR / "self_recorded"  # our own greeting recordings: <slug>_take<n>.mp4 (git-ignored)
LABELS_DIR = ML_ROOT / "labels"  # versioned: dataset label maps (e.g. nsl23_map.csv)
SELF_RECORDED_MAP = LABELS_DIR / "self_recorded_map.csv"  # the greeting/etiquette signs we record ourselves
SIGNS_JSON = REPO_ROOT / "backend" / "content" / "signs.json"  # content source of truth
MEDIA_DIR = REPO_ROOT / "backend" / "content" / "media"  # per-sign teaching media (<slug>/animation.webp ...)
MODELS_DIR = ML_ROOT / "models"  # git-ignored: downloaded MediaPipe models
HAND_LANDMARKER_MODEL = MODELS_DIR / "hand_landmarker.task"
POSE_LANDMARKER_MODEL = MODELS_DIR / "pose_landmarker_full.task"  # elbow position for the drawn forearm
PROCESSED_DIR = DATA_DIR / "processed"
TEACHING_LANDMARKS_DIR = PROCESSED_DIR / "teaching_landmarks"
KEYPOSES_DIR = PROCESSED_DIR / "keyposes"  # per-letter key poses (editable JSON) + skeleton_s1.json
KEYPOSE_LANDMARKS_DIR = PROCESSED_DIR / "keypose_landmarks"  # cached image + world landmarks per letter (.npz)
REPORTS_DIR = ML_ROOT / "reports"  # git-ignored: visual check sheets
LANDMARKS_DIR = DATA_DIR / "landmarks"
ARTIFACTS_DIR = ML_ROOT / "artifacts"  # git-ignored: .tflite, labels.json, metadata.json, templates
FIXTURES_DIR = ML_ROOT / "fixtures"  # versioned: shared with ishara-app (copied to its test/fixtures/)
PARITY_FIXTURE = FIXTURES_DIR / "normaliser_v1.json"  # raw landmarks -> expected normaliser output (spec v1)
MOTION_FIXTURE = FIXTURES_DIR / "motion_v1.json"  # raw landmark sequences -> expected motion features (motion.py)
DATASET_PATH = PROCESSED_DIR / "dataset_v1.parquet"  # normalised hold frames + _other, one row per frame
SPLIT_PATH = PROCESSED_DIR / "split_v1.json"  # signer-independent test set + validation folds


def set_seeds(seed: int = SEED) -> None:
    """Seed Python, NumPy and (if imported) TensorFlow for reproducible runs."""
    os.environ["PYTHONHASHSEED"] = str(seed)
    random.seed(seed)
    np.random.seed(seed)
    try:
        import tensorflow as tf
    except ImportError:
        return
    tf.random.set_seed(seed)
