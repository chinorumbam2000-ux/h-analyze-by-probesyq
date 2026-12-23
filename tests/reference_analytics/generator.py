"""Seeded random healthcare-workflow datasets for differential testing (ADR-012).

Each dataset varies group sizes, category counts, missingness, unreadable timestamps,
duplicates, conflicting keys, negative and zero durations, outliers, time spacing (whole
minutes or seconds), targets and valid/invalid rows. Same seed -> same CSV text, always.
"""

from __future__ import annotations

import csv
import io
import random
import re
from datetime import datetime, timedelta

BASE = datetime(2026, 1, 5)

LAB_TESTS = ["CBC", "BMP", "CMP", "K", "NA", "TROP", "LFT", "TSH", "INR", "LACT", "MG", "CRP"]
LAB_PRIORITY = ["STAT", "ROUTINE", "URGENT", "TIMED"]
DEPARTMENTS = ["ED", "ICU", "WARD", "ONC", "SURG", "PEDS", "CARD", "NEURO", "OBS", "CLINIC"]
CATEGORIES = ["Chemistry", "Hematology", "Coagulation", "Immunology"]
ACUITY = ["1", "2", "3", "4", "5"]
ARRIVAL = ["Ambulance", "Walk-in", "Helicopter", "Police"]
DISPOSITION = ["Admitted", "Discharged", "Transferred", "Left without being seen"]


def _weights(rng: random.Random, k: int) -> list[float]:
    """Skewed category weights so some groups are large and others small."""
    w = [rng.paretovariate(1.2) for _ in range(k)]
    s = sum(w)
    return [x / s for x in w]


def _fmt(t: datetime) -> str:
    return t.strftime("%Y-%m-%d %H:%M:%S")


class _Spec:
    def __init__(self, rng: random.Random):
        self.missing = rng.choice([0.0, 0.01, 0.04, 0.10, 0.18])
        self.malformed = rng.choice([0.0, 0.0, 0.01, 0.03])
        self.negative = rng.choice([0.0, 0.01, 0.03, 0.06])
        self.zero = rng.choice([0.0, 0.01, 0.03])
        self.outlier = rng.choice([0.0, 0.005, 0.02])
        self.dup = rng.choice([0.0, 0.01, 0.03, 0.12])
        self.conflict = rng.choice([0.0, 0.01, 0.03])
        self.missing_id = rng.choice([0.0, 0.0, 0.01])
        self.blank_dim = rng.choice([0.0, 0.02, 0.06])
        self.seconds = rng.random() < 0.5  # second-resolution timestamps vs whole minutes
        self.clean = rng.random() < 0.25  # a well-formed extract: no injected defects, larger n
        if self.clean:
            self.missing = self.malformed = self.negative = self.dup = self.conflict = self.missing_id = 0.0
            self.blank_dim = 0.0


def _duration(rng: random.Random, scale: float, spec: _Spec) -> float:
    m = rng.lognormvariate(0, 0.7) * scale
    if spec.outlier and rng.random() < spec.outlier:
        m *= rng.uniform(15, 60)
    return m if spec.seconds else round(m)


def _event_times(rng: random.Random, start: datetime, scales: list[float], spec: _Spec) -> list[datetime]:
    times = [start]
    for sc in scales:
        d = 0.0 if (spec.zero and rng.random() < spec.zero) else _duration(rng, sc, spec)
        times.append(times[-1] + timedelta(seconds=round(d * 60)))
    return times


def _corrupt(rng: random.Random, value: str, spec: _Spec) -> str:
    if spec.missing and rng.random() < spec.missing:
        return ""
    if spec.malformed and rng.random() < spec.malformed:
        return rng.choice(["pending", "N/A?", "99/99/9999", "unknown"])
    return value


def _finish(
    rng: random.Random,
    header: list[str],
    rows: list[list[str]],
    key_cols: list[int],
    ts_cols: list[int],
    spec: _Spec,
) -> str:
    out: list[list[str]] = []
    for r in rows:
        out.append(r)
        if spec.dup and rng.random() < spec.dup:
            out.append(list(r))
        if spec.conflict and rng.random() < spec.conflict and ts_cols:
            c = list(r)
            col = rng.choice(ts_cols)
            if re.match(r"\d{4}-\d{2}-\d{2} ", c[col]):
                t = datetime.strptime(c[col], "%Y-%m-%d %H:%M:%S") + timedelta(minutes=rng.randint(1, 30))
                c[col] = _fmt(t)
                out.append(c)
    rng.shuffle(out)
    buf = io.StringIO()
    w = csv.writer(buf, lineterminator="\n")
    w.writerow(header)
    w.writerows(out)
    return buf.getvalue()


def lab_dataset(seed: int) -> dict:
    rng = random.Random(seed)
    spec = _Spec(rng)
    n = rng.choice([140, 220, 360]) if spec.clean else rng.choice([24, 45, 80, 140, 220, 360])
    ts = ["collection_time", "result_time"]
    if rng.random() < 0.8:
        ts.insert(1, "receipt_time")
    if rng.random() < 0.4:
        ts.insert(0, "order_time")
    if rng.random() < 0.4:
        ts.append("verification_time")
    dims = ["priority"]
    unit_dim = rng.choice(["department", "care_unit", None])
    if unit_dim:
        dims.append(unit_dim)
    if rng.random() < 0.3:
        dims.append("test_category")
    with_test = rng.random() < 0.9
    header = ["specimen_id", *(["test"] if with_test else []), *dims, *ts]
    pri = LAB_PRIORITY[: rng.randint(2, 4)]
    pw = _weights(rng, len(pri))
    units = DEPARTMENTS[: rng.randint(2, 10)]
    uw = _weights(rng, len(units))
    tests = LAB_TESTS[: rng.randint(3, 12)]
    scale = {"order_time": 15, "collection_time": 25, "receipt_time": 40, "result_time": 30}
    pri_factor = {p: rng.uniform(0.4, 2.5) for p in pri}
    rows = []
    for i in range(n):
        p = rng.choices(pri, pw)[0]
        start = BASE + timedelta(minutes=rng.uniform(0, 60 * 24 * 21))
        start = start.replace(microsecond=0) if spec.seconds else start.replace(second=0, microsecond=0)
        scales = [scale.get(t, 20) * pri_factor[p] for t in ts[:-1]]
        times = _event_times(rng, start, scales, spec)
        if spec.negative and rng.random() < spec.negative:
            j = rng.randrange(1, len(times))
            times[j] = times[j - 1] - timedelta(minutes=rng.randint(1, 90))
        rec = {
            "specimen_id": ""
            if (spec.missing_id and rng.random() < spec.missing_id)
            else f"S{seed % 1000:03d}{i:05d}",
            "test": rng.choice(tests),
            "priority": p,
        }
        if unit_dim:
            rec[unit_dim] = rng.choices(units, uw)[0]
        rec["test_category"] = rng.choice(CATEGORIES)
        for d in dims:
            if spec.blank_dim and rng.random() < spec.blank_dim:
                rec[d] = ""
        for t, v in zip(ts, times, strict=True):
            rec[t] = _corrupt(rng, _fmt(v), spec)
        rows.append([rec[h] for h in header])
    text = _finish(rng, header, rows, [0], [header.index(t) for t in ts], spec)
    mapping = {h: h for h in header}
    primary = "collection_time__result_time"
    targets = {primary: rng.choice([30, 45, 60, 90, 120, 240])} if rng.random() < 0.6 else {}
    return {"workflow": "lab", "csv": text, "mapping": mapping, "targets": targets}


def ed_dataset(seed: int) -> dict:
    rng = random.Random(seed)
    spec = _Spec(rng)
    n = rng.choice([140, 220, 360]) if spec.clean else rng.choice([24, 45, 80, 140, 220, 360])
    ts = ["arrival_time", "departure_time"]
    middle = [t for t in ["triage_time", "provider_time", "disposition_time"] if rng.random() < 0.6]
    ts[1:1] = middle
    with_admission = rng.random() < 0.6
    dims = [d for d in ["acuity", "arrival_mode", "disposition", "department"] if rng.random() < 0.75] or [
        "acuity"
    ]
    if with_admission and "disposition" not in dims:
        dims.append("disposition")
    header = ["encounter_id", *dims, *ts, *(["admission_time"] if with_admission else [])]
    acu = ACUITY[: rng.randint(2, 5)]
    aw = _weights(rng, len(acu))
    arr = ARRIVAL[: rng.randint(2, 4)]
    arw = _weights(rng, len(arr))
    dis = DISPOSITION[: rng.randint(2, 4)]
    dw = _weights(rng, len(dis))
    deps = DEPARTMENTS[: rng.randint(2, 6)]
    scale = {"arrival_time": 20, "triage_time": 45, "provider_time": 120, "disposition_time": 90}
    rows = []
    for i in range(n):
        a = rng.choices(acu, aw)[0]
        disp = rng.choices(dis, dw)[0]
        f = 2.0 - 0.3 * int(a) + (1.5 if disp == "Admitted" else 0)
        start = BASE + timedelta(minutes=rng.uniform(0, 60 * 24 * 21))
        start = start.replace(microsecond=0) if spec.seconds else start.replace(second=0, microsecond=0)
        scales = [scale.get(t, 60) * max(f, 0.3) for t in ts[:-1]]
        times = _event_times(rng, start, scales, spec)
        if spec.negative and rng.random() < spec.negative:
            j = rng.randrange(1, len(times))
            times[j] = times[j - 1] - timedelta(minutes=rng.randint(1, 120))
        rec = {
            "encounter_id": ""
            if (spec.missing_id and rng.random() < spec.missing_id)
            else f"V{seed % 1000:03d}{i:05d}",
            "acuity": a,
            "arrival_mode": rng.choices(arr, arw)[0],
            "disposition": disp,
            "department": rng.choice(deps),
        }
        for d in dims:
            if spec.blank_dim and rng.random() < spec.blank_dim:
                rec[d] = ""
        for t, v in zip(ts, times, strict=True):
            rec[t] = _corrupt(rng, _fmt(v), spec)
        if with_admission:
            if disp == "Admitted" and rng.random() > 0.05:
                frac = rng.uniform(0.5, 0.95)
                adm = times[0] + (times[-1] - times[0]) * frac
                rec["admission_time"] = _corrupt(rng, _fmt(adm.replace(microsecond=0)), spec)
            else:
                rec["admission_time"] = ""
        rows.append([rec[h] for h in header])
    text = _finish(rng, header, rows, [0], [header.index(t) for t in ts], spec)
    mapping = {h: h for h in header}
    primary = "arrival_time__departure_time"
    targets = {primary: rng.choice([120, 180, 240, 360])} if rng.random() < 0.6 else {}
    return {"workflow": "ed", "csv": text, "mapping": mapping, "targets": targets}


def dataset(seed: int) -> dict:
    return lab_dataset(seed) if seed % 2 == 0 else ed_dataset(seed)
