/**
 * 本地持久化层（100% 存储在用户手机浏览器 localStorage 中，零服务器依赖）
 */

import { getPresetById } from './presets.js';
import { formatDateOffset } from './engine.js';

const STORAGE_KEY = 'gas_tracker_state_v1';

export function createDefaultState() {
  const wuhan = getPresetById('wuhan_2026');
  return {
    version: 1,
    initialized: false,
    config: {
      presetId: wuhan.id,
      cityName: wuhan.city,
      householdSize: 4,
      extraPersonRule: wuhan.extraPersonRule,
      tiers: wuhan.tiers.map((t) => ({ ...t })),
      autoSaveFromShortcut: false,
    },
    initial: {
      initialBalance: 0,
      initialYtdCost: 0,
      initialDate: formatDateOffset(new Date(), -1),
    },
    entries: [],
  };
}

export function loadState() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return createDefaultState();
    const base = createDefaultState();
    return {
      ...base,
      ...parsed,
      config: {
        ...base.config,
        ...(parsed.config || {}),
        tiers:
          Array.isArray(parsed.config?.tiers) && parsed.config.tiers.length > 0
            ? parsed.config.tiers
            : base.config.tiers,
      },
      initial: {
        ...base.initial,
        ...(parsed.initial || {}),
      },
      entries: Array.isArray(parsed.entries) ? parsed.entries : [],
    };
  } catch {
    return createDefaultState();
  }
}

export function saveState(state) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function clearState() {
  window.localStorage.removeItem(STORAGE_KEY);
}

export function exportStateAsJson(state) {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      app: 'gas-tracker-pwa',
      data: state,
    },
    null,
    2,
  );
}

export function parseImportedJson(jsonText) {
  const parsed = JSON.parse(jsonText);
  const candidate = parsed?.data && parsed?.app === 'gas-tracker-pwa' ? parsed.data : parsed;
  if (
    !candidate ||
    typeof candidate !== 'object' ||
    !candidate.config ||
    !Array.isArray(candidate.config.tiers) ||
    !Array.isArray(candidate.entries)
  ) {
    throw new Error('备份文件格式不正确，请选择本应用导出的 JSON 文件');
  }
  return candidate;
}

export function exportRecordsAsCsv(computedRecords) {
  const header = [
    '消费归属日',
    '跨越天数',
    '上次余额(元)',
    '期间充值(元)',
    '本次余额(元)',
    '区间花费(元)',
    '区间用气量(m³)',
    '日均花费(元)',
    '日均用气量(m³)',
    '累计年花费(元)',
    '当前阶梯',
    '是否跨档',
    '来源',
    '备注',
  ];
  const rows = computedRecords.map((r) => [
    r.usageDate,
    r.spanDays,
    r.prevBalance.toFixed(2),
    r.recharge.toFixed(2),
    r.currBalance.toFixed(2),
    r.cost.toFixed(2),
    r.gasVolume.toFixed(2),
    r.dailyAvgCost.toFixed(2),
    r.dailyAvgGas.toFixed(2),
    r.ytdCostAfter.toFixed(2),
    r.tierNameAfter,
    r.crossedTier ? '是' : '否',
    r.source === 'shortcut_ocr' ? '快捷指令OCR' : '手动录入',
    (r.note || '').replace(/,/g, '，'),
  ]);
  const bom = '\uFEFF';
  return (
    bom +
    [header.join(','), ...rows.map((row) => row.join(','))].join('\n')
  );
}
