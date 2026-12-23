// @vitest-environment node
// Semantic mapping: suggestions (exact name, synonym, ambiguous and generic timestamps), user
// overrides, and validation (required, duplicate, invalid timestamp, sensitive, date order),
// for both supported workflows, plus the healthcare-only guard and mapping files.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { MappingState } from "../../../src/workspace/mapping";
import { blocking, deriveMetrics, initialMapping, validateMapping } from "../../../src/workspace/mapping";
import type { DatasetProfile } from "../../../src/workspace/profile";
import { MAPPING_FORMAT, applyMappingFile, mappingFile } from "../../../src/workspace/report";
import type { ColumnSuggestion } from "../../../src/workspace/suggest";
import { assessWorkflow, suggestMapping } from "../../../src/workspace/suggest";
import { at, csv, profileText, sample, setRole } from "./helpers";
import { NodeEngine } from "./nodeEngine";

let db: NodeEngine;
beforeAll(async () => {
  db = await NodeEngine.create();
});
afterAll(async () => {
  await db.dispose();
});

const byName = (p: DatasetProfile, s: ColumnSuggestion[], name: string) => s[p.columns.findIndex((c) => c.name === name)];
const codes = (m: MappingState, p: DatasetProfile) => validateMapping(m, p).map((i) => i.code);

function labRows(n: number) {
  return Array.from({ length: n }, (_, i) => [`S${100 + i}`, `MRN-${400000 + i}`, ["CBC", "TSH", "Lactate"][i % 3], ["STAT", "Routine"][i % 2], "lab", at(i * 11), at(i * 11 + 20), at(i * 11 + 60 + i), "", at(i * 11 + 5)]);
}
const LAB_HEADER = ["Accession Number", "mrn", "test_name", "priority", "notes", "drawn_time", "received", "result_time", "empty_col", "timestamp"];

describe("suggestions", () => {
  it("matches exact names and synonyms, and never pre-confirms an ambiguous timestamp", async () => {
    const { profile } = await profileText(db, csv(LAB_HEADER, labRows(30)));
    const s = suggestMapping("lab", profile);
    expect(byName(profile, s, "Accession Number")).toMatchObject({ role: "specimen_id", confidence: "high" });
    expect(byName(profile, s, "test_name")).toMatchObject({ role: "test" });
    expect(byName(profile, s, "priority")).toMatchObject({ role: "priority", confidence: "high" });
    expect(byName(profile, s, "drawn_time")).toMatchObject({ role: "collection_time" });
    expect(byName(profile, s, "received")).toMatchObject({ role: "receipt_time" });
    // "result_time" can mean available, verified or transmitted: the user must say which.
    const result = byName(profile, s, "result_time");
    expect(result.ambiguous).toEqual(["result_time", "verification_time", "interface_time"]);
    expect(result.confidence).not.toBe("high");
    // A bare "timestamp" is not assigned to any event.
    expect(byName(profile, s, "timestamp").role).toBeNull();
    // Personal information and empty columns are never suggested.
    expect(byName(profile, s, "mrn").role).toBeNull();
    expect(byName(profile, s, "empty_col").role).toBeNull();
  });

  it("asks what an ED admit or discharge time means", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => [`E${i}`, at(i * 9), at(i * 9 + 240)]);
    const { profile } = await profileText(db, csv(["encounter_id", "arrival_time", "discharge_time"], rows));
    const s = suggestMapping("ed", profile);
    expect(byName(profile, s, "discharge_time").ambiguous).toEqual(["disposition_time", "departure_time"]);
  });

  it("suggests the workflow from the columns and refuses non-healthcare data", async () => {
    const lab = await profileText(db, sample("lab_turnaround_sample.csv"));
    expect(assessWorkflow(lab.profile).suggested).toBe("lab");
    const ed = await profileText(db, sample("ed_encounter_sample.csv"));
    expect(assessWorkflow(ed.profile).suggested).toBe("ed");
    const sales = await profileText(db, csv(["region", "product", "units"], [["North", "Widget", 4], ["South", "Gadget", 7]]));
    const a = assessWorkflow(sales.profile);
    expect(a.unsupported).toBe(true);
    expect(a.suggested).toBeNull();
  });
});

describe("validation", () => {
  async function labMapping() {
    const { profile } = await profileText(db, csv(LAB_HEADER, labRows(30)));
    const m = initialMapping("lab", profile, suggestMapping("lab", profile));
    return { profile, m, names: profile.columns.map((c) => c.name) };
  }

  it("blocks until the ambiguous timestamp is confirmed, then accepts the user's choice", async () => {
    const { profile, m, names } = await labMapping();
    expect(codes(m, profile)).toContain("ambiguous_timestamp");
    expect(blocking(validateMapping(m, profile))).toBe(true);
    setRole(m, names, "result_time", "verification_time"); // override: the user says it is verification
    expect(codes(m, profile)).not.toContain("ambiguous_timestamp");
    expect(blocking(validateMapping(m, profile))).toBe(false);
    expect(deriveMetrics("lab", ["collection_time", "receipt_time", "verification_time"]).find((x) => x.primary)!.key).toBe("collection_time__verification_time");
  });

  it("reports a missing required identifier, duplicates, invalid timestamps and mapped personal information", async () => {
    const { profile, m, names } = await labMapping();
    setRole(m, names, "result_time", "result_time");
    setRole(m, names, "Accession Number", null);
    expect(codes(m, profile)).toContain("missing_required");
    setRole(m, names, "Accession Number", "specimen_id");
    setRole(m, names, "timestamp", "collection_time");
    expect(codes(m, profile)).toContain("duplicate_mapping");
    setRole(m, names, "timestamp", null);
    setRole(m, names, "notes", "analysis_start_time");
    expect(codes(m, profile)).toContain("invalid_timestamp");
    setRole(m, names, "notes", null);
    setRole(m, names, "mrn", "encounter_id");
    expect(codes(m, profile)).toContain("sensitive_mapped");
  });

  it("needs two timestamps to measure anything", async () => {
    const { profile, m, names } = await labMapping();
    for (const c of ["drawn_time", "received", "result_time", "timestamp"]) setRole(m, names, c, null);
    setRole(m, names, "drawn_time", "collection_time");
    expect(codes(m, profile)).toContain("no_metric");
  });

  it("asks for the date order when every value reads both ways", async () => {
    const rows = Array.from({ length: 12 }, (_, i) => [`E${i}`, `0${1 + (i % 9)}/0${1 + (i % 8)}/2026 08:00`, `0${1 + (i % 9)}/0${1 + (i % 8)}/2026 12:00`]);
    const { profile } = await profileText(db, csv(["encounter_id", "arrival_time", "departure_time"], rows));
    const m = initialMapping("ed", profile, suggestMapping("ed", profile));
    expect(codes(m, profile)).toContain("date_order");
    m.formats = m.formats.map((f, i) => (profile.columns[i].timestamp?.dateOrderAmbiguous ? "dmy" : f));
    expect(codes(m, profile)).not.toContain("date_order");
  });

  it("maps the ED sample with high confidence and no blocking issue", async () => {
    const { profile } = await profileText(db, sample("ed_encounter_sample.csv"));
    const s = suggestMapping("ed", profile);
    const m = initialMapping("ed", profile, s);
    expect(s.filter((x) => x.role).every((x) => x.confidence === "high")).toBe(true);
    expect(blocking(validateMapping(m, profile))).toBe(false);
    expect(deriveMetrics("ed", ["arrival_time", "provider_time", "departure_time"])[0]).toMatchObject({ key: "arrival_time__departure_time", primary: true });
  });
});

describe("mapping files", () => {
  it("exports names, roles and configuration only, and re-applies them by column name", async () => {
    const { profile } = await profileText(db, sample("lab_turnaround_sample.csv"));
    const m = initialMapping("lab", profile, suggestMapping("lab", profile));
    const names = profile.columns.map((c) => c.name);
    setRole(m, names, "result_time", "result_time");
    m.targets.collection_time__result_time = 90;
    m.calendar = "no";
    const file = mappingFile(m, profile);
    expect(file.format).toBe(MAPPING_FORMAT);
    expect(file.contains_row_level_data).toBe(false);
    const text = JSON.stringify(file);
    for (const c of profile.columns) for (const v of c.samples) if (v.length > 3) expect(text).not.toContain(v);

    const out = applyMappingFile(JSON.parse(text), profile, initialMapping("lab", profile, suggestMapping("lab", profile)));
    expect(out.mapping.assign).toEqual(m.assign);
    expect(out.mapping.targets).toEqual({ collection_time__result_time: 90 });
    expect(out.mapping.calendar).toBe("no");
    expect(out.missing).toEqual([]);
  });

  it("rejects other files and ignores unknown roles", async () => {
    const { profile } = await profileText(db, sample("lab_turnaround_sample.csv"));
    const m = initialMapping("lab", profile, suggestMapping("lab", profile));
    expect(() => applyMappingFile({ hello: 1 }, profile, m)).toThrow(/not an H-Analyze mapping file/);
    const out = applyMappingFile(
      { format: MAPPING_FORMAT, version: 1, workflow: "lab", columns: [{ name: "test", role: "drop_table" }, { name: "nope", role: "test" }] },
      profile,
      m,
    );
    expect(out.ignored).toEqual(["test"]);
    expect(out.missing).toEqual(["nope"]);
  });
});
