"""Tests for the NSL23 all-signers inventory on a small fake dataset tree."""

from pathlib import Path

import pytest

from ishara_ml import nsl23_inventory as inv


def fake_probe(_path: Path) -> tuple[float | None, str]:
    return 60.0, ""


def touch(root: Path, *rels: str) -> None:
    for rel in rels:
        p = root / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_bytes(b"")


def per_letter_folder(root: Path, folder: str, signer: str, labels: list[str], suffix: str = "MOV") -> None:
    touch(root, *[f"{folder}/{signer}_{label}.{suffix}" for label in labels])


@pytest.fixture
def tree(tmp_path: Path) -> Path:
    s1 = [f"{x}" for x in "KA KHA GA GHA NGA CHA CHHA JA JHA YAN TA THA DA DHA NA TAA THAA DAA DHAA NAA".split()]
    per_letter_folder(tmp_path, "P1/S1_NSL_Consonant_Bright", "S1", s1 + ["D_SA", "D_SHA"])  # stray D_SA
    s10 = ["KA", "THHA", "D", "KSH", "WA", "SHHA", "TA", "ZZ", *"ABCDEFGHI"]  # ZZ and A..I are unknown names
    per_letter_folder(tmp_path, "P1/S10_NSL_Consonant_Prepared", "S10", s10)
    per_letter_folder(
        tmp_path, "P3/S12_NSL_Consonant_Prepared", "S12", ["ANGA", "KA", "DHHA"] + [f"X{i}" for i in range(8)]
    )
    touch(tmp_path, "P1/S10_NSL_Consonant_Prepared/desktop.ini")
    touch(tmp_path, "P2/S9_NSL_Consonant_Prepared/S9_NSL_ALL_Consonant.mov", "V/S5_NSL_Vowel_Prepared/S5_all.mov")
    return tmp_path


def test_scan_keeps_s1_and_s10_apart_and_reports_unknowns(tree: Path) -> None:
    sources, problems = inv.scan(tree, probe=fake_probe)
    s1 = [s for s in sources if s.signer == "S1"]
    assert {s.slug for s in s1} >= {"ka", "nya", "tta", "ta"}
    assert all(s.signer != "S1" or "/S1_" in s.path for s in s1)
    assert not any(s.signer == "S1" and "S10_" in s.path for s in sources)
    assert any("unknown label 'ZZ'" in p for p in problems)  # reported, not silently dropped
    assert any("stray D_SA" in p for p in problems)
    assert not any(s.path.endswith("desktop.ini") for s in sources)


def test_alt_scheme_mapping_and_confidence(tree: Path) -> None:
    sources, _ = inv.scan(tree, probe=fake_probe)
    by = {s.source_label: s for s in sources if s.signer == "S10"}
    assert (by["D"].slug, by["D"].name_confidence) == ("da", "low")
    assert by["THHA"].slug == "tha"
    assert by["WA"].slug == "va"
    assert by["TA"].slug == "tta"  # retroflex in the alt scheme
    s12 = {s.source_label: s.slug for s in sources if s.signer == "S12" and s.source_label}
    assert s12["ANGA"] == "nga" and s12["DHHA"] == "dha"


def test_long_videos_expected_letters(tree: Path) -> None:
    sources, _ = inv.scan(tree, probe=fake_probe)
    longs = {s.signer: s for s in sources if s.kind == "long_video"}
    assert longs["S9"].expected_letters == 36 and longs["S9"].duration_s == 60.0
    assert longs["S5"].expected_letters == 13


def test_validate_catches_bad_rows(tree: Path) -> None:
    sources, _ = inv.scan(tree, probe=fake_probe)
    ok_errors, warnings = inv.validate(sources, tree)
    assert ok_errors == []
    assert any(w.startswith("S12") and "missing" in w for w in warnings)

    missing = inv.Source("S1", "P1/S1_NSL_Consonant_Bright/S1_NOPE.MOV", "per_letter", "ka", "consonant")
    bad = [*sources, sources[0], missing]
    bad.append(inv.Source("S1", sources[1].path, "per_letter", "not_a_slug", "consonant"))
    errors, _ = inv.validate(bad, tree)
    text = "\n".join(errors)
    assert "duplicate (signer, path)" in text
    assert "no file" in text
    assert "not one of our 49" in text


def test_inventory_counts(tree: Path) -> None:
    sources, _ = inv.scan(tree, probe=fake_probe)
    rows = {r["signer"]: r for r in inv.inventory(sources)}
    assert rows["S9"]["clips"] == 0 and rows["S9"]["cons_long"] == 36
    assert rows["S1"]["cons_clip"] >= 20
