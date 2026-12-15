/**
 * 零依赖轻量 SVG 趋势柱状图组件
 * 支持：用气量（m³）/ 花费（¥）切换、点选柱子查看详情、跨档高亮标记、多日合并日均展示
 */

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function renderTrendChart(container, records, options = {}) {
  const metric = options.metric || 'gas'; // 'gas' | 'cost'
  const limit = options.limit || 14;
  const selectedId = options.selectedId || null;
  const onSelect = options.onSelect || (() => {});

  const recent = records.slice(-limit);
  if (recent.length === 0) {
    container.innerHTML = `
      <div class="chart-empty">
        <div class="chart-empty-icon">🔥</div>
        <div>还没有日用气记录</div>
        <div class="chart-empty-sub">点击下方「记录今日余额」或敲两下手机背面即可开始生成趋势图</div>
      </div>
    `;
    return;
  }

  const values = recent.map((r) =>
    metric === 'gas' ? r.dailyAvgGas : r.dailyAvgCost,
  );
  const maxVal = Math.max(...values, metric === 'gas' ? 5 : 15);
  const yMax = Math.ceil(maxVal * 1.2 * 10) / 10;

  const width = 340;
  const height = 186;
  const padLeft = 34;
  const padRight = 10;
  const padTop = 18;
  const padBottom = 30;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const step = plotW / Math.max(recent.length, 1);
  const barW = Math.min(24, Math.max(8, step * 0.56));

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padTop + plotH * (1 - ratio);
    const labelVal = (yMax * ratio).toFixed(ratio === 0 ? 0 : 1);
    return `
      <line x1="${padLeft}" y1="${y.toFixed(1)}" x2="${width - padRight}" y2="${y.toFixed(1)}" class="chart-grid-line" />
      <text x="${padLeft - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" class="chart-axis-text">${labelVal}</text>
    `;
  });

  const activeRecord =
    recent.find((r) => r.id === selectedId) || recent[recent.length - 1];

  const bars = recent.map((r, idx) => {
    const val = values[idx];
    const barH = Math.max(3, (val / yMax) * plotH);
    const x = padLeft + idx * step + (step - barW) / 2;
    const y = padTop + plotH - barH;
    const isSelected = activeRecord && activeRecord.id === r.id;
    const shortDate = r.usageDate.slice(5);
    const showLabel =
      recent.length <= 8 ||
      idx === 0 ||
      idx === recent.length - 1 ||
      idx % Math.ceil(recent.length / 6) === 0;

    const fillClass = isSelected
      ? metric === 'gas'
        ? 'bar-gas-active'
        : 'bar-cost-active'
      : metric === 'gas'
        ? 'bar-gas'
        : 'bar-cost';

    const valueText =
      isSelected || recent.length <= 7
        ? `<text x="${(x + barW / 2).toFixed(1)}" y="${(y - 5).toFixed(1)}" text-anchor="middle" class="chart-val-text">${val.toFixed(1)}</text>`
        : '';

    const crossDot = r.crossedTier
      ? `<circle cx="${(x + barW / 2).toFixed(1)}" cy="${Math.max(8, y - 14).toFixed(1)}" r="3" class="chart-cross-dot" />`
      : '';

    return `
      <g class="chart-bar-group" data-record-id="${escapeHtml(r.id)}" role="button" tabindex="0">
        <rect x="${(padLeft + idx * step).toFixed(1)}" y="${padTop}" width="${step.toFixed(1)}" height="${plotH + padBottom}" fill="transparent" />
        <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="5" class="${fillClass}" />
        ${valueText}
        ${crossDot}
        ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${height - 10}" text-anchor="middle" class="chart-axis-text">${shortDate}</text>` : ''}
      </g>
    `;
  });

  const detailHtml = activeRecord
    ? `
      <div class="chart-detail-bar">
        <div class="chart-detail-date">
          <strong>${escapeHtml(activeRecord.usageDate)}</strong>
          ${activeRecord.spanDays > 1 ? `<span class="tag tag-info">${activeRecord.spanDays}天日均</span>` : ''}
          ${activeRecord.crossedTier ? `<span class="tag tag-warn">跨档</span>` : ''}
          ${activeRecord.recharge > 0 ? `<span class="tag tag-green">充值 ¥${activeRecord.recharge.toFixed(0)}</span>` : ''}
        </div>
        <div class="chart-detail-nums">
          <span>用气 <strong>${activeRecord.dailyAvgGas.toFixed(2)} m³</strong></span>
          <span>花费 <strong>¥${activeRecord.dailyAvgCost.toFixed(2)}</strong></span>
          <span>余额 ¥${activeRecord.currBalance.toFixed(2)}</span>
        </div>
      </div>
    `
    : '';

  container.innerHTML = `
    <svg viewBox="0 0 ${width} ${height}" class="trend-svg" preserveAspectRatio="xMidYMid meet">
      ${gridLines.join('')}
      ${bars.join('')}
    </svg>
    ${detailHtml}
  `;

  container.querySelectorAll('.chart-bar-group').forEach((el) => {
    el.addEventListener('click', () => {
      onSelect(el.getAttribute('data-record-id'));
    });
  });
}
