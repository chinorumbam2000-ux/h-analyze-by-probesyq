from __future__ import annotations

import pytest

from h_analyze.manifest import CREDENTIALED, OPEN, ManifestError, load_manifest


def test_manifest_declares_open_demos_and_credentialed_sources():
    m = load_manifest()
    assert {k for k, d in m.items() if d.access == OPEN} == {"mimic_iv_ed_demo", "mimic_iv_demo"}
    assert {k for k, d in m.items() if d.access == CREDENTIALED} == {"mimic_iv_ed", "mimic_iv"}


def test_open_files_are_official_physionet_https_with_sha256():
    for d in load_manifest().values():
        if d.access != OPEN:
            continue
        assert d.base_url.startswith("https://physionet.org/files/")
        assert d.license_name.startswith("Open Data Commons Open Database License")
        assert d.files and all(len(f.sha256) == 64 for f in d.files)


def test_credentialed_datasets_have_no_downloadable_files():
    for d in load_manifest().values():
        if d.access == CREDENTIALED:
            assert d.files == () and d.base_url is None


def test_manifest_rejects_credentialed_files(tmp_path):
    bad = tmp_path / "m.yml"
    bad.write_text(
        "manifest_version: 1\ndatasets:\n  x:\n    title: X\n    version: '1'\n"
        "    access: credentialed\n    landing_page: u\n    doi: d\n"
        "    license: {name: n, url: u}\n    citation: c\n    raw_schema: s\n"
        "    files: [{path: a.csv.gz, sha256: '" + "0" * 64 + "', role: table, table: a}]\n",
        encoding="utf-8",
    )
    with pytest.raises(ManifestError):
        load_manifest(bad)
