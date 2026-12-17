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


# ----------------------------------------------------------------------------- bounded retries
def _flaky(failures: list[BaseException]):
    """download_to that raises the given errors first, then succeeds."""
    calls = {"n": 0}

    def download_to(url: str, dest: Path) -> None:
        calls["n"] += 1
        if failures:
            raise failures.pop(0)
        dest.write_bytes(PAYLOAD)

    return download_to, calls


def test_transient_download_errors_are_retried(tmp_path):
    import urllib.error

    fetch, _ = _fakes()
    dl, calls = _flaky([TimeoutError("timed out"), urllib.error.URLError("timed out")])
    sleeps: list[float] = []
    [path] = acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                      log=lambda _: None, sleep=sleeps.append)
    assert path.read_bytes() == PAYLOAD
    assert calls["n"] == 3 and sleeps == list(acquire.RETRY_BACKOFF_SECONDS)


def test_persistent_upstream_failure_is_reported_as_upstream(tmp_path):
    fetch, _ = _fakes()
    dl, calls = _flaky([TimeoutError("timed out")] * 5)
    with pytest.raises(acquire.UpstreamDownloadError, match="not an application error"):
        acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                 log=lambda _: None, sleep=lambda _: None)
    assert calls["n"] == acquire.RETRY_ATTEMPTS
    assert not list(tmp_path.rglob("*.part"))


def test_checksum_list_fetch_is_retried(tmp_path):
    _, dl = _fakes()
    attempts = {"n": 0}

    def fetch(url: str) -> bytes:
        attempts["n"] += 1
        if attempts["n"] == 1:
            raise ConnectionResetError("reset")
        return f"{SHA} a/x.csv.gz\n".encode()

    acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                             log=lambda _: None, sleep=lambda _: None)
    assert attempts["n"] == 2


def test_http_404_and_checksum_errors_are_not_retried(tmp_path):
    import urllib.error

    fetch, _ = _fakes()
    dl, calls = _flaky([urllib.error.HTTPError("u", 404, "Not Found", {}, None)])
    with pytest.raises(urllib.error.HTTPError):
        acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=dl,
                                 log=lambda _: None, sleep=lambda _: None)
    assert calls["n"] == 1
    fetch, bad = _fakes(body=b"tampered")
    with pytest.raises(acquire.ChecksumError):
        acquire.download_dataset(_dataset(), root=tmp_path, fetch=fetch, download_to=bad,
                                 log=lambda _: None, sleep=lambda _: None)


def test_cli_reports_upstream_failure_with_its_own_exit_code(monkeypatch, capsys):
    from h_analyze import cli

    def boom(ns):
        raise acquire.UpstreamDownloadError("checksum list: still failing after 3 attempts")

    monkeypatch.setattr(cli, "cmd_download", boom)
    monkeypatch.setenv("GITHUB_ACTIONS", "true")
    assert cli.main(["download"]) == 3
    err = capsys.readouterr().err
    assert "UPSTREAM DOWNLOAD FAILURE" in err and "::error title=Upstream download failed::" in err
