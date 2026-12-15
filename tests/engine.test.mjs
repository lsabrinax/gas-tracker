import test from 'node:test';
import assert from 'node:assert/strict';

import { getPresetById } from '../js/presets.js';
import {
  buildTierSchedule,
  calculateUsageRecord,
  getTierStatusByYtdCost,
  replayRecords,
} from '../js/engine.js';
import { parseGasBalanceFromOCR } from '../js/ocr-parser.js';

const wuhanPreset = getPresetById('wuhan_2026');

test('武汉2026新标准：累计费用临界点与多人口增额计算正确', () => {
  const schedule4 = buildTierSchedule(wuhanPreset.tiers, {
    householdSize: 4,
    extraPersonRule: wuhanPreset.extraPersonRule,
  });
  // 一档：360 * 2.91 = 1047.60
  assert.equal(schedule4[0].gasEnd, 360);
  assert.equal(schedule4[0].costEnd, 1047.6);
  // 二档：1047.60 + (1100 - 360) * 3.49 = 3630.20
  assert.equal(schedule4[1].gasEnd, 1100);
  assert.equal(schedule4[1].costEnd, 3630.2);
  assert.equal(schedule4[2].costEnd, Infinity);

  // 5口之家：一档 +90 => 450m³，二档总上限 +90+60 => 1250m³
  const schedule5 = buildTierSchedule(wuhanPreset.tiers, {
    householdSize: 5,
    extraPersonRule: wuhanPreset.extraPersonRule,
  });
  assert.equal(schedule5[0].gasEnd, 450);
  assert.equal(schedule5[1].gasEnd, 1250);
});

test('单档内日消费、跨一档临界点精确拆分、跨两档拆分', () => {
  const schedule = buildTierSchedule(wuhanPreset.tiers);

  // 1) 一档内正常消费：余额 200 -> 170.90，花费 29.10 元，单价 2.91 => 10.00 m³
  const normal = calculateUsageRecord({
    prevBalance: 200,
    currBalance: 170.9,
    prevYtdCost: 500,
    prevUsageDate: '2026-12-12',
    usageDate: '2026-12-13',
    schedule,
  });
  assert.equal(normal.ok, true);
  assert.equal(normal.cost, 29.1);
  assert.equal(normal.gasVolume, 10);
  assert.equal(normal.crossedTier, false);
  assert.equal(normal.ytdCostAfter, 529.1);

  // 2) 恰好跨越第一档临界点 1047.60 元
  // 截至昨日累计花费 1033.05（还剩 14.55 元即 5m³ 一档额度），今日花 32.00 元（一档 14.55 + 二档 17.45 = 5 + 5 = 10m³）
  const crossed = calculateUsageRecord({
    prevBalance: 150.26,
    currBalance: 118.26,
    prevYtdCost: 1033.05,
    prevUsageDate: '2026-12-13',
    usageDate: '2026-12-14',
    schedule,
  });
  assert.equal(crossed.ok, true);
  assert.equal(crossed.cost, 32);
  assert.equal(crossed.gasVolume, 10);
  assert.equal(crossed.crossedTier, true);
  assert.equal(crossed.tierIndexAfter, 2);
  assert.equal(crossed.breakdown.length, 2);
  assert.equal(crossed.breakdown[0].gas, 5);
  assert.equal(crossed.breakdown[1].gas, 5);
});

test('充值检测、漏记多日均摊与跨年累计费用清零', () => {
  const schedule = buildTierSchedule(wuhanPreset.tiers);

  // 余额变大但未填充值 => 要求补填充值
  const needRecharge = calculateUsageRecord({
    prevBalance: 118.26,
    currBalance: 380.0,
    prevYtdCost: 1200,
    prevUsageDate: '2026-12-14',
    usageDate: '2026-12-15',
    schedule,
  });
  assert.equal(needRecharge.ok, false);
  assert.equal(needRecharge.needsRecharge, true);

  // 填入充值 300 元：花费 = 118.26 + 300 - 383.36 = 34.90 元（二档 3.49 => 10m³）
  const withRecharge = calculateUsageRecord({
    prevBalance: 118.26,
    currBalance: 383.36,
    recharge: 300,
    prevYtdCost: 1200,
    prevUsageDate: '2026-12-14',
    usageDate: '2026-12-16', // 隔了2天
    schedule,
  });
  assert.equal(withRecharge.ok, true);
  assert.equal(withRecharge.cost, 34.9);
  assert.equal(withRecharge.gasVolume, 10);
  assert.equal(withRecharge.spanDays, 2);
  assert.equal(withRecharge.dailyAvgGas, 5);

  // 跨年（2026-12-31 -> 2027-01-01）累计费用清零，重新按一档 2.91 计价
  const newYear = calculateUsageRecord({
    prevBalance: 300,
    currBalance: 270.9,
    prevYtdCost: 3800,
    prevUsageDate: '2026-12-31',
    usageDate: '2027-01-01',
    schedule,
  });
  assert.equal(newYear.ok, true);
  assert.equal(newYear.yearReset, true);
  assert.equal(newYear.ytdCostBefore, 0);
  assert.equal(newYear.ytdCostAfter, 29.1);
  assert.equal(newYear.gasVolume, 10);
  assert.equal(newYear.tierIndexAfter, 1);
});

test('重演历史记录链在删除/变更后依然保持累计一致', () => {
  const schedule = buildTierSchedule(wuhanPreset.tiers);
  const replayed = replayRecords(
    {
      initialBalance: 200,
      initialYtdCost: 1033.05,
      initialDate: '2026-12-12',
    },
    [
      { id: '1', usageDate: '2026-12-13', currBalance: 168 },
      { id: '2', usageDate: '2026-12-14', currBalance: 133.1 },
    ],
    schedule,
  );
  assert.equal(replayed.records.length, 2);
  assert.equal(replayed.records[0].gasVolume, 10); // 32元跨一二档 => 10m³
  assert.equal(replayed.records[1].gasVolume, 10); // 34.9元纯二档 => 10m³
  assert.equal(replayed.latestYtdCost, 1099.95);
  assert.equal(getTierStatusByYtdCost(replayed.latestYtdCost, schedule).tierIndex, 2);
});

test('华润燃气 OCR 多种输出顺序都能准确提取 118.26 并排除 0', () => {
  // 变体 1：按列块输出（左列再右列）
  const colOrder = `
    12:42
    5G 78
    武汉市
    华润燃气2025年安全美好焕新季
    切换用户 >>
    账户余额（元）
    ¥ 118.26
    当前应缴费用（元）
    ¥ 0
    公告通知 服务承诺
  `;
  const r1 = parseGasBalanceFromOCR(colOrder);
  assert.equal(r1.balance, 118.26);
  assert.equal(r1.confidence, 'high');
  assert.equal(r1.cityHint, '武汉市');

  // 变体 2：按水平行交错输出（双栏表头再双栏数值）
  const rowOrder = `
    12:42
    武汉市
    账户余额（元）
    当前应缴费用（元）
    ¥ 118.26
    ¥ 0
    气费账单 充值缴费
  `;
  const r2 = parseGasBalanceFromOCR(rowOrder);
  assert.equal(r2.balance, 118.26);
  assert.equal(r2.confidence, 'high');

  // 变体 3：水平行被合并在同一行
  const mergedRow = `
    账户余额（元） 当前应缴费用（元）
    ¥ 118.26 ¥ 0
  `;
  const r3 = parseGasBalanceFromOCR(mergedRow);
  assert.equal(r3.balance, 118.26);
  assert.equal(r3.confidence, 'high');

  // 变体 4：其他燃气公司同行输出
  const inlineText = `
    新奥燃气
    可用余额：￥256.80元
    历史欠费：0.00元
  `;
  const r4 = parseGasBalanceFromOCR(inlineText);
  assert.equal(r4.balance, 256.8);
  assert.equal(r4.confidence, 'high');

  // 变体 5：反向双栏（应缴费用在左，账户余额在右）
  const reverseDual = `
    当前应缴费用（元）
    账户余额（元）
    ¥ 0
    ¥ 118.26
  `;
  const r5 = parseGasBalanceFromOCR(reverseDual);
  assert.equal(r5.balance, 118.26);
  assert.equal(r5.confidence, 'high');

  // 变体 6：iPhone 实机 Apple Vision 真实输出（¥ 被识别为 ·，0 被识别为 O，含电量95干扰）
  const realIphoneVision = `
    17:28 \\
    武汉市
    :!!! 5G
    95
    华润燃气
    有华润 更美好
    Better future from China Resources
    账户余额（元）
    · 112.97
    公告通知
    切换用户＞＞
    当前应缴费用（元）
    · O
    气费账单
    充值缴费
  `;
  const r6 = parseGasBalanceFromOCR(realIphoneVision);
  assert.equal(r6.balance, 112.97);
  assert.equal(r6.confidence, 'high');
  assert.equal(r6.matchedRule, '锚点「账户余额」下行直接匹配');
  assert.equal(r6.cityHint, '武汉市');

  // 变体 7：真机余额恰好为整数或归零（· 200 / · O）
  const realIphoneZero = `
    账户余额（元）
    · O
    当前应缴费用（元）
    · 15.20
  `;
  const r7 = parseGasBalanceFromOCR(realIphoneZero);
  assert.equal(r7.balance, 0);
  assert.equal(r7.confidence, 'high');
});
