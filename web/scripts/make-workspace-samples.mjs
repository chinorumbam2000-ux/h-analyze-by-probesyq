// Generates the SYNTHETIC sample files of the Healthcare Data Workspace (ADR-011):
//   data/fixtures/synthetic/workspace/lab_turnaround_sample.csv
//   data/fixtures/synthetic/workspace/ed_encounter_sample.csv
// Every value is invented by a seeded random generator (deterministic output). No MIMIC row,
// and no real person, encounter or specimen, is used. Each file contains a small number of
// deliberate data-quality defects so the quality review has something to report.
//
//   node scripts/make-workspace-samples.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), "../../data/fixtures/synthetic/workspace");

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n, w = 2) => String(n).padStart(w, "0");
const START = Date.UTC(2026, 0, 5); // Monday 5 January 2026
const DAYS = 84; // 12 weeks
const iso = (ms) => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const us = (ms) => {
  const d = new Date(ms);
  return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
};
const csv = (rows) => rows.map((r) => r.map((v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v)).join(",")).join("\n") + "\n";

function pick(r, items) {
  const total = items.reduce((k, [, w]) => k + w, 0);
  let x = r() * total;
  for (const [v, w] of items) if ((x -= w) < 0) return v;
  return items[items.length - 1][0];
}

/** Log-normal minutes with a given median and spread. */
function lognormal(r, median, sigma) {
  const u = Math.max(1e-9, r());
  const v = r();
  const z = Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  return median * Math.exp(sigma * z);
}

const MIN = 60_000;

// ----------------------------------------------------------------------------- laboratory
function lab() {
  const r = rng(20260105);
  const tests = [
    ["CBC", "Hematology", 22, 3],
    ["Basic metabolic panel", "Chemistry", 42, 3],
    ["Comprehensive metabolic panel", "Chemistry", 52, 2],
    ["Troponin I", "Chemistry", 34, 2],
    ["Lactate", "Chemistry", 20, 1],
    ["PT/INR", "Coagulation", 38, 2],
    ["Lipase", "Chemistry", 48, 1],
    ["Urinalysis", "Urinalysis", 28, 2],
    ["TSH", "Endocrinology", 115, 1],
    ["HbA1c", "Endocrinology", 230, 1],
    ["Magnesium", "Chemistry", 46, 1],
  ];
  const departments = [["Emergency", 35], ["Inpatient Medicine", 30], ["ICU", 12], ["Surgery", 10], ["Outpatient", 13]];
  const header = ["specimen_id", "mrn", "test", "test_category", "priority", "department", "collection_time", "received_time", "result_time"];
  const rows = [];
  let specimen = 10000;
  while (rows.length < 560) {
    specimen += 1 + Math.floor(r() * 3);
    const dept = pick(r, departments);
    const priority = dept === "Emergency" || dept === "ICU" ? pick(r, [["STAT", 60], ["Routine", 35], ["Timed", 5]]) : pick(r, [["STAT", 10], ["Routine", 78], ["Timed", 12]]);
    const day = Math.floor(r() * DAYS);
    const hour = dept === "Inpatient Medicine" && r() < 0.55 ? 4 + Math.floor(r() * 4) : dept === "Outpatient" ? 8 + Math.floor(r() * 9) : Math.floor(r() * 24);
    const collected = START + day * 86_400_000 + hour * 3_600_000 + Math.floor(r() * 60) * MIN;
    const night = hour >= 23 || hour < 7;
    const transport = lognormal(r, priority === "STAT" ? 9 : dept === "Outpatient" ? 55 : 22, 0.5);
    const received = collected + Math.max(1, Math.round(transport)) * MIN;
    const nTests = 1 + Math.floor(r() * 2.2);
    const chosen = new Set();
    const mrn = `MRN-${pad(100000 + Math.floor(r() * 899999), 6)}`;
    for (let k = 0; k < nTests; k++) {
      const t = tests[Math.floor(r() * tests.length)];
      if (chosen.has(t[0])) continue;
      chosen.add(t[0]);
      const speed = priority === "STAT" ? 0.65 : priority === "Timed" ? 0.9 : 1;
      const analysis = lognormal(r, t[2] * speed * (night ? 1.2 : 1), 0.45);
      const resulted = received + Math.max(2, Math.round(analysis)) * MIN;
      rows.push([`SP-${specimen}`, mrn, t[0], t[1], priority, dept, iso(collected), iso(received), iso(resulted)]);
    }
  }
  // Deliberate defects (each listed in data/fixtures/synthetic/workspace/README.md).
  rows[11][8] = ""; // pending: no result time
  rows[57][8] = "";
  rows[203][8] = "";
  rows[388][8] = "";
  rows[90][8] = iso(Date.parse(rows[90][6].replace(" ", "T") + ":00Z") - 25 * MIN); // result before collection
  rows[301][8] = iso(Date.parse(rows[301][6].replace(" ", "T") + ":00Z") - 70 * MIN);
  rows[144][7] = "2026-02-30 25:61"; // unreadable received time
  rows[412][7] = "pending";
  rows[66][0] = ""; // missing specimen ID
  rows[470][0] = "";
  for (const i of [23, 160, 240, 333, 501]) rows[i][4] = ""; // priority not recorded
  rows[515][8] = iso(Date.parse(rows[515][7].replace(" ", "T") + ":00Z") + 2 * 1440 * MIN); // very long (outlier)
  rows[120][7] = iso(Date.parse(rows[120][6].replace(" ", "T") + ":00Z") - 15 * MIN); // received before collected (out of sequence)
  const conflicting = [...rows[200]];
  conflicting[8] = iso(Date.parse(conflicting[8].replace(" ", "T") + ":00Z") + 40 * MIN); // same specimen + test, different result
  rows.push(conflicting);
  rows.push([...rows[5]], [...rows[77]], [...rows[310]]); // exact duplicates
  return csv([header, ...rows]);
}

// ----------------------------------------------------------------------------- ED / encounter
function ed() {
  const r = rng(20260106);
  const header = ["encounter_id", "department", "acuity", "arrival_mode", "disposition", "arrival_time", "provider_time", "departure_time"];
  const rows = [];
  for (let i = 0; i < 420; i++) {
    const dept = pick(r, [["Main ED", 62], ["Pediatric ED", 20], ["Fast Track", 18]]);
    const acuity = dept === "Fast Track" ? pick(r, [[4, 60], [5, 40]]) : pick(r, [[1, 3], [2, 22], [3, 45], [4, 22], [5, 8]]);
    const mode = acuity <= 2 ? pick(r, [["Ambulance", 65], ["Walk-in", 25], ["Transfer", 10]]) : pick(r, [["Ambulance", 12], ["Walk-in", 85], ["Transfer", 3]]);
    const lwbs = acuity >= 4 && r() < 0.06;
    const admitted = !lwbs && r() < [0, 0.85, 0.55, 0.3, 0.08, 0.02][acuity];
    const disposition = lwbs ? "Left without being seen" : admitted ? "Admitted" : r() < 0.04 ? "Transferred" : "Discharged";
    const day = Math.floor(r() * DAYS);
    const hourWeights = [2, 1.5, 1, 1, 1, 1.2, 2, 3, 4.5, 5.5, 6, 6, 6, 5.8, 5.6, 5.5, 5.4, 5.2, 5, 4.6, 4, 3.4, 2.8, 2.4];
    const hour = pick(r, hourWeights.map((w, h) => [h, w]));
    const arrival = START + day * 86_400_000 + hour * 3_600_000 + Math.floor(r() * 60) * MIN;
    const toProvider = lognormal(r, [0, 2, 12, 34, 48, 40][acuity] * (hour >= 11 && hour <= 20 ? 1.25 : 1), 0.6);
    const provider = lwbs ? null : arrival + Math.max(1, Math.round(toProvider)) * MIN;
    const los = lwbs ? lognormal(r, 95, 0.4) : admitted ? lognormal(r, 420, 0.4) : lognormal(r, [0, 260, 240, 205, 150, 110][acuity], 0.42);
    // Departure follows the provider assessment (realistic order; defects are added separately below).
    const departure = Math.max(arrival + Math.max(15, Math.round(los)) * MIN, provider === null ? 0 : provider + (10 + Math.floor(r() * 50)) * MIN);
    rows.push([`ENC-${20000 + i * 3 + Math.floor(r() * 3)}`, dept, `ESI ${acuity}`, mode, disposition, us(arrival), provider === null ? "" : us(provider), us(departure)]);
  }
  rows[33][7] = ""; // still in department: no departure
  rows[150][7] = "";
  rows[277][7] = "";
  rows[61][7] = us(Date.UTC(2026, 0, 4, 9, 0)); // departure before arrival
  rows[302][7] = us(Date.UTC(2026, 0, 4, 22, 30));
  rows[98][5] = "TBD"; // unreadable arrival
  rows[199][6] = rows[199][5] === "" ? "" : us(Date.parse(new Date(rows[199][5].replace(/(\d+)\/(\d+)\/(\d+) (.*)/, "$3-$1-$2T$4:00Z")).toISOString()) - 20 * MIN); // provider before arrival
  rows[240][0] = ""; // missing encounter ID
  for (const i of [45, 260]) rows[i][3] = ""; // arrival mode not recorded
  rows.push([...rows[10]], [...rows[222]]); // exact duplicates
  return csv([header, ...rows]);
}

mkdirSync(OUT, { recursive: true });
writeFileSync(resolve(OUT, "lab_turnaround_sample.csv"), lab());
writeFileSync(resolve(OUT, "ed_encounter_sample.csv"), ed());
console.log(`Wrote synthetic workspace samples to ${OUT}`);
