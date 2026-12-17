# data/raw (local only, gitignored)

`h-analyze download` stores the **open** MIMIC demo files here, then verifies them
against the SHA-256 values pinned in [`../source_manifest.yml`](../source_manifest.yml).
Nothing in this folder except this README is committed.

**Credentialed MIMIC data must never be placed here.** This repository may sit in a
cloud-synced folder. Credentialed files belong on an encrypted local disk outside the
repository and outside any synced folder ([data policy](../../docs/data-policy.md)).
