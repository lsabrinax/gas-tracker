import { CITY_PRESETS, getPresetById } from './presets.js';
import {
  buildTierSchedule,
  calculateUsageRecord,
  formatDateOffset,
  getTierStatusByYtdCost,
  replayRecords,
  round2,
} from './engine.js';
import { parseGasBalanceFromOCR } from './ocr-parser.js';
import {
  clearState,
  createDefaultState,
  exportRecordsAsCsv,
  exportStateAsJson,
  loadState,
  parseImportedJson,
  saveState,
} from './storage.js';
import { renderTrendChart } from './chart.js';

let state = loadState();
let currentTab = 'dashboard';
let chartMetric = 'gas';
let selectedChartRecordId = null;
let currentRecordSource = 'manual';
let draftPresetId = state.config.presetId;
let draftExtraPersonRule = state.config.extraPersonRule;
let draftTiersMeta = state.config.tiers.map((t) => ({ name: t.name }));

const $ = (id) => document.getElementById(id);

function showToast(msg, duration = 2600) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => {
    el.classList.add('hidden');
  }, duration);
}

function getSchedule() {
  return buildTierSchedule(state.config.tiers, {
    householdSize: state.config.householdSize,
    extraPersonRule: state.config.extraPersonRule,
  });
}

function getComputedSnapshot() {
  const schedule = getSchedule();
  const replayed = replayRecords(state.initial, state.entries, schedule);
  const tierStatus = getTierStatusByYtdCost(replayed.latestYtdCost, schedule);
  return {
    schedule,
    ...replayed,
    tierStatus,
  };
}

function renderTierTableHtml(schedule) {
  const rows = schedule
    .map((t) => {
      const gasRange =
        t.gasEnd === Infinity
          ? `> ${t.gasStart} m³`
          : `${t.gasStart} ~ ${t.gasEnd} m³`;
      const costRange =
        t.costEnd === Infinity
          ? `> ¥${t.costStart.toFixed(2)}`
          : `¥${t.costStart.toFixed(2)} ~ ¥${t.costEnd.toFixed(2)}`;
      return `
        <tr>
          <td><strong>${t.name}</strong></td>
          <td>${gasRange}</td>
          <td>¥${t.price.toFixed(2)}</td>
          <td>${costRange}</td>
        </tr>
      `;
    })
    .join('');
  return `
    <table class="tier-summary-table">
      <thead>
        <tr>
          <th>档位</th>
          <th>年气量区间</th>
          <th>单价</th>
          <th>年累计花费区间</th>
        </tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>
  `;
}

function populatePresetSelect(selectEl, selectedId) {
  selectEl.innerHTML = CITY_PRESETS.map(
    (p) =>
      `<option value="${p.id}" ${p.id === selectedId ? 'selected' : ''}>${p.label}</option>`,
  ).join('');
}

/* ==================== 首次引导逻辑 ==================== */
function renderOnboarding() {
  $('onboarding-view').classList.remove('hidden');
  $('main-views').classList.add('hidden');
  $('bottom-nav').classList.add('hidden');

  const presetSelect = $('ob-preset');
  populatePresetSelect(presetSelect, state.config.presetId);
  $('ob-household').value = String(state.config.householdSize || 4);
  $('ob-date').value = state.initial.initialDate || formatDateOffset(new Date(), -1);
  updateOnboardingPreview();
}

function updateOnboardingPreview() {
  const preset = getPresetById($('ob-preset').value);
  $('ob-preset-note').textContent = preset.note || '';
  const hasExtraRule = Boolean(preset.extraPersonRule);
  $('ob-household-wrap').classList.toggle('hidden', !hasExtraRule);

  const householdSize = Number($('ob-household').value || 4);
  const schedule = buildTierSchedule(preset.tiers, {
    householdSize,
    extraPersonRule: preset.extraPersonRule,
  });
  $('ob-tier-preview').innerHTML = renderTierTableHtml(schedule);

  // 快捷填入“今年累计花费”参考按钮（方便不确定精确数字的用户）
  const chipsEl = $('ob-ytd-chips');
  const c1 = schedule[0]?.costEnd;
  const c2 = schedule[1]?.costEnd;
  const chips = [
    { label: '刚开始用（¥0）', val: 0 },
    ...(Number.isFinite(c1) ? [{ label: `一档中段（¥${Math.round(c1 * 0.5)}）`, val: Math.round(c1 * 0.5) }] : []),
    ...(Number.isFinite(c1) ? [{ label: `刚进二档（¥${Math.round(c1 + 50)}）`, val: Math.round(c1 + 50) }] : []),
    ...(Number.isFinite(c2) ? [{ label: `二档中段（¥${Math.round((c1 + c2) * 0.5)}）`, val: Math.round((c1 + c2) * 0.5) }] : []),
  ];
  chipsEl.innerHTML = chips
    .map(
      (c) =>
        `<button type="button" class="chip" data-ob-ytd="${c.val}">${c.label}</button>`,
    )
    .join('');
  chipsEl.querySelectorAll('[data-ob-ytd]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('ob-ytd-cost').value = btn.getAttribute('data-ob-ytd');
    });
  });
}

function handleOnboardingSubmit() {
  const balanceVal = Number($('ob-balance').value);
  const ytdVal = Number($('ob-ytd-cost').value || 0);
  const initDate = $('ob-date').value || formatDateOffset(new Date(), -1);

  if (!Number.isFinite(balanceVal) || $('ob-balance').value.trim() === '') {
    showToast('请先输入当前燃气账户余额');
    return;
  }
  if (!Number.isFinite(ytdVal) || ytdVal < 0) {
    showToast('今年累计燃气花费不能为负数');
    return;
  }

  const preset = getPresetById($('ob-preset').value);
  state.initialized = true;
  state.config = {
    ...state.config,
    presetId: preset.id,
    cityName: preset.city,
    householdSize: Number($('ob-household').value || 4),
    extraPersonRule: preset.extraPersonRule,
    tiers: preset.tiers.map((t) => ({ ...t })),
  };
  state.initial = {
    initialBalance: round2(balanceVal),
    initialYtdCost: round2(ytdVal),
    initialDate: initDate,
  };
  saveState(state);
  showToast('初始化完成，开始每日用气追踪！');
  renderApp();
}

/* ==================== 主界面渲染 ==================== */
function switchTab(tab) {
  currentTab = tab;
  ['dashboard', 'history', 'settings'].forEach((name) => {
    $(`view-${name}`).classList.toggle('hidden', name !== tab);
  });
  document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tab);
  });
  if (tab === 'settings') {
    renderSettings();
  }
}

function renderDashboard(snap) {
  const { schedule, records, latestBalance, latestYtdCost, tierStatus } = snap;
  const lastRec = records.length > 0 ? records[records.length - 1] : null;

  $('topbar-sub').textContent = `${state.config.cityName} · 数据仅存本地`;
  $('topbar-tier-badge').textContent = `${tierStatus.tierName} ¥${tierStatus.currentPrice.toFixed(2)}`;
  $('hero-price-label').textContent = `${tierStatus.tierName} · ¥${tierStatus.currentPrice.toFixed(2)}/m³`;
  $('hero-balance').textContent = `¥${latestBalance.toFixed(2)}`;
  $('hero-ytd-cost').textContent = `¥${latestYtdCost.toFixed(2)}`;

  if (lastRec) {
    $('hero-date-label').textContent =
      lastRec.spanDays > 1
        ? `${lastRec.usageDate}（近${lastRec.spanDays}天日均）`
        : `${lastRec.usageDate} 用气概览`;
    $('hero-gas').textContent = lastRec.dailyAvgGas.toFixed(2);
    $('hero-cost').textContent = lastRec.dailyAvgCost.toFixed(2);
  } else {
    $('hero-date-label').textContent = '已完成初始化 · 等待首次日采集';
    $('hero-gas').textContent = '--';
    $('hero-cost').textContent = '--';
  }

  // 年度阶梯进度条
  $('tier-card-badge').textContent = tierStatus.tierName;
  const secondThreshold =
    schedule.length >= 2 && Number.isFinite(schedule[1].costEnd)
      ? schedule[1].costEnd
      : schedule[0].costEnd;
  const barMax = Number.isFinite(secondThreshold)
    ? secondThreshold * 1.15
    : Math.max(latestYtdCost, 1000);
  const percent = Math.min(100, Math.max(2, (latestYtdCost / barMax) * 100));
  $('tier-progress-fill').style.width = `${percent.toFixed(1)}%`;

  const c1 = schedule[0]?.costEnd;
  const c2 = schedule[1]?.costEnd;
  $('tier-card-sub').textContent = `当前累计花费 ¥${latestYtdCost.toFixed(2)}（折合约 ${tierStatus.estimatedYtdGas.toFixed(1)} m³）`;
  $('tier-legend').innerHTML = `
    <span>¥0</span>
    ${Number.isFinite(c1) ? `<span>一档顶 ¥${c1.toFixed(0)}</span>` : ''}
    ${Number.isFinite(c2) ? `<span>二档顶 ¥${c2.toFixed(0)}</span>` : ''}
    <span>三档</span>
  `;

  if (tierStatus.isHighestTier) {
    $('tier-tip').innerHTML = `已处于最高阶梯（<strong>${tierStatus.tierName} ¥${tierStatus.currentPrice.toFixed(2)}/m³</strong>），明年 1 月 1 日将自动重置为第一档。`;
  } else {
    const nextTier = schedule[tierStatus.tierIndex];
    $('tier-tip').innerHTML = `距离进入 <strong>${nextTier.name}（¥${nextTier.price.toFixed(2)}/m³）</strong> 还剩约 <strong>¥${tierStatus.remainingCostToNext.toFixed(2)}</strong>（约 <strong>${tierStatus.remainingGasToNext.toFixed(1)} m³</strong>）。`;
  }

  // 趋势图
  renderTrendChart($('trend-chart-container'), records, {
    metric: chartMetric,
    limit: 14,
    selectedId: selectedChartRecordId,
    onSelect: (id) => {
      selectedChartRecordId = id;
      renderDashboard(getComputedSnapshot());
    },
  });

  // 本月统计
  const nowMonth = formatDateOffset(new Date(), 0).slice(0, 7);
  const monthRecords = records.filter((r) => r.usageDate.startsWith(nowMonth));
  const monthGas = round2(monthRecords.reduce((s, r) => s + r.gasVolume, 0));
  const monthCost = round2(monthRecords.reduce((s, r) => s + r.cost, 0));
  const monthDays = monthRecords.reduce((s, r) => s + r.spanDays, 0);

  $('month-summary-title').textContent = `${nowMonth} 本月统计`;
  $('month-summary-days').textContent = `${monthDays} 天数据`;
  $('month-gas').textContent = monthGas.toFixed(2);
  $('month-cost').textContent = monthCost.toFixed(2);
  $('month-avg-gas').textContent =
    monthDays > 0 ? (monthGas / monthDays).toFixed(2) : '0.00';
  $('month-avg-cost').textContent =
    monthDays > 0 ? (monthCost / monthDays).toFixed(2) : '0.00';
}

function renderHistory(snap) {
  const listEl = $('history-list');
  const reversed = [...snap.records].reverse();
  $('history-count-sub').textContent = `共 ${reversed.length} 条记录`;

  if (reversed.length === 0) {
    listEl.innerHTML = `<div class="chart-empty">暂无历史采集记录</div>`;
    return;
  }

  listEl.innerHTML = reversed
    .map((r) => {
      const breakdownHtml =
        r.crossedTier && r.breakdown?.length > 1
          ? `<div class="record-breakdown">跨档明细：${r.breakdown
              .map(
                (b) =>
                  `${b.tierName} ¥${b.cost.toFixed(2)}（${b.gas.toFixed(2)}m³ @¥${b.price.toFixed(2)}）`,
              )
              .join(' + ')}</div>`
          : '';
      const warningHtml = r.warning
        ? `<div class="record-breakdown" style="background:#fef2f2;color:#991b1b;">⚠️ ${r.warning}</div>`
        : '';

      return `
        <div class="record-item">
          <div class="record-row-top">
            <div class="record-date">
              <span>${r.usageDate}</span>
              ${r.spanDays > 1 ? `<span class="tag tag-info">跨越${r.spanDays}天</span>` : ''}
              ${r.crossedTier ? `<span class="tag tag-warn">跨档</span>` : ''}
              ${r.yearReset ? `<span class="tag tag-info">跨年清零</span>` : ''}
              ${r.recharge > 0 ? `<span class="tag tag-green">充值 ¥${r.recharge.toFixed(0)}</span>` : ''}
              ${r.source === 'shortcut_ocr' ? `<span class="tag tag-info">OCR</span>` : ''}
            </div>
            <button type="button" class="btn btn-danger-soft btn-sm" data-delete-id="${r.id}">删除</button>
          </div>
          <div class="record-main">
            <div class="record-gas">${r.gasVolume.toFixed(2)} m³</div>
            <div class="record-cost">-¥${r.cost.toFixed(2)}</div>
          </div>
          <div class="record-meta">
            <span>余额 ¥${r.prevBalance.toFixed(2)} → ¥${r.currBalance.toFixed(2)}</span>
            <span>年累计 ¥${r.ytdCostAfter.toFixed(2)}（${r.tierNameAfter}）</span>
            ${r.spanDays > 1 ? `<span>日均 ${r.dailyAvgGas.toFixed(2)}m³ / ¥${r.dailyAvgCost.toFixed(2)}</span>` : ''}
            ${r.note ? `<span>备注：${r.note}</span>` : ''}
          </div>
          ${breakdownHtml}
          ${warningHtml}
        </div>
      `;
    })
    .join('');

  listEl.querySelectorAll('[data-delete-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-id');
      if (!window.confirm('删除后将自动重算后续记录的余额差与累计费用，确认删除吗？')) {
        return;
      }
      state.entries = state.entries.filter((e) => e.id !== id);
      saveState(state);
      showToast('已删除并重算历史记录');
      renderApp();
    });
  });
}

function renderSettings() {
  const baseUrl = `${window.location.origin}${window.location.pathname}`;
  const shortcutTemplate = `${baseUrl}?ocr=`;
  $('shortcut-url-box').textContent = `${shortcutTemplate}[URL编码后的文本]`;
  $('setting-autosave').checked = Boolean(state.config.autoSaveFromShortcut);

  draftPresetId = state.config.presetId;
  draftExtraPersonRule = state.config.extraPersonRule;
  draftTiersMeta = state.config.tiers.map((t) => ({ name: t.name }));

  populatePresetSelect($('set-preset'), draftPresetId);
  const preset = getPresetById(draftPresetId);
  $('set-preset-note').textContent = preset.note || '';
  $('set-city-name').value = state.config.cityName || preset.city;
  $('set-household').value = String(state.config.householdSize || 4);
  $('set-household-wrap').classList.toggle('hidden', !draftExtraPersonRule);

  renderTiersEditor(state.config.tiers);

  $('set-init-balance').value = String(state.initial.initialBalance);
  $('set-init-ytd').value = String(state.initial.initialYtdCost);
  $('set-init-date').value = state.initial.initialDate;
}

function updateTiersSummaryPreview(tiers) {
  try {
    const schedule = buildTierSchedule(tiers, {
      householdSize: Number($('set-household').value || state.config.householdSize || 4),
      extraPersonRule: draftExtraPersonRule,
    });
    $('set-tiers-summary').innerHTML = renderTierTableHtml(schedule);
  } catch (err) {
    $('set-tiers-summary').innerHTML = `<div class="field-hint" style="color:#ef4444">${err.message}</div>`;
  }
}

function renderTiersEditor(tiers) {
  draftTiersMeta = tiers.map((t, idx) => ({ name: t.name || `第${idx + 1}档` }));
  const editor = $('set-tiers-editor');
  editor.innerHTML = tiers
    .map((t, idx) => {
      const isLast = idx === tiers.length - 1;
      return `
        <div class="tier-edit-row">
          <span>${t.name || `第${idx + 1}档`}</span>
          <input
            type="number"
            inputmode="decimal"
            step="1"
            data-tier-upto="${idx}"
            value="${isLast ? '' : t.upTo}"
            placeholder="${isLast ? '无上限' : '上限 m³'}"
            ${isLast ? 'disabled' : ''}
          />
          <input
            type="number"
            inputmode="decimal"
            step="0.01"
            data-tier-price="${idx}"
            value="${t.price}"
            placeholder="单价 元/m³"
          />
        </div>
      `;
    })
    .join('');

  editor.querySelectorAll('input').forEach((input) => {
    input.addEventListener('input', () => {
      updateTiersSummaryPreview(readTiersFromEditor());
    });
  });

  updateTiersSummaryPreview(tiers);
}

function readTiersFromEditor() {
  const count = draftTiersMeta.length;
  const tiers = [];
  for (let i = 0; i < count; i += 1) {
    const isLast = i === count - 1;
    const upToInput = document.querySelector(`[data-tier-upto="${i}"]`);
    const priceInput = document.querySelector(`[data-tier-price="${i}"]`);
    tiers.push({
      name: draftTiersMeta[i]?.name || `第${i + 1}档`,
      upTo: isLast ? null : Number(upToInput.value),
      price: Number(priceInput.value),
    });
  }
  return tiers;
}

function renderApp() {
  if (!state.initialized) {
    renderOnboarding();
    return;
  }
  $('onboarding-view').classList.add('hidden');
  $('main-views').classList.remove('hidden');
  $('bottom-nav').classList.remove('hidden');

  const snap = getComputedSnapshot();
  renderDashboard(snap);
  renderHistory(snap);
  if (currentTab === 'settings') {
    renderSettings();
  }
}

/* ==================== 记账弹窗 & OCR 联动 ==================== */
function openRecordModal(options = {}) {
  const {
    balance = '',
    source = 'manual',
    showOcrPaste = false,
    ocrResult = null,
    usageDate = formatDateOffset(new Date(), -1),
  } = options;

  currentRecordSource = source;
  $('modal-title').textContent =
    source === 'shortcut_ocr' ? '快捷指令识别确认' : '记录今日余额';
  $('rec-balance').value = balance !== '' && balance !== null ? String(balance) : '';
  $('rec-date').value = usageDate;
  $('rec-recharge').value = '0';
  $('rec-note').value = '';

  $('modal-ocr-paste-wrap').classList.toggle('hidden', !showOcrPaste);
  $('modal-ocr-raw').value = '';

  const bannerEl = $('modal-ocr-banner');
  const candWrap = $('modal-ocr-candidates');
  const candChips = $('modal-candidate-chips');

  if (ocrResult) {
    bannerEl.classList.remove('hidden');
    bannerEl.classList.toggle('warn', ocrResult.confidence !== 'high');
    bannerEl.textContent =
      ocrResult.balance !== null
        ? `识别成功（${ocrResult.matchedRule}）：¥${ocrResult.balance.toFixed(2)}`
        : `未自动定位余额（${ocrResult.matchedRule}），请在下方选择或手动输入`;

    if (ocrResult.candidates && ocrResult.candidates.length > 0) {
      candWrap.classList.remove('hidden');
      candChips.innerHTML = ocrResult.candidates
        .map(
          (val) =>
            `<button type="button" class="chip" data-pick-bal="${val}">¥${val.toFixed(2)}</button>`,
        )
        .join('');
      candChips.querySelectorAll('[data-pick-bal]').forEach((btn) => {
        btn.addEventListener('click', () => {
          $('rec-balance').value = btn.getAttribute('data-pick-bal');
          updateRecordPreview();
        });
      });
    } else {
      candWrap.classList.add('hidden');
    }
  } else {
    bannerEl.classList.add('hidden');
    candWrap.classList.add('hidden');
  }

  $('record-modal').classList.remove('hidden');
  updateRecordPreview();
}

function closeRecordModal() {
  $('record-modal').classList.add('hidden');
}

function updateRecordPreview() {
  const previewEl = $('rec-preview');
  const balStr = $('rec-balance').value.trim();
  if (!balStr) {
    previewEl.classList.add('hidden');
    return;
  }

  const currBalance = Number(balStr);
  const recharge = Number($('rec-recharge').value || 0);
  const usageDate = $('rec-date').value || formatDateOffset(new Date(), -1);
  if (!Number.isFinite(currBalance)) {
    previewEl.classList.add('hidden');
    return;
  }

  const snap = getComputedSnapshot();
  const res = calculateUsageRecord({
    prevBalance: snap.latestBalance,
    currBalance,
    recharge,
    prevYtdCost: snap.latestYtdCost,
    prevUsageDate: snap.latestUsageDate,
    usageDate,
    schedule: snap.schedule,
  });

  previewEl.classList.remove('hidden');
  if (!res.ok) {
    previewEl.classList.add('error');
    previewEl.innerHTML = `
      <strong>检测到余额增加</strong>
      <div style="margin-top:4px">${res.error}。请点击下方快捷金额或手动输入充值金额。</div>
    `;
    return;
  }

  previewEl.classList.remove('error');
  const crossNote = res.crossedTier
    ? `<div style="margin-top:6px;color:#b45309;">⚡ 本次跨越阶梯：${res.breakdown
        .map((b) => `${b.tierName} ${b.gas.toFixed(2)}m³`)
        .join(' + ')}</div>`
    : '';
  const spanNote =
    res.spanDays > 1
      ? `<div style="margin-top:4px;color:#0369a1;">📅 距上次记录间隔 ${res.spanDays} 天，日均 ${res.dailyAvgGas.toFixed(2)} m³ / ¥${res.dailyAvgCost.toFixed(2)}</div>`
      : '';
  const yearNote = res.yearReset
    ? `<div style="margin-top:4px;color:#047857;">🎉 已进入新自然年，年度累计花费已自动清零重计</div>`
    : '';

  previewEl.innerHTML = `
    <div><strong>预计记账结果</strong>（上次余额 ¥${snap.latestBalance.toFixed(2)}）</div>
    <div class="preview-grid">
      <div>用气量：<div class="preview-big">${res.gasVolume.toFixed(2)} m³</div></div>
      <div>花费：<div class="preview-big">¥${res.cost.toFixed(2)}</div></div>
    </div>
    <div style="margin-top:6px;color:#6b7280">更新后年累计花费：¥${res.ytdCostAfter.toFixed(2)}（${res.tierNameAfter}）</div>
    ${crossNote}
    ${spanNote}
    ${yearNote}
  `;
}

function saveNewRecord({ currBalance, recharge, usageDate, note, source }) {
  const snap = getComputedSnapshot();
  const check = calculateUsageRecord({
    prevBalance: snap.latestBalance,
    currBalance,
    recharge,
    prevYtdCost: snap.latestYtdCost,
    prevUsageDate: snap.latestUsageDate,
    usageDate,
    schedule: snap.schedule,
  });
  if (!check.ok) {
    showToast(check.error, 3200);
    return null;
  }

  const newEntry = {
    id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    usageDate,
    currBalance: round2(currBalance),
    recharge: round2(recharge),
    note: (note || '').trim(),
    source,
    createdAt: new Date().toISOString(),
  };

  // 若同一天已有记录，询问覆盖或保留
  const sameDayIdx = state.entries.findIndex((e) => e.usageDate === usageDate);
  if (sameDayIdx !== -1) {
    state.entries[sameDayIdx] = newEntry;
  } else {
    state.entries.push(newEntry);
  }
  saveState(state);
  selectedChartRecordId = newEntry.id;
  return check;
}

/**
 * 处理来自 iOS 快捷指令的 URL 查询参数：
 * - ?ocr=<URL编码后的识别文本>
 * - ?balance=118.26
 * - &autosave=1（可选，高置信度且无充值异常时直接入账）
 */
function handleIncomingShortcutParams() {
  const params = new URLSearchParams(window.location.search);
  const ocrText = params.get('ocr');
  const balanceParam = params.get('balance');
  const autoSaveParam = params.get('autosave') === '1';

  if (!ocrText && !balanceParam) return;

  // 立即清除地址栏参数，避免刷新重复触发
  window.history.replaceState({}, document.title, window.location.pathname);

  let parsed = null;
  let balance = null;

  if (ocrText) {
    parsed = parseGasBalanceFromOCR(ocrText);
    balance = parsed.balance;
  } else if (balanceParam) {
    const num = Number(balanceParam);
    if (Number.isFinite(num)) {
      balance = round2(num);
      parsed = {
        balance,
        confidence: 'high',
        matchedRule: '快捷指令直接传入余额',
        candidates: [balance],
        cityHint: null,
      };
    }
  }

  if (!state.initialized) {
    if (balance !== null) {
      $('ob-balance').value = String(balance);
      showToast(`已从快捷指令填入当前余额 ¥${balance.toFixed(2)}，请补全今年累计花费完成初始化`, 3800);
    }
    return;
  }

  const shouldAutoSave =
    (state.config.autoSaveFromShortcut || autoSaveParam) &&
    parsed &&
    parsed.confidence === 'high' &&
    balance !== null;

  if (shouldAutoSave) {
    const usageDate = formatDateOffset(new Date(), -1);
    const snap = getComputedSnapshot();
    const res = calculateUsageRecord({
      prevBalance: snap.latestBalance,
      currBalance: balance,
      recharge: 0,
      prevYtdCost: snap.latestYtdCost,
      prevUsageDate: snap.latestUsageDate,
      usageDate,
      schedule: snap.schedule,
    });
    // 只有未检测到充值且单日花费在合理范围（<= 150元）才静默自动保存，否则弹窗给用户确认
    if (res.ok && res.cost <= 150) {
      saveNewRecord({
        currBalance: balance,
        recharge: 0,
        usageDate,
        note: '',
        source: 'shortcut_ocr',
      });
      renderApp();
      showToast(
        `已自动记账：昨日用气 ${res.gasVolume.toFixed(2)}m³，花费 ¥${res.cost.toFixed(2)}`,
        4000,
      );
      return;
    }
  }

  openRecordModal({
    balance: balance !== null ? balance : '',
    source: 'shortcut_ocr',
    ocrResult: parsed,
  });
}

function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ==================== 事件绑定 ==================== */
function bindEvents() {
  $('ob-preset').addEventListener('change', updateOnboardingPreview);
  $('ob-household').addEventListener('input', updateOnboardingPreview);
  $('ob-submit-btn').addEventListener('click', handleOnboardingSubmit);

  document.querySelectorAll('#bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
  });

  $('chart-metric-switch').querySelectorAll('button').forEach((btn) => {
    btn.addEventListener('click', () => {
      chartMetric = btn.getAttribute('data-metric');
      $('chart-metric-switch')
        .querySelectorAll('button')
        .forEach((b) => b.classList.toggle('active', b === btn));
      renderDashboard(getComputedSnapshot());
    });
  });

  $('btn-open-record').addEventListener('click', () => openRecordModal());
  $('btn-read-clipboard-ocr').addEventListener('click', async () => {
    await handleReadClipboardOcr();
  });
  $('btn-open-ocr-paste-settings').addEventListener('click', () =>
    openRecordModal({ showOcrPaste: true, source: 'shortcut_ocr' }),
  );
  $('btn-dismiss-install').addEventListener('click', () => {
    $('install-banner').classList.add('hidden');
    try {
      window.sessionStorage.setItem('gas_install_banner_dismissed', '1');
    } catch {
      // 忽略存储不可用
    }
  });
  $('modal-close-btn').addEventListener('click', closeRecordModal);
  $('record-modal').addEventListener('click', (e) => {
    if (e.target === $('record-modal')) closeRecordModal();
  });

  $('btn-parse-pasted-ocr').addEventListener('click', () => {
    const raw = $('modal-ocr-raw').value;
    if (!raw.trim()) {
      showToast('请先粘贴 OCR 文本');
      return;
    }
    const parsed = parseGasBalanceFromOCR(raw);
    openRecordModal({
      balance: parsed.balance !== null ? parsed.balance : '',
      source: 'shortcut_ocr',
      showOcrPaste: true,
      ocrResult: parsed,
      usageDate: $('rec-date').value || formatDateOffset(new Date(), -1),
    });
    $('modal-ocr-raw').value = raw;
  });

  ['rec-balance', 'rec-recharge', 'rec-date'].forEach((id) => {
    $(id).addEventListener('input', updateRecordPreview);
  });

  document.querySelectorAll('[data-recharge]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('rec-recharge').value = btn.getAttribute('data-recharge');
      updateRecordPreview();
    });
  });

  $('btn-save-record').addEventListener('click', () => {
    const balStr = $('rec-balance').value.trim();
    if (!balStr) {
      showToast('请输入最新账户余额');
      return;
    }
    const res = saveNewRecord({
      currBalance: Number(balStr),
      recharge: Number($('rec-recharge').value || 0),
      usageDate: $('rec-date').value || formatDateOffset(new Date(), -1),
      note: $('rec-note').value,
      source: currentRecordSource,
    });
    if (!res) return;
    closeRecordModal();
    renderApp();
    showToast(
      `已保存：用气 ${res.gasVolume.toFixed(2)} m³ · 花费 ¥${res.cost.toFixed(2)}`,
      3200,
    );
  });

  // 设置页事件
  $('btn-copy-shortcut-url').addEventListener('click', async () => {
    const url = `${window.location.origin}${window.location.pathname}?ocr=`;
    try {
      await navigator.clipboard.writeText(url);
      showToast('已复制 URL 模板，去快捷指令粘贴即可');
    } catch {
      showToast('请手动长按黑色代码框复制');
    }
  });

  $('btn-test-huarun-ocr').addEventListener('click', () => {
    const mockHuarunText = `12:42\n5G 78\n武汉市\n切换用户 >>\n账户余额（元）\n当前应缴费用（元）\n¥ 103.71\n¥ 0\n公告通知 服务承诺`;
    const parsed = parseGasBalanceFromOCR(mockHuarunText);
    openRecordModal({
      balance: parsed.balance,
      source: 'shortcut_ocr',
      ocrResult: parsed,
    });
  });

  $('setting-autosave').addEventListener('change', (e) => {
    state.config.autoSaveFromShortcut = Boolean(e.target.checked);
    saveState(state);
    showToast(
      state.config.autoSaveFromShortcut
        ? '已开启快捷指令高置信度自动保存'
        : '已改为每次弹窗确认',
    );
  });

  $('set-preset').addEventListener('change', () => {
    const preset = getPresetById($('set-preset').value);
    draftPresetId = preset.id;
    draftExtraPersonRule = preset.extraPersonRule;
    $('set-city-name').value = preset.city;
    $('set-preset-note').textContent = preset.note || '';
    $('set-household-wrap').classList.toggle('hidden', !draftExtraPersonRule);
    renderTiersEditor(preset.tiers.map((t) => ({ ...t })));
  });

  $('set-household').addEventListener('input', () => {
    updateTiersSummaryPreview(readTiersFromEditor());
  });

  $('btn-save-tiers').addEventListener('click', () => {
    try {
      const tiers = readTiersFromEditor();
      const householdSize = Number($('set-household').value || 4);
      buildTierSchedule(tiers, {
        householdSize,
        extraPersonRule: draftExtraPersonRule,
      });
      state.config.presetId = draftPresetId;
      state.config.extraPersonRule = draftExtraPersonRule;
      state.config.tiers = tiers;
      state.config.cityName = $('set-city-name').value.trim() || '自定义城市';
      state.config.householdSize = householdSize;
      saveState(state);
      showToast('阶梯配置已保存并重算');
      renderApp();
    } catch (err) {
      showToast(err.message, 3200);
    }
  });

  $('btn-save-baseline').addEventListener('click', () => {
    const initBal = Number($('set-init-balance').value);
    const initYtd = Number($('set-init-ytd').value);
    const initDate = $('set-init-date').value;
    if (!Number.isFinite(initBal) || !Number.isFinite(initYtd) || initYtd < 0) {
      showToast('请输入有效的起始余额与起始年累计花费');
      return;
    }
    state.initial = {
      initialBalance: round2(initBal),
      initialYtdCost: round2(initYtd),
      initialDate: initDate || state.initial.initialDate,
    };
    saveState(state);
    showToast('基线已更新并重算全部记录');
    renderApp();
  });

  $('btn-export-csv').addEventListener('click', () => {
    const snap = getComputedSnapshot();
    const csv = exportRecordsAsCsv(snap.records);
    downloadFile(
      `gas-records-${formatDateOffset(new Date(), 0)}.csv`,
      csv,
      'text/csv;charset=utf-8',
    );
    showToast('已导出 CSV 文件');
  });

  $('btn-export-json').addEventListener('click', () => {
    const json = exportStateAsJson(state);
    downloadFile(
      `gas-backup-${formatDateOffset(new Date(), 0)}.json`,
      json,
      'application/json',
    );
    showToast('已导出 JSON 备份');
  });

  $('btn-import-json').addEventListener('click', () => {
    $('import-json-input').click();
  });

  $('import-json-input').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const restored = parseImportedJson(text);
      state = restored;
      saveState(state);
      showToast('备份已恢复！');
      renderApp();
    } catch (err) {
      showToast(err.message, 3200);
    } finally {
      e.target.value = '';
    }
  });

  $('btn-reset-all').addEventListener('click', () => {
    if (!window.confirm('确认清空全部本地数据并重新初始化吗？建议先导出 JSON 备份。')) {
      return;
    }
    clearState();
    state = createDefaultState();
    renderApp();
    showToast('已清空本地数据');
  });
}

/**
 * 桌面独立 App（PWA）模式核心入口：
 * 一键读取剪贴板中由 3 步 iOS 快捷指令写入的 Vision OCR 文本并自动提取余额。
 * 若剪贴板为空或浏览器拦截读取，平滑降级到“手动粘贴 OCR 文本”弹窗。
 */
async function handleReadClipboardOcr() {
  if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
    openRecordModal({ showOcrPaste: true, source: 'shortcut_ocr' });
    showToast('请在下方文本框长按粘贴 OCR 内容', 2600);
    return;
  }

  try {
    const text = (await navigator.clipboard.readText()) || '';
    if (!text.trim()) {
      openRecordModal({ showOcrPaste: true, source: 'shortcut_ocr' });
      showToast('剪贴板为空，请先在华润燃气首页触发快捷指令', 2800);
      return;
    }

    const parsed = parseGasBalanceFromOCR(text);
    if (parsed.balance === null && parsed.candidates.length === 0) {
      openRecordModal({
        showOcrPaste: true,
        source: 'shortcut_ocr',
        ocrResult: parsed,
      });
      $('modal-ocr-raw').value = text;
      showToast('剪贴板里未发现燃气余额，可核对文本或手动输入', 3000);
      return;
    }

    openRecordModal({
      balance: parsed.balance !== null ? parsed.balance : '',
      source: 'shortcut_ocr',
      ocrResult: parsed,
    });
  } catch {
    openRecordModal({ showOcrPaste: true, source: 'shortcut_ocr' });
    showToast('请在下方输入框长按粘贴识别文本（或允许粘贴）', 2800);
  }
}

function updateInstallBanner() {
  const banner = $('install-banner');
  if (!banner) return;
  const isStandalone =
    window.navigator.standalone === true ||
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
  let dismissed = false;
  try {
    dismissed = window.sessionStorage.getItem('gas_install_banner_dismissed') === '1';
  } catch {
    dismissed = false;
  }
  banner.classList.toggle('hidden', isStandalone || dismissed);
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // 本地调试无 HTTPS 时静默跳过
    });
  }
}

bindEvents();
updateInstallBanner();
renderApp();
handleIncomingShortcutParams();
registerServiceWorker();
