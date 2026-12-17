"""Reproducible acquisition of the OPEN MIMIC demo files.

Only datasets whose manifest entry says ``access: open`` can be downloaded. Credentialed
MIMIC data is never downloaded by H-Analyze code: a credentialed user obtains it manually
and keeps it outside this repository (ADR-001, ADR-004). No credentials are used here.
"""

from __future__ import annotations

import hashlib
import http.client
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path

from h_analyze.manifest import Dataset, SourceFile
from h_analyze.paths import raw_dir

USER_AGENT = "h-analyze-open-data-acquisition/0.2 (+reproducible build)"
_CHUNK = 1 << 20


class ChecksumError(RuntimeError):
    """A file or the publisher's checksum list does not match the pinned manifest value."""


class CredentialedDataError(RuntimeError):
    """Raised on any attempt to acquire credentialed data automatically."""


class UpstreamDownloadError(RuntimeError):
    """The publisher could not be reached after bounded retries (network / upstream outage).

    Distinct from ChecksumError (content problem) and from application errors: the CLI
    reports it with its own exit code (3) so a transient PhysioNet outage is never
    mistaken for an H-Analyze failure, and a persistent one is never masked.
    """


# Bounded retries for transient upstream failures. Checksum mismatches are never retried.
RETRY_ATTEMPTS = 3
RETRY_BACKOFF_SECONDS = (5.0, 15.0)
_RETRYABLE_HTTP = {408, 425, 429, 500, 502, 503, 504}


def _is_transient(exc: BaseException) -> bool:
    if isinstance(exc, urllib.error.HTTPError):
        return exc.code in _RETRYABLE_HTTP
    return isinstance(exc, (urllib.error.URLError, TimeoutError, ConnectionError,
                            http.client.IncompleteRead, http.client.RemoteDisconnected))


def with_retries(action: Callable[[], object], what: str, *, attempts: int = RETRY_ATTEMPTS,
                 backoff: tuple[float, ...] = RETRY_BACKOFF_SECONDS,
                 sleep: Callable[[float], None] = time.sleep, log: Callable[[str], None] = print):
    """Run `action`, retrying transient network errors a bounded number of times."""
    for attempt in range(1, attempts + 1):
        try:
            return action()
        except Exception as exc:  # noqa: BLE001 - classified below
            if not _is_transient(exc):
                raise
            if attempt == attempts:
                raise UpstreamDownloadError(
                    f"{what}: still failing after {attempts} attempts ({type(exc).__name__}: {exc}). "
                    "This is a network or upstream (PhysioNet) availability problem, not an "
                    "application error; re-run later."
                ) from exc
            delay = backoff[min(attempt - 1, len(backoff) - 1)] if backoff else 0.0
            log(f"  transient error on {what} (attempt {attempt}/{attempts}: {type(exc).__name__}); "
                f"retrying in {delay:g}s")
            sleep(delay)
    raise AssertionError("unreachable")  # pragma: no cover


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(_CHUNK), b""):
            digest.update(chunk)
    return digest.hexdigest()


def dataset_dir(dataset: Dataset, root: Path | None = None) -> Path:
    if not dataset.is_open:
        raise CredentialedDataError(
            f"{dataset.key} is credentialed; it has no local download directory in this repo."
        )
    return (root or raw_dir()) / dataset.local_dir


def local_path(dataset: Dataset, f: SourceFile, root: Path | None = None) -> Path:
    return dataset_dir(dataset, root) / f.path


def parse_checksum_list(text: str) -> dict[str, str]:
    """Parse a PhysioNet SHA256SUMS.txt ("<hex> <relative path>" per line)."""
    sums: dict[str, str] = {}
    for line in text.splitlines():
        line = line.strip()
        if not line:
            continue
        digest, _, name = line.partition(" ")
        sums[name.strip().lstrip("*")] = digest.lower()
    return sums


def _fetch(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=120) as resp:  # noqa: S310 (https, pinned host)
        return resp.read()


def _download_to(url: str, dest: Path) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=300) as resp, dest.open("wb") as out:  # noqa: S310
        for chunk in iter(lambda: resp.read(_CHUNK), b""):
            out.write(chunk)


def check_publisher_list(dataset: Dataset, published: dict[str, str]) -> None:
    """The publisher's current SHA256SUMS.txt must still agree with our pinned values."""
    problems = []
    for f in dataset.files:
        listed = published.get(f.path)
        if listed is None:
            problems.append(f"{f.path}: not listed in the publisher's {dataset.checksum_list}")
        elif listed != f.sha256:
            problems.append(f"{f.path}: publisher lists {listed}, manifest pins {f.sha256}")
    if problems:
        raise ChecksumError(
            f"{dataset.key} v{dataset.version}: the upstream checksum list no longer matches "
            "the manifest. Review the change before updating data/source_manifest.yml:\n  "
            + "\n  ".join(problems)
        )


def download_dataset(
    dataset: Dataset,
    *,
    root: Path | None = None,
    force: bool = False,
    fetch: Callable[[str], bytes] = _fetch,
    download_to: Callable[[str, Path], None] = _download_to,
    log: Callable[[str], None] = print,
    sleep: Callable[[float], None] = time.sleep,
) -> list[Path]:
    """Download every manifest file of an open dataset and verify SHA-256 checksums.

    Network calls are retried a bounded number of times on transient errors; persistent
    failure raises UpstreamDownloadError. Checksum mismatches are never retried.
    """
    if not dataset.is_open:
        raise CredentialedDataError(
            f"Refusing to download {dataset.key}: access is '{dataset.access}'. Credentialed "
            "MIMIC data is never downloaded automatically (ADR-004)."
        )
    list_url = dataset.base_url + dataset.checksum_list
    raw_list = with_retries(lambda: fetch(list_url), f"{dataset.key} checksum list", sleep=sleep, log=log)
    published = parse_checksum_list(raw_list.decode("utf-8"))  # type: ignore[union-attr]
    check_publisher_list(dataset, published)

    written: list[Path] = []
    for f in dataset.files:
        dest = local_path(dataset, f, root)
        if dest.exists() and not force and sha256_of(dest) == f.sha256:
            log(f"  ok (cached)   {dataset.key}/{f.path}")
            written.append(dest)
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        part = dest.with_name(dest.name + ".part")
        try:
            url = dataset.base_url + f.path
            with_retries(lambda url=url, part=part: download_to(url, part),
                         f"{dataset.key}/{f.path}", sleep=sleep, log=log)
            actual = sha256_of(part)
            if actual != f.sha256:
                raise ChecksumError(
                    f"{dataset.key}/{f.path}: checksum mismatch (expected {f.sha256}, "
                    f"got {actual}). The file was discarded."
                )
            part.replace(dest)
        finally:
            if part.exists():
                part.unlink()
        log(f"  downloaded    {dataset.key}/{f.path}  sha256 OK")
        written.append(dest)
    return written


def verify_dataset(dataset: Dataset, *, root: Path | None = None) -> list[str]:
    """Return a list of problems with the local copy (empty list = all files verified)."""
    problems = []
    for f in dataset.files:
        path = local_path(dataset, f, root)
        if not path.exists():
            problems.append(f"{dataset.key}/{f.path}: missing (run `h-analyze download`)")
        elif (actual := sha256_of(path)) != f.sha256:
            problems.append(f"{dataset.key}/{f.path}: checksum mismatch (got {actual})")
    return problems
