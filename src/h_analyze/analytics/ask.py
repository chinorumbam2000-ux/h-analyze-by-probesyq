"""Ask H-Analyze: the intent registry and its evidence, validated against the governed layer (ADR-010).

Ask H-Analyze answers natural-language questions in the browser with a deterministic parser
(web/src/ask/). It has no analytical pathway of its own:

- analytics/ask/lexicon.yml     concepts, synonyms, dimension-value aliases and guard vocabularies
- analytics/ask/intents.yml     analytical intents, each bound to ONE published dashboard visual
- analytics/ask/knowledge.yml   methodology / data-quality intents and fixed decline responses

`ask_problems` checks every intent against the metric registry and the products (metrics,
dimensions, TAT definitions, page filters, dashboard links, documentation sources, text
placeholders). The static export (analytics/export.py) then publishes:

- ask/registry.json                     the validated registry, verbatim, for the browser
- ask/evidence/<product>/<visual>.json  evidence objects (analytics/evidence.py) taken from the
                                        SAME disclosure-protected results the dashboard shows,
                                        base result and the page-filter slices an intent uses

No query is run for Ask H-Analyze and no number is computed for it: a withheld cell has no
evidence object, so the browser cannot state, approximate or rank it.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any

import yaml

from h_analyze.analytics.errors import RegistryError
from h_analyze.analytics.evidence import evidence_from_result, unavailable_cells
from h_analyze.analytics.registry import Registry
from h_analyze.paths import ASK_DIR, REPO_ROOT

ASK_FORMAT = "h-analyze-ask-registry"
ASK_VERSION = 1

CATEGORIES = {"domain", "measure", "definition", "statistic", "target", "dimension", "cue", "direction",
              "topic", "guard", "unsupported"}
ANALYTIC_TEMPLATES = {"lookup", "breakdown", "distribution", "target", "target_status", "milestones",
                      "bottleneck", "rank_within", "profile", "chart_only"}
TEMPLATES = ANALYTIC_TEMPLATES | {"knowledge"}
EVIDENCE_KINDS = {"requested_statistic", "sample_size", "target", "all"}
RESPONSES = {"calendar", "clinical", "patient_level", "sql", "reveal", "withheld", "no_data",
             "below_display_min_n", "no_data_groups", "below_display_min_n_groups", "out_of_scope",
             "unsupported", "not_understood", "causal", "mean_note"}
# Public metadata a knowledge answer may quote (registry.json, manifest.json, the ask registry).
META_KEYS = {"min_cell", "metrics_count", "dimensions_count", "products_count", "visuals_count",
             "dbt_tests_passed", "dbt_tests_warned", "dbt_tests_failed", "models", "seeds", "sources",
             "withheld_cells", "patient_derived_cells", "withheld_primary", "withheld_complementary",
             "audit_rounds", "tier_label", "intents_count", "targets", "tat_definitions"}
GOLDEN_KINDS = {"answer", "clarify", "decline"}
PLACEHOLDER = re.compile(r"\{(ev|n|list|meta):([^{}]+)\}")
REF = re.compile(r"^(?P<product>[a-z_]+)/(?P<visual>[a-z0-9_]+)(?:@(?P<series>[A-Z0-9_]+))?"
                 r":(?P<metric>[a-z0-9_]+)"
                 r"(?:\|(?P<dim>[a-z_]+)=(?P<value>[^|]+))?$")
# Digits allowed in answer text outside placeholders: statistic names and ADR numbers only.
ALLOWED_DIGITS = re.compile(r"\b(?:P(?:10|25|50|75|90)s?|ADR-\d{3})\b")
TEXT_FIELDS = ("answer", "interpretation", "limitation")


def normalize(text: str) -> str:
    """Same normalisation as the browser parser (web/src/ask/normalize.ts) before plural folding."""
    t = text.lower().replace("&", " and ").replace("%", " percent ")
    t = re.sub(r"[^a-z0-9]+", " ", t)
    return " ".join(t.split())


def _read(path: Path) -> dict[str, Any]:
    with path.open(encoding="utf-8") as f:
        data = yaml.safe_load(f)
    if not isinstance(data, dict):
        raise RegistryError([f"{path.name}: not a mapping"])
    return data


def load_ask(ask_dir: Path = ASK_DIR) -> dict[str, Any]:
    """The three registry files merged: {lexicon, intents, responses, starters, classes}."""
    lexicon = _read(ask_dir / "lexicon.yml")
    analytic = _read(ask_dir / "intents.yml")
    knowledge = _read(ask_dir / "knowledge.yml")
    return {
        "format": ASK_FORMAT,
        "format_version": ASK_VERSION,
        "classes": analytic.get("classes") or {},
        "starters": analytic.get("starters") or [],
        "lexicon": {k: lexicon.get(k) for k in ("concepts", "values", "followups", "no_correct")},
        "intents": list(analytic.get("intents") or []) + list(knowledge.get("intents") or []),
        "responses": knowledge.get("responses") or {},
    }


def load_golden(ask_dir: Path = ASK_DIR) -> list[dict[str, Any]]:
    return list(_read(ask_dir / "golden_questions.yml").get("cases") or [])


def parse_ref(ref: str) -> dict[str, str | None] | None:
    m = REF.match(ref.strip())
    return m.groupdict() if m else None


def _visual(reg: Registry, product: str, visual: str) -> dict[str, Any] | None:
    try:
        p = reg.product(product)
    except KeyError:
        return None
    return next((v for v in p["visuals"] if v["key"] == visual), None)


def _visual_definitions(v: dict[str, Any]) -> set[str]:
    vary = v.get("vary") or {}
    codes = set(vary.get("tat_definition") or []) | set(vary.get("pathway") or [])
    if v["request"].get("tat_definition"):
        codes.add(v["request"]["tat_definition"])
    if v["request"].get("pathway"):
        codes.add(v["request"]["pathway"])
    return codes


def _text_problems(where: str, text: Any) -> list[str]:
    if not isinstance(text, str):
        return [f"{where}: text must be a string"]
    bare = ALLOWED_DIGITS.sub("", PLACEHOLDER.sub("", text))
    if re.search(r"\d", bare):
        return [f"{where}: hard-coded number in text (numbers must come from placeholders)"]
    return []


def _ref_problems(reg: Registry, where: str, kind: str, body: str) -> list[str]:
    if kind == "meta":
        return [] if body in META_KEYS else [f"{where}: unknown metadata key {body!r}"]
    ref = parse_ref(body)
    if ref is None:
        return [f"{where}: malformed reference {body!r}"]
    if kind == "list" and ref["dim"]:
        return [f"{where}: a list reference takes no dimension filter"]
    v = _visual(reg, ref["product"], ref["visual"])
    if v is None:
        return [f"{where}: unknown visual {ref['product']}/{ref['visual']}"]
    out = []
    if ref["metric"] not in v["request"]["metrics"]:
        out.append(f"{where}: metric {ref['metric']} is not in visual {ref['visual']}")
    if ref["series"] and ref["series"] not in _visual_definitions(v):
        out.append(f"{where}: {ref['series']} is not a series of visual {ref['visual']}")
    if (v.get("vary") and not ref["series"]) and kind != "list":
        out.append(f"{where}: visual {ref['visual']} has series; name one with @")
    if ref["dim"] and ref["dim"] not in (v["request"].get("dimensions") or []):
        out.append(f"{where}: {ref['dim']} is not a dimension of visual {ref['visual']}")
    return out


def _link_problems(reg: Registry, where: str, link: Any) -> list[str]:
    if link in (None, "none"):
        return []
    if not isinstance(link, dict) or _visual(reg, link.get("product", ""), link.get("visual", "")) is None:
        return [f"{where}: must be none or {{product, visual}} of a published visual"]
    return []


def ask_problems(ask: dict[str, Any], reg: Registry, golden: list[dict[str, Any]] | None = None) -> list[str]:
    """Every static problem of the Ask registry (empty = valid)."""
    problems: list[str] = []
    lex = ask["lexicon"]
    concepts: dict[str, Any] = lex.get("concepts") or {}
    values: dict[str, Any] = lex.get("values") or {}

    # ---- lexicon
    for key, c in concepts.items():
        if not isinstance(c, dict):
            problems.append(f"concept {key}: not a mapping")
            continue
        if c.get("category") not in CATEGORIES:
            problems.append(f"concept {key}: unknown category {c.get('category')!r}")
        phrases = c.get("phrases") or []
        if not phrases or not all(isinstance(p, str) and normalize(p) for p in phrases):
            problems.append(f"concept {key}: phrases must be a non-empty list of words")
        for imp in c.get("implies") or []:
            if imp not in concepts:
                problems.append(f"concept {key}: implies unknown concept {imp}")
        for dom, target in (c.get("resolve") or {}).items():
            if dom != "default" and dom not in concepts:
                problems.append(f"concept {key}: resolve on unknown concept {dom}")
            if target != "none" and target not in concepts:
                problems.append(f"concept {key}: resolves to unknown concept {target}")
        if c.get("category") == "unsupported" and not c.get("label"):
            problems.append(f"concept {key}: an unsupported topic needs a label")
    for dim, aliases in values.items():
        if dim not in reg.dimensions:
            problems.append(f"values: {dim} is not a registry dimension")
        if dim not in concepts:
            problems.append(f"values: {dim} has no dimension concept")
        for code, words in (aliases or {}).items():
            if not words or not all(isinstance(w, str) and normalize(w) for w in words):
                problems.append(f"values: {dim}={code} needs alias words")

    def concept_ok(where: str, names: Any) -> None:
        for n in names or []:
            if n not in concepts:
                problems.append(f"{where}: unknown concept {n}")

    def value_ref_ok(where: str, ref: str) -> None:
        dim, _, code = str(ref).partition(":")
        if code not in (values.get(dim) or {}):
            problems.append(f"{where}: {ref} is not a lexicon value alias")

    # ---- intents
    classes = ask.get("classes") or {}
    seen: set[str] = set()
    for intent in ask["intents"]:
        key = intent.get("key", "?")
        where = f"intent {key}"
        if key in seen:
            problems.append(f"{where}: duplicate key")
        seen.add(key)
        if intent.get("class") not in classes:
            problems.append(f"{where}: unknown class {intent.get('class')!r}")
        template = intent.get("template")
        if template not in TEMPLATES:
            problems.append(f"{where}: unknown template {template!r}")
        for f in ("label", "example"):
            if not isinstance(intent.get(f), str) or not intent.get(f):
                problems.append(f"{where}: {f} is required")
        match = intent.get("match") or {}
        if not (match.get("all") or match.get("any")):
            problems.append(f"{where}: match needs all or any")
        concept_ok(where, match.get("all"))
        concept_ok(where, match.get("not"))
        concept_ok(where, match.get("prefer"))
        for group in match.get("any") or []:
            concept_ok(where, group)
        for text_key in ("interpretation", "limitation", "answer"):
            if intent.get(text_key) is not None:
                problems += _text_problems(f"{where}.{text_key}", intent[text_key])
        for i, lim in enumerate(intent.get("limitations") or []):
            problems += _text_problems(f"{where}.limitations[{i}]", lim)
        problems += _link_problems(reg, f"{where}.visualization", intent.get("visualization"))
        problems += _link_problems(reg, f"{where}.dashboard", intent.get("dashboard"))

        if template == "knowledge":
            if not intent.get("answer"):
                problems.append(f"{where}: a knowledge intent needs an answer")
            texts = [intent.get("answer") or ""] + list(intent.get("points") or [])
            for i, t in enumerate(texts):
                problems += _text_problems(f"{where}.text[{i}]", t)
                for kind, body in PLACEHOLDER.findall(t or ""):
                    problems += _ref_problems(reg, f"{where}.text[{i}]", kind, body)
            for src in intent.get("sources") or []:
                if not (REPO_ROOT / src).is_file():
                    problems.append(f"{where}: source document {src} not found")
            continue

        # analytical intent: bound to one published visual
        src = intent.get("source") or {}
        v = _visual(reg, src.get("product", ""), src.get("visual", ""))
        if v is None:
            problems.append(f"{where}: source must be {{product, visual}} of a published visual")
            continue
        product = reg.product(src["product"])
        req = v["request"]
        dims = list(req.get("dimensions") or [])
        metrics = set(req["metrics"])
        for m in metrics:
            if m in reg.metrics and not reg.metrics[m].public_demo_allowed:
                problems.append(f"{where}: metric {m} is not public")
        dim = intent.get("dimension")
        if dim is not None:
            if intent.get("via_slices"):
                if dim not in (product.get("filters") or []):
                    problems.append(f"{where}: via_slices dimension {dim} is not a page filter")
            elif dim not in dims:
                problems.append(f"{where}: dimension {dim} is not a dimension of {v['key']}")
            if dim not in concepts:
                problems.append(f"{where}: dimension {dim} has no lexicon concept")
        gdim = intent.get("group_dimension")
        if gdim is not None and gdim not in dims:
            problems.append(f"{where}: group_dimension {gdim} is not a dimension of {v['key']}")
        if intent.get("group_by") not in (None, "series"):
            problems.append(f"{where}: group_by must be series")
        if intent.get("group_by") == "series" and not v.get("vary"):
            problems.append(f"{where}: group_by series needs a visual with series")
        stats = intent.get("statistics") or {}
        if not stats:
            problems.append(f"{where}: statistics are required")
        for concept, metric in stats.items():
            if concept not in concepts:
                problems.append(f"{where}: statistic concept {concept} unknown")
            if metric not in metrics:
                problems.append(f"{where}: metric {metric} is not in visual {v['key']}")
        if intent.get("default_statistic") not in stats:
            problems.append(f"{where}: default_statistic must be a statistics key")
        for m in intent.get("context_metrics") or []:
            if m not in metrics:
                problems.append(f"{where}: context metric {m} is not in visual {v['key']}")
        codes = _visual_definitions(v)
        defs = intent.get("definitions") or {}
        for concept, code in defs.items():
            if concept not in concepts:
                problems.append(f"{where}: definition concept {concept} unknown")
            if code not in codes:
                problems.append(f"{where}: definition {code} is not computed by visual {v['key']}")
        dd = intent.get("default_definition")
        if dd is not None and dd not in defs:
            problems.append(f"{where}: default_definition must be a definitions key")
        for f in intent.get("filters") or []:
            if f not in (product.get("filters") or []):
                problems.append(f"{where}: filter {f} is not a filter of page {product['key']}")
            if f == dim:
                problems.append(f"{where}: filter {f} is also the grouping dimension")
        for ref in intent.get("absorbs") or []:
            value_ref_ok(f"{where}.absorbs", ref)
        for ref, concept in (intent.get("value_statistics") or {}).items():
            value_ref_ok(f"{where}.value_statistics", ref)
            if concept not in stats:
                problems.append(f"{where}: value_statistics maps to unknown statistic {concept}")
        for i, extra in enumerate(intent.get("also") or []):
            ev = _visual(reg, extra.get("product", ""), extra.get("visual", ""))
            if ev is None:
                problems.append(f"{where}.also[{i}]: unknown visual")
                continue
            if extra.get("series") and extra["series"] not in _visual_definitions(ev):
                problems.append(f"{where}.also[{i}]: {extra['series']} is not a series of {ev['key']}")
            for m in extra.get("metrics") or []:
                if m not in ev["request"]["metrics"]:
                    problems.append(f"{where}.also[{i}]: metric {m} is not in {ev['key']}")
        for e in intent.get("evidence") or []:
            if e not in EVIDENCE_KINDS:
                problems.append(f"{where}: unknown evidence kind {e}")

    # ---- responses, starters
    responses = ask.get("responses") or {}
    for r in sorted(RESPONSES - set(responses)):
        problems.append(f"responses: {r} is missing")
    for name, text in responses.items():
        if name == "calendar":
            if text not in seen:
                problems.append("responses.calendar must name a knowledge intent")
            continue
        problems += _text_problems(f"responses.{name}", text)
    starters = ask.get("starters") or []
    if not 6 <= len(starters) <= 10:
        problems.append("starters: provide 6-10 starter questions")

    # ---- golden questions
    for i, case in enumerate(golden or []):
        where = f"golden[{i}]"
        turns = case.get("conversation") or [case]
        for t in turns:
            expect = t.get("expect") or {}
            if not t.get("q"):
                problems.append(f"{where}: q is required")
            if expect.get("kind") not in GOLDEN_KINDS:
                problems.append(f"{where}: expect.kind must be one of {sorted(GOLDEN_KINDS)}")
            if expect.get("intent") and expect["intent"] not in seen:
                problems.append(f"{where}: unknown intent {expect['intent']}")
            if expect.get("reason") and expect["reason"] not in RESPONSES:
                problems.append(f"{where}: unknown decline reason {expect['reason']}")
    return problems


def validated_ask(reg: Registry, ask_dir: Path = ASK_DIR) -> dict[str, Any]:
    ask = load_ask(ask_dir)
    problems = ask_problems(ask, reg, load_golden(ask_dir))
    if problems:
        raise RegistryError(["ask: " + p for p in problems])
    return ask


# ----------------------------------------------------------------------------- export
def evidence_needs(ask: dict[str, Any]) -> dict[tuple[str, str], set[str]]:
    """(product, visual) -> page-filter dimensions whose slices the browser may need."""
    needs: dict[tuple[str, str], set[str]] = {}
    for intent in ask["intents"]:
        if intent.get("template") == "knowledge":
            for t in [intent.get("answer") or ""] + list(intent.get("points") or []):
                for kind, body in PLACEHOLDER.findall(t):
                    ref = parse_ref(body) if kind != "meta" else None
                    if ref:
                        needs.setdefault((ref["product"], ref["visual"]), set())
            continue
        src = intent["source"]
        dims = set(intent.get("filters") or [])
        if intent.get("via_slices"):
            dims.add(intent["dimension"])
        needs.setdefault((src["product"], src["visual"]), set()).update(dims)
        for extra in intent.get("also") or []:
            needs.setdefault((extra["product"], extra["visual"]), set())
    return needs


def evidence_path(product: str, visual: str) -> str:
    return f"ask/evidence/{product}/{visual}.json"


# Evidence-object fields identical for every object of one result: published once per result
# (the browser restores them on each object), with `unit` from registry.json and `filters`
# from the result's filter.
SHARED_EVIDENCE_KEYS = ("quality_context", "limitations", "data_tier")
DROPPED_EVIDENCE_KEYS = ("unit", "filters")


def _bundle_results(visual_doc: dict[str, Any], flt: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Evidence of one assembled (full, protected) visual document: one entry per result."""
    out = []
    runs = ([(None, visual_doc["result"])] if "result" in visual_doc
            else [(s["value"], s["result"]) for s in visual_doc["series"]])
    for series, res in runs:
        items = evidence_from_result(res, max_items=100_000, include_totals=True)
        shared = {k: items[0][k] for k in SHARED_EVIDENCE_KEYS} if items else {
            "quality_context": None, "limitations": [x["text"] for x in res["limitations"]],
            "data_tier": res["data_tier"]["label"]}
        for it in items:
            if any(it[k] != shared[k] for k in SHARED_EVIDENCE_KEYS):  # pragma: no cover - invariant
                raise ValueError("evidence objects of one result must share context")
            for k in SHARED_EVIDENCE_KEYS + DROPPED_EVIDENCE_KEYS:
                it.pop(k, None)
        out.append({
            "series": series,
            "filter": flt,
            "query_id": res["query_id"],
            "definition": (res.get("definition") or {}).get("code"),
            **shared,
            "evidence": items,
            "unavailable": unavailable_cells(res),
        })
    return out


class AskEvidence:
    """Collects evidence bundles while the export assembles protected visuals."""

    def __init__(self, ask: dict[str, Any]):
        self.ask = ask
        self.needs = evidence_needs(ask)
        self.bundles: dict[tuple[str, str], dict[str, Any]] = {}

    def wants(self, product: str, visual: str, dim: str | None = None) -> bool:
        dims = self.needs.get((product, visual))
        return dims is not None and (dim is None or dim in dims)

    def add(self, product: str, visual_doc: dict[str, Any], flt: dict[str, Any] | None = None) -> None:
        key = (product, visual_doc["key"])
        b = self.bundles.setdefault(key, {
            "product": product, "visual": visual_doc["key"], "title": visual_doc.get("title"),
            "question": visual_doc.get("question"), "results": []})
        b["results"] += _bundle_results(visual_doc, flt)

    def check(self, slice_modes: dict[tuple[str, str, str], str],
              published_values: set[tuple[str, str]]) -> None:
        """Warehouse-dependent checks: filters are really sliced, value aliases really exist."""
        problems = []
        for (product, visual), dims in self.needs.items():
            if (product, visual) not in self.bundles:
                problems.append(f"no published result for {product}/{visual}")
            for d in sorted(dims):
                mode = slice_modes.get((product, visual, d))
                if mode != "sliced":
                    problems.append(f"{product}/{visual}: filter {d} is {mode or 'absent'}, not sliced")
        for dim, aliases in (self.ask["lexicon"].get("values") or {}).items():
            for code in aliases or {}:
                if (dim, str(code)) not in published_values:
                    problems.append(f"value alias {dim}={code} is not a published value")
        if problems:
            raise RegistryError(["ask: " + p for p in problems])

    def documents(self, page_filters: dict[str, list[str]]) -> dict[str, Any]:
        files = {f"{p}/{v}": evidence_path(p, v) for p, v in sorted(self.bundles)}
        docs: dict[str, Any] = {evidence_path(p, v): b for (p, v), b in self.bundles.items()}
        docs["ask/registry.json"] = {**self.ask, "evidence_files": files, "page_filters": page_filters}
        return docs
