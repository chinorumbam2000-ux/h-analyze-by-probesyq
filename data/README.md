# data/

| Path | Committed? | Contents |
|---|---|---|
| `source_manifest.yml` | Yes | **The single list of datasets:** version, official URL, file names, pinned SHA-256, access class (`open` / `credentialed`), licence and citation. Code reads it; nothing else repeats these values. |
| `raw/` | No (gitignored) | Open MIMIC demo files downloaded by `h-analyze download` and checksum-verified |
| `external/` | No (gitignored) | Reserved for future reference datasets (each must be added to the manifest first) |
| `fixtures/synthetic/` | Yes | Hand-written synthetic CSVs for tests and CI ([scenarios](fixtures/synthetic/README.md)) |

**Credentialed MIMIC data never goes anywhere in this folder or repository.** See [docs/data-policy.md](../docs/data-policy.md).

## Updating a pinned dataset

If PhysioNet publishes a new file version, `h-analyze download` stops with "the upstream checksum list no longer matches the manifest". Review the release notes, update `source_manifest.yml` deliberately, rebuild, and record the change in the PR. Never "fix" a mismatch by editing the checksum without that review.
