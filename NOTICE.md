# Notice

## Ownership

H-Analyze by ProbeSyQ © 2026 Munyaradzi Chinorumba. All rights reserved.

ProbeSyQ™ and H-Analyze by ProbeSyQ™ are trademarks claimed by their owner (unregistered; ™ only).

The source code is published so it can be reviewed and its results reproduced. No open-source license has been granted. Viewing, cloning and running the code to reproduce its results is welcome. Please ask before reusing or redistributing it.

*Note for later phases:* if results computed from credentialed MIMIC data are openly disseminated, PhysioNet DUA 1.5.0 clause 9 requires the code that produced them to be in "a repository that is open to the research community". Confirm before then whether this public-but-unlicensed repository meets that clause, or whether an open license is needed (ADR-004).

## Third-party data

This repository contains **no** third-party source data. The build downloads it from the publisher.

| Dataset | Version | License | Citation |
|---|---|---|---|
| MIMIC-IV-ED Demo | 2.2 | [ODbL-1.0](https://opendatacommons.org/licenses/odbl/1-0/) | MIMIC-IV-ED Demo (version 2.2). PhysioNet. https://doi.org/10.13026/jzz5-vs76 |
| MIMIC-IV Clinical Database Demo | 2.2 | [ODbL-1.0](https://opendatacommons.org/licenses/odbl/1-0/) | MIMIC-IV Clinical Database Demo (version 2.2). PhysioNet. https://doi.org/10.13026/dp1f-ex47 |

ODbL §4.3 notice for outputs produced from the demo data:

> Contains information from MIMIC-IV-ED Demo and MIMIC-IV Clinical Database Demo, which is made available here under the Open Database License (ODbL).

Credentialed datasets planned for local-only analysis (not included, never redistributed): MIMIC-IV-ED v2.2 (https://doi.org/10.13026/5ntk-km72) and MIMIC-IV v3.1 (https://doi.org/10.13026/kpb9-mt58), under the PhysioNet Credentialed Health Data License 1.5.0.

## Third-party software

Python packages are listed with exact versions in `uv.lock`. dbt packages are listed in `analytics/dbt/package-lock.yml`. Each is used under its own license.
