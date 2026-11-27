/**
 * AntD / 企业后台 UI 自动化通用避坑 Helper（可直接复制到 Playwright 项目中使用）
 */

/**
 * 陷阱 1：过滤 AntD 隐藏测量行（.ant-table-measure-row），只返回真实业务数据行。
 */
export function getRealTableRows(page, tableSelector = ".ant-table") {
  return page.locator(`${tableSelector} tbody tr.ant-table-row[data-row-key]`);
}

/**
 * 陷阱 2：AntD 关闭后的 Modal 仍残留在 DOM 中，必须限定当前可见的最后一个弹窗。
 * （真实 AntD 隐藏 .ant-modal-wrap，演示页隐藏 .ant-modal-root，:visible 对两者都生效）
 */
export function getVisibleModal(page) {
  return page.locator(".ant-modal-content:visible").last();
}

/**
 * 陷阱 3：精确匹配异步下拉选项，禁止模糊包含匹配（避免 1024 误命中 11024）。
 */
export async function selectAntdOptionExact(page, expectedText) {
  const dropdown = page.locator(".ant-select-dropdown:not(.ant-select-dropdown-hidden)").last();
  await dropdown.waitFor({ state: "visible" });
  const option = dropdown.locator(".ant-select-item-option").filter({
    hasText: new RegExp(`^${escapeRegExp(expectedText)}$`),
  });
  await option.first().waitFor({ state: "visible" });
  await option.first().click();
}

/**
 * 陷阱 4：页面初始化时注入 MutationObserver，持久录制 3 秒自动销毁的 Toast。
 */
export async function installToastRecorder(page) {
  await page.addInitScript(() => {
    window.__capturedToasts = [];
    const record = (node) => {
      if (node.nodeType !== 1) return;
      if (node.classList?.contains("ant-message-notice")) {
        window.__capturedToasts.push({ text: node.textContent?.trim() ?? "", at: Date.now() });
      }
      node.querySelectorAll?.(".ant-message-notice").forEach((el) => {
        window.__capturedToasts.push({ text: el.textContent?.trim() ?? "", at: Date.now() });
      });
    };
    const observer = new MutationObserver((mutations) => {
      for (const m of mutations) m.addedNodes.forEach(record);
    });
    window.addEventListener("DOMContentLoaded", () => {
      observer.observe(document.body, { childList: true, subtree: true });
    });
  });
}

async function parseJsonSafe(res) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text };
  }
}

/**
 * 陷阱 5：对带防重锁（HTTP 409）的接口做有上限退避重试；重试前先回读状态，确认未已成功。
 */
export async function submitWithRetry409(baseUrl, orderId, options = {}) {
  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 100;
  const fetchImpl = options.fetchImpl ?? fetch;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetchImpl(`${baseUrl}/api/orders/${encodeURIComponent(orderId)}/submit`, {
      method: "POST",
    });
    const body = await parseJsonSafe(res);
    if (res.ok) return { ok: true, attempt, body };
    if (res.status !== 409 || attempt === maxAttempts) {
      return { ok: false, status: res.status, attempt, body };
    }
    // 重试前先回读状态，防止前一次请求实际已落库
    const check = await fetchImpl(`${baseUrl}/api/orders/${encodeURIComponent(orderId)}`);
    const current = await parseJsonSafe(check);
    if (current.item?.status === "pending_approval") {
      return { ok: true, attempt, body: current };
    }
    await new Promise((r) => setTimeout(r, baseDelayMs * attempt));
  }
  return { ok: false, attempt: maxAttempts, body: { error: "exhausted" } };
}

/**
 * 陷阱 6：精确边界正则匹配工号/编码，避免 "1024" 误匹配 "11024"。
 */
export function matchCodeExact(optionsList, targetCode) {
  const re = new RegExp(`(?:^|\\D)${escapeRegExp(targetCode)}(?:\\D|$)`);
  const hits = optionsList.filter((item) => re.test(item));
  if (hits.length !== 1) {
    throw new Error(`Expected exactly 1 match for code "${targetCode}", got ${hits.length}: ${JSON.stringify(hits)}`);
  }
  return hits[0];
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
