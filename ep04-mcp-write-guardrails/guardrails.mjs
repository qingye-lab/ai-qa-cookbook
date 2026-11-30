import { createHash, randomBytes } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export class GuardError extends Error {
  constructor(code, message, details = undefined) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/**
 * 1. 白名单 + 域名段级生产环境硬拦截（prod / www / live）+ 同源相对路径校验
 */
export function assertOriginAllowed(cfg, rawOrigin, mode) {
  const origin = new URL(rawOrigin).origin;
  const entry = cfg.origins[origin];
  if (!entry) {
    throw new GuardError("HOST_NOT_ALLOWED", `${origin} is not in allowlist`);
  }
  if (mode === "write") {
    if (entry.access !== "write") {
      throw new GuardError("WRITE_NOT_ALLOWED", `${origin} is read-only`);
    }
    const labels = new URL(origin).hostname.toLowerCase().split(/[.-]/);
    const deny = cfg.denyWritePatterns ?? ["prod", "www", "live"];
    const hit = deny.find((p) => labels.includes(p.toLowerCase()));
    if (hit) {
      throw new GuardError("WRITE_NOT_ALLOWED", `${origin} matched production guard "${hit}"`);
    }
  }
  return { origin, entry };
}

export function assertRelativePath(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new GuardError("PATH_NOT_RELATIVE", `Path must be relative: ${path}`);
  }
  const probe = new URL(path, "http://guard.invalid");
  if (probe.origin !== "http://guard.invalid") {
    throw new GuardError("PATH_NOT_RELATIVE", `Path resolves to another origin: ${path}`);
  }
  return probe.pathname + probe.search;
}

/**
 * 2. 两段式提交令牌：单次有效、TTL 过期、绑定 tool + payload 哈希（防参数漂移）
 */
export class ConfirmRegistry {
  constructor(ttlMs = 10 * 60 * 1000) {
    this.ttlMs = ttlMs;
    this.tokens = new Map();
  }

  _hash(tool, payload) {
    return createHash("sha256").update(JSON.stringify({ tool, payload })).digest("hex");
  }

  issue(tool, payload) {
    const token = randomBytes(16).toString("hex");
    const expiresAt = Date.now() + this.ttlMs;
    this.tokens.set(token, { hash: this._hash(tool, payload), expiresAt });
    return { confirmToken: token, expiresAt: new Date(expiresAt).toISOString() };
  }

  redeem(tool, payload, token) {
    if (!token) throw new GuardError("CONFIRM_REQUIRED", "confirmToken is required for commit");
    const rec = this.tokens.get(token);
    if (!rec) throw new GuardError("CONFIRM_INVALID", "unknown or already used confirmToken");
    this.tokens.delete(token);
    if (Date.now() > rec.expiresAt) throw new GuardError("CONFIRM_INVALID", "confirmToken expired");
    if (rec.hash !== this._hash(tool, payload)) {
      throw new GuardError("CONFIRM_INVALID", "payload changed between preview and commit");
    }
  }
}

/**
 * 3. 字段差异比对（用于 preview 变更预览 与 commit 写后回读校验）
 */
export function diffFields(expected, actual) {
  const diffs = [];
  for (const [field, exp] of Object.entries(expected)) {
    const act = actual[field];
    if (JSON.stringify(exp) !== JSON.stringify(act)) {
      diffs.push({ field, expected: exp, actual: act });
    }
  }
  return diffs;
}

/**
 * 4. 统一脱敏：敏感键名 + 常见令牌 + 带 ISO 7064 校验位的中国大陆 18 位身份证号
 *    校验位检查可避免把内嵌日期的 18 位业务单号（如 202611260000010001）误抹掉。
 */
const SENSITIVE_KEY_RE = /^(authorization|cookie|token|secret|password|api[_-]?key|private[_-]?token)$/i;
const ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const ID_CHECK = ["1", "0", "X", "9", "8", "7", "6", "5", "4", "3", "2"];
const VALID_PROVINCE_CODES = new Set([
  "11", "12", "13", "14", "15",
  "21", "22", "23",
  "31", "32", "33", "34", "35", "36", "37",
  "41", "42", "43", "44", "45", "46",
  "50", "51", "52", "53", "54",
  "61", "62", "63", "64", "65",
  "71", "81", "82",
]);

export function isValidCnIdCard(s) {
  if (!/^[1-9]\d{5}(19|20)\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\d{3}[\dXx]$/.test(s)) return false;
  if (!VALID_PROVINCE_CODES.has(s.slice(0, 2))) return false;
  const year = Number(s.slice(6, 10));
  const month = Number(s.slice(10, 12));
  const day = Number(s.slice(12, 14));
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day ||
    dt.getTime() > Date.now()
  ) {
    return false;
  }
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(s[i]) * ID_WEIGHTS[i];
  return ID_CHECK[sum % 11] === s[17].toUpperCase();
}

export function redactValue(value) {
  if (typeof value === "string") {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [REDACTED]")
      .replace(/\b1[3-9]\d{9}\b/g, "[PHONE]")
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[EMAIL]")
      .replace(/\b\d{17}[\dXx]\b/g, (m) => (isValidCnIdCard(m) ? "[ID_CARD]" : m));
  }
  if (Array.isArray(value)) return value.map(redactValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY_RE.test(k) ? "[REDACTED]" : redactValue(v);
    }
    return out;
  }
  return value;
}

/**
 * 5. 批量写部分失败报告：绝不吞掉已落库项，返回 { applied, failedAt, notAttempted }
 */
export async function applyEach(items, labelFn, fn) {
  const applied = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    try {
      await fn(item);
      applied.push(labelFn(item));
    } catch (err) {
      if (applied.length === 0) throw err;
      throw new GuardError(
        err instanceof GuardError ? err.code : "UPSTREAM_ERROR",
        `Batch partially applied (${applied.length}/${items.length}): ${err.message}`,
        {
          partial: {
            applied,
            failedAt: labelFn(item),
            notAttempted: items.slice(i + 1).map(labelFn),
          },
        },
      );
    }
  }
}

/**
 * 6. 共享写流程：白名单 -> preview/commit -> 写后回读校验 -> 脱敏审计 JSONL
 */
export async function runWrite(ctx, op, args) {
  assertOriginAllowed(ctx.cfg, op.origin, "write");
  const tokenPayload = { origin: op.origin, payload: op.payload };

  if (args.mode === "preview") {
    const current = await op.readCurrent();
    const changes = diffFields(op.expected, current).map((d) => ({
      field: d.field,
      from: d.actual,
      to: d.expected,
    }));
    if (changes.length === 0) {
      return { ok: true, mode: "preview", noop: true, changes };
    }
    const issued = ctx.confirm.issue(op.tool, tokenPayload);
    return { ok: true, mode: "preview", noop: false, changes, ...issued };
  }

  if (args.mode !== "commit") {
    throw new GuardError("INVALID_ARGUMENT", 'mode must be "preview" or "commit"');
  }

  ctx.confirm.redeem(op.tool, tokenPayload, args.confirmToken);
  const before = await op.readCurrent();
  await op.apply();
  const after = await op.readBack();
  const mismatches = diffFields(op.expected, after);
  const outcome = mismatches.length === 0 ? "verified" : "verify_failed";

  if (ctx.auditFile) {
    await mkdir(dirname(ctx.auditFile), { recursive: true });
    const line = JSON.stringify(
      redactValue({
        at: new Date().toISOString(),
        tool: op.tool,
        origin: op.origin,
        before,
        expected: op.expected,
        after,
        outcome,
      }),
    );
    await appendFile(ctx.auditFile, `${line}\n`, "utf8");
  }

  if (mismatches.length > 0) {
    throw new GuardError("VERIFY_FAILED", "Read-back did not match expected fields", { mismatches });
  }
  return { ok: true, mode: "commit", verified: true, after };
}
