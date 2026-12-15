/**
 * 内置城市阶梯气价模板（中国大陆居民用天然气）
 * 说明：价格与档位可能随地方发改委政策调整，用户可在设置页自由微调。
 */

export const CITY_PRESETS = [
  {
    id: 'wuhan_2026',
    city: '武汉市',
    label: '武汉市（2026年11月15日新标准）',
    effectiveDate: '2026-11-15',
    note: '按年用气量分三档，年度间不累计不结转；超4人家庭每增1人一档+90m³、二档+60m³。',
    extraPersonRule: {
      basePersons: 4,
      tier1Bonus: 90,
      tier2Bonus: 60,
    },
    tiers: [
      { name: '第一档', upTo: 360, price: 2.91 },
      { name: '第二档', upTo: 1100, price: 3.49 },
      { name: '第三档', upTo: null, price: 4.37 },
    ],
  },
  {
    id: 'beijing_heating',
    city: '北京市',
    label: '北京市（独立采暖壁挂炉用户）',
    effectiveDate: '2024-01-01',
    note: '参考北京独立采暖居民气价模板，实际请以北京燃气公告为准。',
    extraPersonRule: null,
    tiers: [
      { name: '第一档', upTo: 1500, price: 2.61 },
      { name: '第二档', upTo: 2500, price: 2.83 },
      { name: '第三档', upTo: null, price: 4.23 },
    ],
  },
  {
    id: 'shanghai_normal',
    city: '上海市',
    label: '上海市（居民用气）',
    effectiveDate: '2024-01-01',
    note: '参考上海居民阶梯气价，超过5人家庭可申请增额。',
    extraPersonRule: null,
    tiers: [
      { name: '第一档', upTo: 310, price: 3.0 },
      { name: '第二档', upTo: 520, price: 3.3 },
      { name: '第三档', upTo: null, price: 4.2 },
    ],
  },
  {
    id: 'chengdu_normal',
    city: '成都市',
    label: '成都市（居民用气）',
    effectiveDate: '2024-01-01',
    note: '参考成都居民阶梯气价模板，实际以当地燃气公司为准。',
    extraPersonRule: null,
    tiers: [
      { name: '第一档', upTo: 500, price: 2.18 },
      { name: '第二档', upTo: 660, price: 2.58 },
      { name: '第三档', upTo: null, price: 3.28 },
    ],
  },
  {
    id: 'nanjing_heating',
    city: '南京市',
    label: '南京市（壁挂炉采暖用户）',
    effectiveDate: '2024-01-01',
    note: '参考南京居民独立采暖阶梯模板，实际以港华燃气为准。',
    extraPersonRule: null,
    tiers: [
      { name: '第一档', upTo: 1200, price: 2.73 },
      { name: '第二档', upTo: 1800, price: 3.28 },
      { name: '第三档', upTo: null, price: 3.82 },
    ],
  },
  {
    id: 'custom',
    city: '自定义城市',
    label: '自定义阶梯规则',
    effectiveDate: '',
    note: '手动填写您所在城市各档年度上限气量（m³）与单价（元/m³）。',
    extraPersonRule: null,
    tiers: [
      { name: '第一档', upTo: 360, price: 2.91 },
      { name: '第二档', upTo: 1100, price: 3.49 },
      { name: '第三档', upTo: null, price: 4.37 },
    ],
  },
];

export function getPresetById(id) {
  return CITY_PRESETS.find((item) => item.id === id) || CITY_PRESETS[0];
}
