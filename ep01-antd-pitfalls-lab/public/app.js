const tbody = document.getElementById("orders-tbody");
const toastRoot = document.getElementById("toast-root");
const viewIndicator = document.getElementById("view-indicator");

const STATUS_LABEL = {
  draft: "草稿",
  pending_approval: "审批中",
  approved: "已通过",
};

// 陷阱 4：3 秒自动销毁的 Toast
function showToast(text) {
  const notice = document.createElement("div");
  notice.className = "ant-message-notice";
  notice.textContent = text;
  toastRoot.appendChild(notice);
  setTimeout(() => notice.remove(), 3000);
}

async function fetchOrders() {
  const res = await fetch("/api/orders");
  const { items } = await res.json();
  // 保留首行 .ant-table-measure-row（陷阱 1）
  const measureRow = tbody.querySelector(".ant-table-measure-row");
  tbody.innerHTML = "";
  tbody.appendChild(measureRow);

  for (const order of items) {
    const tr = document.createElement("tr");
    tr.className = "ant-table-row";
    tr.dataset.rowKey = order.id;
    tr.innerHTML = `
      <td>${order.id}</td>
      <td>${order.customer}</td>
      <td>${order.warehouse}</td>
      <td>¥${order.amount}</td>
      <td>${STATUS_LABEL[order.status] ?? order.status}</td>
      <td>
        ${
          order.status === "draft"
            ? `<button class="ant-btn btn-edit" data-id="${order.id}" type="button">编辑</button>
               <button class="ant-btn ant-btn-primary btn-submit" data-id="${order.id}" type="button">提交审批</button>`
            : `<span style="color:#8c8c8c">只读</span>`
        }
      </td>
    `;
    tbody.appendChild(tr);
  }
}

// 陷阱 2 & 陷阱 3 & 陷阱 6：关闭后保留旧 Modal DOM 和旧 Dropdown DOM；编辑态不改 URL
function openOrderModal(existingOrder = null) {
  viewIndicator.textContent = existingOrder
    ? `当前视图：编辑草稿 ${existingOrder.id}（URL 仍为 /）`
    : "当前视图：新建订单弹窗（URL 仍为 /）";

  const root = document.createElement("div");
  root.className = "ant-modal-root";
  root.innerHTML = `
    <div class="ant-modal-wrap">
      <div class="ant-modal-content" role="dialog" aria-label="${existingOrder ? "编辑订单" : "新建订单"}">
        <h3>${existingOrder ? `编辑订单 ${existingOrder.id}` : "新建订单"}</h3>
        <div class="form-field">
          <label>客户名称</label>
          <input name="customer" value="${existingOrder?.customer ?? ""}" placeholder="输入客户名称" />
        </div>
        <div class="form-field">
          <label>发货仓库（异步加载，含 1024 / 11024 子串陷阱）</label>
          <input name="warehouse" value="${existingOrder?.warehouse ?? ""}" placeholder="点击或输入编码搜索，如 1024" autocomplete="off" />
        </div>
        <div class="form-field">
          <label>金额</label>
          <input name="amount" type="number" value="${existingOrder?.amount ?? 1000}" />
        </div>
        <div class="modal-footer">
          <button class="ant-btn btn-cancel" type="button">取消</button>
          <button class="ant-btn ant-btn-primary btn-save" type="button">保存</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(root);

  const whInput = root.querySelector('input[name="warehouse"]');
  let currentDropdown = null;

  function hideDropdown() {
    if (currentDropdown) currentDropdown.classList.add("ant-select-dropdown-hidden");
  }

  async function openWarehouseDropdown() {
    hideDropdown();
    // 陷阱 3：每次打开追加新下拉面板，关闭只加 hidden 类，不销毁旧节点
    const dropdown = document.createElement("div");
    dropdown.className = "ant-select-dropdown";
    const rect = whInput.getBoundingClientRect();
    dropdown.style.left = `${rect.left}px`;
    dropdown.style.top = `${rect.bottom + 4}px`;
    dropdown.innerHTML = `<div class="ant-select-item-option">加载中…</div>`;
    document.body.appendChild(dropdown);
    currentDropdown = dropdown;

    const res = await fetch(`/api/warehouses?q=${encodeURIComponent(whInput.value.trim())}`);
    const { items } = await res.json();
    dropdown.innerHTML = items
      .map((w) => `<div class="ant-select-item-option" data-code="${w.code}">${w.name}</div>`)
      .join("");
    dropdown.querySelectorAll(".ant-select-item-option").forEach((opt) => {
      opt.addEventListener("click", () => {
        whInput.value = opt.textContent;
        hideDropdown();
      });
    });
  }

  whInput.addEventListener("focus", openWarehouseDropdown);
  whInput.addEventListener("input", openWarehouseDropdown);

  function closeModal() {
    hideDropdown();
    // 陷阱 2：仅隐藏，不从 DOM 移除
    root.classList.add("hidden");
    viewIndicator.textContent = "当前视图：列表态（URL 不会随编辑弹窗变化）";
  }

  root.querySelector(".btn-cancel").addEventListener("click", closeModal);
  root.querySelector(".btn-save").addEventListener("click", async () => {
    const payload = {
      customer: root.querySelector('input[name="customer"]').value.trim(),
      warehouse: whInput.value.trim(),
      amount: Number(root.querySelector('input[name="amount"]').value),
    };
    const url = existingOrder ? `/api/orders/${existingOrder.id}` : "/api/orders";
    const method = existingOrder ? "PUT" : "POST";
    const res = await fetch(url, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const err = await res.json();
      showToast(`保存失败：${err.error}`);
      return;
    }
    showToast(existingOrder ? `订单 ${existingOrder.id} 已更新` : "订单创建成功");
    closeModal();
    await fetchOrders();
  });
}

tbody.addEventListener("click", async (e) => {
  const editBtn = e.target.closest(".btn-edit");
  if (editBtn) {
    const res = await fetch(`/api/orders/${editBtn.dataset.id}`);
    const { item } = await res.json();
    openOrderModal(item);
    return;
  }

  // 陷阱 5：提交审批后按钮短暂 disabled（1.5s），且后端前 2 次返回 409 防重锁
  const submitBtn = e.target.closest(".btn-submit");
  if (submitBtn) {
    submitBtn.disabled = true;
    try {
      const res = await fetch(`/api/orders/${submitBtn.dataset.id}/submit`, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        showToast(`提交受阻 (${res.status})：${data.error}`);
      } else {
        showToast(`订单 ${submitBtn.dataset.id} 已进入审批`);
        await fetchOrders();
      }
    } finally {
      setTimeout(() => {
        submitBtn.disabled = false;
      }, 1500);
    }
  }
});

document.getElementById("btn-create").addEventListener("click", () => openOrderModal(null));
document.getElementById("btn-refresh").addEventListener("click", fetchOrders);

fetchOrders();
