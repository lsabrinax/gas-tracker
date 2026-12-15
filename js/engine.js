/**
 * 核心燃气阶梯计费引擎（基于“全年累计费用”与阶梯费用临界点映射）
 *
 * 数学原理：
 * 若各档气量上限为 Q1, Q2, ...，单价为 P1, P2, P3, ...，
 * 则对应的年度累计费用临界点唯一确定：
 *   C1 = Q1 * P1
 *   C2 = C1 + (Q2 - Q1) * P2
 * 每次余额变化算出区间花费 ΔM = B_prev + R - B_curr 后，
 * 通过区间 [C_prev, C_prev + ΔM] 与各档费用区间 [C_start, C_end] 的重叠部分除以该档单价，
 * 即可精确得出当日用气量（含跨一档或跨多档的精准拆分）。
 */

export function round2(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

export function round3(value) {
  return Math.round((Number(value) + Number.EPSILON) * 1000) / 1000;
}

/**
 * 结合多人口家庭加量规则，生成实际生效的各档气量上限与累计费用临界点。
 *
 * @param {Array<{name?: string, upTo: number|null, price: number}>} rawTiers
 * @param {{ householdSize?: number, extraPersonRule?: { basePersons: number, tier1Bonus: number, tier2Bonus: number } | null }} options
 * @returns {Array<{
 *   index: number,
 *   name: string,
 *   price: number,
 *   gasStart: number,
 *   gasEnd: number,
 *   costStart: number,
 *   costEnd: number
 * }>}
 */
export function buildTierSchedule(rawTiers, options = {}) {
  if (!Array.isArray(rawTiers) || rawTiers.length === 0) {
    throw new Error('阶梯配置不能为空');
  }

  const householdSize = Number(options.householdSize || 0);
  const rule = options.extraPersonRule || null;
  const extraPersons =
    rule && householdSize > rule.basePersons
      ? householdSize - rule.basePersons
      : 0;

  let prevGasEnd = 0;
  let prevCostEnd = 0;
  const schedule = [];

  for (let i = 0; i < rawTiers.length; i += 1) {
    const tier = rawTiers[i];
    const price = Number(tier.price);
    if (!Number.isFinite(price) || price <= 0) {
      throw new Error(`第 ${i + 1} 档单价无效`);
    }

    const isLast = i === rawTiers.length - 1 || tier.upTo === null || tier.upTo === '' || tier.upTo === Infinity;
    let gasEnd = isLast ? Infinity : Number(tier.upTo);

    if (!isLast) {
      if (!Number.isFinite(gasEnd) || gasEnd <= 0) {
        throw new Error(`第 ${i + 1} 档气量上限无效`);
      }
      // 武汉等多人口政策：第一档气量增加 tier1Bonus/人，第二档气量增加 tier2Bonus/人（累加到上限）
      if (extraPersons > 0) {
        if (i === 0) {
          gasEnd += extraPersons * (rule.tier1Bonus || 0);
        } else if (i === 1) {
          gasEnd += extraPersons * ((rule.tier1Bonus || 0) + (rule.tier2Bonus || 0));
        }
      }
      if (gasEnd <= prevGasEnd) {
        throw new Error(`第 ${i + 1} 档气量上限必须大于上一档`);
      }
    }

    const costEnd = isLast
      ? Infinity
      : round2(prevCostEnd + (gasEnd - prevGasEnd) * price);

    schedule.push({
      index: i + 1,
      name: tier.name || `第${i + 1}档`,
      price: round2(price),
      gasStart: round2(prevGasEnd),
      gasEnd: isLast ? Infinity : round2(gasEnd),
      costStart: round2(prevCostEnd),
      costEnd,
    });

    if (isLast) {
      break;
    }
    prevGasEnd = gasEnd;
    prevCostEnd = costEnd;
  }

  return schedule;
}

/**
 * 根据全年累计花费，定位当前所处阶梯与距离下一档的剩余额度。
 */
export function getTierStatusByYtdCost(ytdCost, schedule) {
  const safeCost = Math.max(0, Number(ytdCost) || 0);
  let cumulativeGas = 0;
  let currentTier = schedule[schedule.length - 1];

  for (const tier of schedule) {
    const overlapCost = Math.max(
      0,
      Math.min(safeCost, tier.costEnd) - tier.costStart,
    );
    if (overlapCost > 0) {
      cumulativeGas += overlapCost / tier.price;
    }
    if (safeCost < tier.costEnd || tier.costEnd === Infinity) {
      currentTier = tier;
      break;
    }
  }

  const remainingCostToNext =
    currentTier.costEnd === Infinity
      ? null
      : round2(Math.max(0, currentTier.costEnd - safeCost));
  const remainingGasToNext =
    remainingCostToNext === null
      ? null
      : round2(remainingCostToNext / currentTier.price);

  return {
    tierIndex: currentTier.index,
    tierName: currentTier.name,
    currentPrice: currentTier.price,
    ytdCost: round2(safeCost),
    estimatedYtdGas: round2(cumulativeGas),
    nextTierCostThreshold:
      currentTier.costEnd === Infinity ? null : currentTier.costEnd,
    remainingCostToNext,
    remainingGasToNext,
    isHighestTier: currentTier.costEnd === Infinity,
  };
}

/**
 * 计算两个日期字符串（YYYY-MM-DD）相隔天数。
 */
export function diffDays(startDateStr, endDateStr) {
  if (!startDateStr || !endDateStr) return 1;
  const start = new Date(`${startDateStr}T00:00:00`);
  const end = new Date(`${endDateStr}T00:00:00`);
  const diff = Math.round((end.getTime() - start.getTime()) / (24 * 3600 * 1000));
  return Math.max(1, diff);
}

/**
 * 获取本地日期的 YYYY-MM-DD 字符串，支持偏移天数（如 -1 表示昨天）。
 */
export function formatDateOffset(baseDate = new Date(), offsetDays = 0) {
  const d = new Date(baseDate.getTime());
  d.setDate(d.getDate() + offsetDays);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * 基于上次余额、本次余额、期间充值和截至上次的全年累计费用，
 * 精确计算本次消费花费与用气量（含自动跨档拆分与跨年重置）。
 *
 * @param {{
 *   prevBalance: number,
 *   currBalance: number,
 *   recharge?: number,
 *   prevYtdCost: number,
 *   prevUsageDate?: string | null,
 *   usageDate: string,
 *   schedule: ReturnType<typeof buildTierSchedule>
 * }} params
 */
export function calculateUsageRecord({
  prevBalance,
  currBalance,
  recharge = 0,
  prevYtdCost = 0,
  prevUsageDate = null,
  usageDate,
  schedule,
}) {
  const bPrev = Number(prevBalance);
  const bCurr = Number(currBalance);
  const r = Number(recharge || 0);

  if (!Number.isFinite(bPrev) || !Number.isFinite(bCurr)) {
    throw new Error('余额必须是有效数字');
  }
  if (!Number.isFinite(r) || r < 0) {
    throw new Error('充值金额不能为负数');
  }

  const prevYear = prevUsageDate ? String(prevUsageDate).slice(0, 4) : null;
  const currYear = String(usageDate).slice(0, 4);
  const yearReset = Boolean(prevYear && currYear && currYear !== prevYear);
  const baseYtdCost = yearReset ? 0 : Math.max(0, Number(prevYtdCost) || 0);

  const rawCost = round2(bPrev + r - bCurr);
  if (rawCost < -0.001) {
    return {
      ok: false,
      needsRecharge: true,
      suggestedMinRecharge: round2(bCurr - bPrev),
      error: `余额比上次增加了 ¥${round2(bCurr - bPrev).toFixed(2)}，请填写期间充值金额`,
    };
  }

  const cost = Math.max(0, rawCost);
  const newYtdCost = round2(baseYtdCost + cost);
  const spanDays = prevUsageDate ? diffDays(prevUsageDate, usageDate) : 1;

  const breakdown = [];
  let totalGas = 0;

  if (cost > 0) {
    for (const tier of schedule) {
      const overlapStart = Math.max(baseYtdCost, tier.costStart);
      const overlapEnd = Math.min(newYtdCost, tier.costEnd);
      const overlapCost = round2(Math.max(0, overlapEnd - overlapStart));
      if (overlapCost > 0) {
        const tierGas = overlapCost / tier.price;
        totalGas += tierGas;
        breakdown.push({
          tierIndex: tier.index,
          tierName: tier.name,
          price: tier.price,
          cost: overlapCost,
          gas: round2(tierGas),
        });
      }
    }
  }

  const gasVolume = round2(totalGas);
  const tierAfter = getTierStatusByYtdCost(newYtdCost, schedule);
  const tierBefore = getTierStatusByYtdCost(baseYtdCost, schedule);

  return {
    ok: true,
    needsRecharge: false,
    yearReset,
    usageDate,
    spanDays,
    prevBalance: round2(bPrev),
    currBalance: round2(bCurr),
    recharge: round2(r),
    cost,
    gasVolume,
    dailyAvgCost: round2(cost / spanDays),
    dailyAvgGas: round2(gasVolume / spanDays),
    ytdCostBefore: round2(baseYtdCost),
    ytdCostAfter: newYtdCost,
    crossedTier: breakdown.length > 1 || tierAfter.tierIndex > tierBefore.tierIndex,
    tierIndexAfter: tierAfter.tierIndex,
    tierNameAfter: tierAfter.tierName,
    effectivePrice: gasVolume > 0 ? round2(cost / gasVolume) : tierAfter.currentPrice,
    breakdown,
  };
}

/**
 * 当用户修改或删除历史某条记录后，从初始状态重新正向推演整条记录链，保证累计花费与跨档始终一致。
 */
export function replayRecords(initialState, rawEntries, schedule) {
  const sorted = [...rawEntries].sort((a, b) => {
    if (a.usageDate !== b.usageDate) {
      return a.usageDate.localeCompare(b.usageDate);
    }
    return (a.createdAt || '').localeCompare(b.createdAt || '');
  });

  let prevBalance = round2(initialState.initialBalance);
  let prevYtdCost = round2(initialState.initialYtdCost);
  let prevUsageDate = initialState.initialDate;

  const computed = [];
  for (const entry of sorted) {
    const res = calculateUsageRecord({
      prevBalance,
      currBalance: entry.currBalance,
      recharge: entry.recharge || 0,
      prevYtdCost,
      prevUsageDate,
      usageDate: entry.usageDate,
      schedule,
    });

    if (!res.ok) {
      // 如果删除了某条前置记录导致后续出现余额倒挂，保留原始记录并标记异常提醒用户修正
      computed.push({
        ...entry,
        cost: 0,
        gasVolume: 0,
        dailyAvgCost: 0,
        dailyAvgGas: 0,
        ytdCostBefore: prevYtdCost,
        ytdCostAfter: prevYtdCost,
        crossedTier: false,
        tierIndexAfter: getTierStatusByYtdCost(prevYtdCost, schedule).tierIndex,
        tierNameAfter: getTierStatusByYtdCost(prevYtdCost, schedule).tierName,
        breakdown: [],
        warning: res.error,
      });
      prevBalance = round2(entry.currBalance);
      prevUsageDate = entry.usageDate;
      continue;
    }

    computed.push({
      id: entry.id,
      createdAt: entry.createdAt,
      source: entry.source || 'manual',
      note: entry.note || '',
      ...res,
    });

    prevBalance = res.currBalance;
    prevYtdCost = res.ytdCostAfter;
    prevUsageDate = res.usageDate;
  }

  return {
    records: computed,
    latestBalance: prevBalance,
    latestYtdCost: prevYtdCost,
    latestUsageDate: prevUsageDate,
  };
}
