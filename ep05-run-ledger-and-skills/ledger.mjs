import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

const TERMINAL = new Set(["passed", "passed_partial", "failed", "skipped", "blocked"]);
const DEAD = new Set(["failed", "skipped", "blocked"]);
const DEFAULT_EVIDENCE = ["ui", "api", "db"];

export class LedgerError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

export function createLedger({ runId, title, seed = {} }) {
  const now = new Date().toISOString();
  const dataSources = {};
  for (const key of Object.keys(seed)) dataSources[key] = "seed";
  return {
    schema: 1,
    runId,
    title,
    version: 1,
    createdAt: now,
    updatedAt: now,
    data: { ...seed },
    dataSources,
    steps: [],
  };
}

export async function saveLedger(filePath, ledger) {
  await mkdir(dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(ledger, null, 2), "utf8");
}

export async function loadLedger(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

export function validatePlan(steps, seedKeys) {
  const seen = new Set();
  const available = new Set(seedKeys);
  const irreversibleOn = new Map();

  for (const s of steps) {
    if (seen.has(s.id)) {
      throw new LedgerError("LEDGER_INVARIANT", `Duplicate step id: ${s.id}`);
    }
    seen.add(s.id);

    for (const key of s.consumes) {
      if (!available.has(key)) {
        throw new LedgerError(
          "LEDGER_INVARIANT",
          `Step ${s.id} consumes "${key}" before any earlier step produces it`,
        );
      }
    }

    if (s.reversible && !s.afterIrreversible) {
      for (const key of s.consumes) {
        const irr = irreversibleOn.get(key);
        if (irr) {
          throw new LedgerError(
            "LEDGER_INVARIANT",
            `Reversible step ${s.id} cannot run after irreversible step ${irr} on "${key}" unless afterIrreversible=true`,
          );
        }
      }
    }

    if (!s.reversible) {
      for (const key of s.consumes) {
        if (!irreversibleOn.has(key)) irreversibleOn.set(key, s.id);
      }
    }

    for (const key of s.produces) available.add(key);
  }
}

export function addSteps(ledger, inputs) {
  const normalized = inputs.map((raw) => ({
    id: raw.id,
    title: raw.title,
    actor: raw.actor ?? "default",
    reversible: Boolean(raw.reversible),
    consumes: raw.consumes ?? [],
    produces: raw.produces ?? [],
    afterIrreversible: Boolean(raw.afterIrreversible),
    requiredEvidence: raw.requiredEvidence ?? DEFAULT_EVIDENCE,
    status: "pending",
    evidence: { ui: [], api: [], db: [] },
    missingEvidence: [],
  }));
  const merged = [...ledger.steps, ...normalized];
  validatePlan(merged, Object.keys(ledger.dataSources));
  ledger.steps = merged;
  ledger.version += 1;
  ledger.updatedAt = new Date().toISOString();
  return ledger;
}

function getStep(ledger, stepId) {
  const step = ledger.steps.find((s) => s.id === stepId);
  if (!step) throw new LedgerError("STEP_NOT_FOUND", `Step ${stepId} not found`);
  return step;
}

export function startBlocker(ledger, step) {
  for (const key of step.consumes) {
    if (!(key in ledger.data)) {
      return `missing consumed data "${key}"`;
    }
  }
  const idx = ledger.steps.indexOf(step);
  if (!step.reversible) {
    const openReversible = ledger.steps
      .slice(0, idx)
      .filter((s) => s.reversible && !TERMINAL.has(s.status) && s.consumes.some((k) => step.consumes.includes(k)));
    if (openReversible.length > 0) {
      return `waiting for earlier reversible steps: ${openReversible.map((s) => s.id).join(", ")}`;
    }
  }
  for (let i = idx - 1; i >= 0; i--) {
    const prev = ledger.steps[i];
    if (!prev.reversible && prev.consumes.some((k) => step.consumes.includes(k))) {
      if (prev.status !== "passed" && prev.status !== "passed_partial") {
        return `waiting for earlier irreversible step ${prev.id} (${prev.status})`;
      }
      break;
    }
  }
  return null;
}

export function startStep(ledger, stepId) {
  const step = getStep(ledger, stepId);
  if (step.status !== "pending") {
    throw new LedgerError("INVALID_STATE", `Step ${stepId} is ${step.status}, not pending`);
  }
  const blocker = startBlocker(ledger, step);
  if (blocker) throw new LedgerError("STEP_BLOCKED", `Cannot start ${stepId}: ${blocker}`);
  step.status = "running";
  ledger.version += 1;
  ledger.updatedAt = new Date().toISOString();
  return step;
}

function propagateBlocks(ledger, failedStep) {
  const deadKeys = new Set(failedStep.produces);
  const failedIdx = ledger.steps.indexOf(failedStep);

  for (let i = failedIdx + 1; i < ledger.steps.length; i++) {
    const s = ledger.steps[i];
    if (TERMINAL.has(s.status)) continue;
    const missingFromDead = s.consumes.some((k) => deadKeys.has(k));
    const gatedByFailedIrreversible =
      !failedStep.reversible && s.consumes.some((k) => failedStep.consumes.includes(k));
    if (missingFromDead || gatedByFailedIrreversible) {
      s.status = "blocked";
      s.blockedBy = failedStep.id;
      for (const p of s.produces) deadKeys.add(p);
    }
  }
}

export function completeStep(ledger, stepId, { outcome, evidence = {}, outputs = {}, note } = {}) {
  const step = getStep(ledger, stepId);
  for (const layer of DEFAULT_EVIDENCE) {
    if (Array.isArray(evidence[layer])) {
      step.evidence[layer].push(...evidence[layer]);
    }
  }
  if (note) step.note = note;

  if (outcome === "passed") {
    for (const key of step.produces) {
      if (!(key in outputs)) {
        throw new LedgerError("MISSING_OUTPUT", `Step ${stepId} must provide output "${key}"`);
      }
      ledger.data[key] = outputs[key];
      ledger.dataSources[key] = stepId;
    }
    const missing = step.requiredEvidence.filter((layer) => step.evidence[layer].length === 0);
    step.missingEvidence = missing;
    step.status = missing.length === 0 ? "passed" : "passed_partial";
  } else if (outcome === "failed" || outcome === "skipped") {
    step.status = outcome;
    propagateBlocks(ledger, step);
  } else {
    throw new LedgerError("INVALID_OUTCOME", `Unsupported outcome: ${outcome}`);
  }

  ledger.version += 1;
  ledger.updatedAt = new Date().toISOString();
  return step;
}

export function appendEvidence(ledger, stepId, evidence) {
  const step = getStep(ledger, stepId);
  for (const layer of DEFAULT_EVIDENCE) {
    if (Array.isArray(evidence[layer])) {
      step.evidence[layer].push(...evidence[layer]);
    }
  }
  if (step.status === "passed_partial") {
    const missing = step.requiredEvidence.filter((layer) => step.evidence[layer].length === 0);
    step.missingEvidence = missing;
    if (missing.length === 0) step.status = "passed";
  }
  ledger.version += 1;
  ledger.updatedAt = new Date().toISOString();
  return step;
}

export function summarize(ledger) {
  const counts = {
    pending: 0,
    running: 0,
    passed: 0,
    passed_partial: 0,
    failed: 0,
    blocked: 0,
    skipped: 0,
  };
  for (const s of ledger.steps) counts[s.status] += 1;
  const runnable = ledger.steps
    .filter((s) => s.status === "pending" && startBlocker(ledger, s) === null)
    .map((s) => s.id);
  const blocked = ledger.steps.filter((s) => s.status === "blocked").map((s) => ({ id: s.id, blockedBy: s.blockedBy }));
  return {
    counts,
    runnable,
    blocked,
    done: ledger.steps.length > 0 && ledger.steps.every((s) => TERMINAL.has(s.status)),
  };
}
