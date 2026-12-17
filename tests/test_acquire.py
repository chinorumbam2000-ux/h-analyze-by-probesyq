"""Acquisition logic, tested offline with fake network functions."""

from __future__ import annotations

import hashlib
from dataclasses import replace
from pathlib import Path

import pytest

from h_analyze import acquire
from h_analyze.manifest import Dataset, SourceFile, load_manifest

PAYLOAD = b"synthetic,payload\n1,2\n"
SHA = hashlib.sha256(PAYLOAD).hexdigest()


def _dataset(sha: str = SHA) -> Dataset:
    return Dataset(
        key="test_open", title="T", version="1", access="open", landing_page="u", doi="d",
        license_name="ODbL", license_url="u", citation="c", raw_schema="raw_t",
        base_url="https://example.invalid/files/", checksum_list="SHA256SUMS.txt",
        local_dir="t/1", files=(SourceFile("a/x.csv.gz", sha, "table", "x"),),
    )


def _fakes(listed_sha: str = SHA, body: bytes = PAYLOAD):
    def fetch(url: str) -> bytes:
        assert url.endswith("SHA256SUMS.txt")
        return f"{listed_sha} a/x.csv.gz\n".encode()

    def download_to(url: str, dest: Path) -> None:
        dest.write_bytes(body)

    return fetch, download_to


def test_download_verifies_and_stores(tmp_path):
    fetch, dl = _fakes()
    [path] = acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                      log=lambda _: None)
    assert path.read_bytes() == PAYLOAD
    assert acquire.verify_dataset(_dataset(), root=tmp_path) == []


def test_checksum_mismatch_fails_and_discards_file(tmp_path):
    fetch, dl = _fakes(body=b"tampered")
    with pytest.raises(acquire.ChecksumError, match="checksum mismatch"):
        acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                 log=lambda _: None)
    assert not list(tmp_path.rglob("*.csv.gz*"))


def test_upstream_checksum_list_change_fails_before_download(tmp_path):
    fetch, dl = _fakes(listed_sha="f" * 64)
    with pytest.raises(acquire.ChecksumError, match="upstream checksum list"):
        acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                 log=lambda _: None)


def test_credentialed_datasets_are_never_downloaded(tmp_path):
    credentialed = load_manifest()["mimic_iv"]
    with pytest.raises(acquire.CredentialedDataError):
        acquire.download_dataset(credentialed, root=tmp_path)
    with pytest.raises(acquire.CredentialedDataError):
        acquire.download_dataset(replace(_dataset(), access="credentialed"), root=tmp_path)


def test_verify_reports_missing_files(tmp_path):
    assert "missing" in acquire.verify_dataset(_dataset(), root=tmp_path)[0]


def test_parse_physionet_checksum_list():
    text = "abc123 ed/edstays.csv.gz\n\ndef456 LICENSE.txt\n"
    assert acquire.parse_checksum_list(text) == {"ed/edstays.csv.gz": "abc123", "LICENSE.txt": "def456"}
