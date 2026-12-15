/**
 * 通用燃气余额 OCR 文本解析器
 * 适配 iOS 快捷指令「从图像提取文本（Apple Vision）」输出的纯文本：
 * - 支持华润燃气首页左右双栏布局（无论按列输出还是按行交错输出）
 * - 支持常见燃气公司（华润 / 新奥 / 港华 / 支付宝 / 微信生活缴费）的同行或上下行排版
 * - 自动过滤“当前应缴费用 / 欠费 / 历史 / 滞纳金”等干扰数字
 */

const POSITIVE_ANCHORS = [
  '账户余额',
  '可用余额',
  '当前余额',
  '气费余额',
  '预存余额',
  '剩余金额',
  '剩余气费',
  '表内余额',
  '余额',
];

const NEGATIVE_LABEL_PATTERNS = [
  /应缴/,
  /欠费/,
  /滞纳金/,
  /违约金/,
  /历史/,
  /上月/,
  /累计/,
  /充值金额/,
  /缴费金额/,
  /本期气费/,
  /气量/,
];

const KNOWN_CITIES = [
  '武汉',
  '北京',
  '上海',
  '成都',
  '南京',
  '深圳',
  '广州',
  '杭州',
  '苏州',
  '重庆',
  '长沙',
  '合肥',
  '西安',
  '郑州',
  '天津',
  '青岛',
  '济南',
  '宁波',
  '无锡',
  '佛山',
];

// 常见货币符号及 Apple Vision 在橙色/小字号下对 ¥ 的常见误识别前缀（如 · • ・ * Y）
const CURRENCY_PREFIX_PATTERN = '(?:[¥￥·•・\\*]|(?<![A-Za-z])[Yy](?=\\s*-?\\d))';

// 严格金额正则：支持 ¥ / ￥ / ·(OCR误识别¥) / 元 / 负号 / 千分位，排除电话号码或年份
const AMOUNT_TOKEN_RE = new RegExp(
  `(?:${CURRENCY_PREFIX_PATTERN}\\s*)?(-?\\d{1,6}(?:,\\d{3})*(?:\\.\\d{1,2})?)\\s*(?:元)?`,
  'g',
);

const PURE_AMOUNT_LINE_RE = new RegExp(
  `^(?:${CURRENCY_PREFIX_PATTERN}\\s*)?(-?\\d{1,6}(?:,\\d{3})*(?:\\.\\d{1,2})?|[Oo])\\s*(?:元)?$`,
);

function normalizeText(raw) {
  return String(raw || '')
    .replace(/\r\n/g, '\n')
    .replace(/\u00A0/g, ' ')
    .replace(/￥/g, '¥')
    .replace(/[：:]/g, ':');
}

function parseAmountNumber(str) {
  const raw = String(str).trim();
  if (raw === 'O' || raw === 'o') return 0;
  const cleaned = raw.replace(/,/g, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val)) return null;
  // 居民燃气账户余额合理范围（-10000 ~ 50000）
  if (val < -10000 || val > 50000) return null;
  return Math.round(val * 100) / 100;
}

/**
 * 判断一行是否像“纯金额展示行”（如 "¥ 118.26"、"· 112.97"、"¥ 0"、"· O"、"118.26元"、"-12.50"）
 */
function extractPureAmountLine(line) {
  const trimmed = line.trim();
  const match = trimmed.match(PURE_AMOUNT_LINE_RE);
  if (!match) return null;
  // 单独一个字母 O 没有货币/点符号前缀时不当作金额 0，避免误匹配英文单词
  if ((match[1] === 'O' || match[1] === 'o') && trimmed.length === 1) {
    return null;
  }
  return parseAmountNumber(match[1]);
}

/**
 * 提取一行中所有看起来像金额的数字（过滤时间 12:42、年份 2025年、电量/信号 5G 78 等）
 */
function extractAmountsFromLine(line) {
  const trimmed = line.trim();
  // 排除状态栏时间（如 12:42）或年份（如 2025年）
  const sanitized = trimmed
    .replace(/\b\d{1,2}:\d{2}\b/g, ' ')
    .replace(/\b20\d{2}\s*年/g, ' ')
    .replace(/\b\d+\s*G\b/gi, ' ');

  const results = [];
  let match;
  AMOUNT_TOKEN_RE.lastIndex = 0;
  while ((match = AMOUNT_TOKEN_RE.exec(sanitized)) !== null) {
    const full = match[0].trim();
    const num = parseAmountNumber(match[1]);
    if (num === null) continue;
    const hasCurrencyHint = /[¥￥·•・元.]/.test(full);
    results.push({
      value: num,
      raw: full,
      hasCurrencyHint,
      index: match.index,
    });
  }
  return results;
}

function isNegativeLabel(line) {
  return NEGATIVE_LABEL_PATTERNS.some((re) => re.test(line));
}

function findPositiveAnchor(line) {
  if (/余额不足|余额提醒|余额变动/.test(line)) return null;
  for (const anchor of POSITIVE_ANCHORS) {
    const idx = line.indexOf(anchor);
    if (idx !== -1) {
      return { anchor, index: idx };
    }
  }
  return null;
}

function isLikelyFieldLabel(line) {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 24) return false;
  if (extractPureAmountLine(trimmed) !== null) return false;
  // 包含中文且常见于金融/账单字段名
  return /[\u4e00-\u9fa5]{2,}/.test(trimmed);
}

function detectCityHint(text) {
  for (const city of KNOWN_CITIES) {
    if (text.includes(`${city}市`) || text.includes(city)) {
      return `${city}市`;
    }
  }
  return null;
}

/**
 * 解析 OCR 纯文本中的账户余额。
 *
 * @param {string} rawText
 * @returns {{
 *   balance: number | null,
 *   confidence: 'high' | 'medium' | 'low',
 *   matchedRule: string,
 *   candidates: number[],
 *   cityHint: string | null,
 *   rawLines: string[]
 * }}
 */
export function parseGasBalanceFromOCR(rawText) {
  const normalized = normalizeText(rawText);
  const lines = normalized
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  const cityHint = detectCityHint(normalized);

  // 收集全页候选金额（优先带 ¥/元/小数点的），供兜底选择
  const candidateSet = new Set();
  for (const line of lines) {
    for (const item of extractAmountsFromLine(line)) {
      if (item.hasCurrencyHint || extractPureAmountLine(line) !== null) {
        candidateSet.add(item.value);
      }
    }
  }
  const candidates = Array.from(candidateSet);

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const anchorHit = findPositiveAnchor(line);
    if (!anchorHit) continue;

    // 情况 1：同一行同时包含“账户余额”和另一个标签（例如按水平行合并成了 "账户余额（元） 当前应缴费用（元）"）
    const afterAnchor = line.slice(anchorHit.index + anchorHit.anchor.length);
    const sameLineHasSecondLabel = isNegativeLabel(afterAnchor);

    // 策略 A：同行右侧直接有金额，且不是双栏拼接的表头行
    if (!sameLineHasSecondLabel) {
      const rightAmounts = extractAmountsFromLine(afterAnchor);
      if (rightAmounts.length > 0) {
        return {
          balance: rightAmounts[0].value,
          confidence: 'high',
          matchedRule: `同行锚点「${anchorHit.anchor}」右侧匹配`,
          candidates,
          cityHint,
          rawLines: lines,
        };
      }
    }

    // 策略 B：向下扫描（处理单列上下行 & 华润燃气左右双栏交错输出）
    // 例1（按列）：账户余额（元） -> ¥ 118.26 -> 当前应缴费用（元） -> ¥ 0
    // 例2（按行）：账户余额（元） -> 当前应缴费用（元） -> ¥ 118.26 -> ¥ 0
    // 例3（反向双栏）：当前应缴费用（元） -> 账户余额（元） -> ¥ 0 -> ¥ 118.26
    let headerLabelsBeforeAnchor = 0;
    if (i > 0 && isNegativeLabel(lines[i - 1]) && extractPureAmountLine(lines[i - 1]) === null) {
      // 上一行是一个无金额的负向标签，说明可能是反向双栏 [应缴费用, 账户余额] -> [¥0, ¥118.26]
      headerLabelsBeforeAnchor = 1;
    }

    const followingAmounts = [];
    let skippedLabels = 0;
    const maxLookahead = Math.min(lines.length - 1, i + 5);

    for (let j = i + 1; j <= maxLookahead; j += 1) {
      const nextLine = lines[j];
      const pureAmount = extractPureAmountLine(nextLine);

      if (pureAmount !== null) {
        followingAmounts.push(pureAmount);
        // 如果紧接在锚点下一行就是纯金额且上面没有并发双栏表头，直接命中
        if (skippedLabels === 0 && headerLabelsBeforeAnchor === 0) {
          return {
            balance: pureAmount,
            confidence: 'high',
            matchedRule: `锚点「${anchorHit.anchor}」下行直接匹配`,
            candidates,
            cityHint,
            rawLines: lines,
          };
        }
        continue;
      }

      // 同行有多个金额（例如 "¥ 118.26  ¥ 0" 被 OCR 合并成一行）
      const lineAmounts = extractAmountsFromLine(nextLine).filter((x) => x.hasCurrencyHint);
      if (lineAmounts.length >= 2) {
        const targetIdx = sameLineHasSecondLabel
          ? 0
          : Math.min(headerLabelsBeforeAnchor, lineAmounts.length - 1);
        return {
          balance: lineAmounts[targetIdx].value,
          confidence: 'high',
          matchedRule: `双栏并排金额行匹配（第 ${targetIdx + 1} 列）`,
          candidates,
          cityHint,
          rawLines: lines,
        };
      }

      // 如果还没遇到任何金额，且当前行像另一个字段标签（例如华润的 "当前应缴费用（元）"）
      if (followingAmounts.length === 0 && isLikelyFieldLabel(nextLine)) {
        skippedLabels += 1;
        continue;
      }

      // 已经采集到金额后遇到无关文案则停止扫描
      if (followingAmounts.length > 0) {
        break;
      }
    }

    if (followingAmounts.length > 0) {
      const targetIndex =
        headerLabelsBeforeAnchor > 0 && followingAmounts.length > headerLabelsBeforeAnchor
          ? headerLabelsBeforeAnchor
          : 0;
      return {
        balance: followingAmounts[targetIndex],
        confidence: 'high',
        matchedRule: `双栏队列对齐匹配（锚点「${anchorHit.anchor}」）`,
        candidates,
        cityHint,
        rawLines: lines,
      };
    }
  }

  // 策略 C：兜底——未找到明确锚点，但页面上带有 ¥ 符号的金额极少（优先取第一个非零带小数金额）
  const decimalCandidates = candidates.filter((v) => Math.abs(v) > 0 && !Number.isInteger(v));
  if (decimalCandidates.length === 1) {
    return {
      balance: decimalCandidates[0],
      confidence: 'medium',
      matchedRule: '未命中标签，按唯一带小数金额兜底推测',
      candidates,
      cityHint,
      rawLines: lines,
    };
  }

  return {
    balance: candidates.length === 1 ? candidates[0] : null,
    confidence: 'low',
    matchedRule: '未命中明确余额标签，请从候选中点选或手动确认',
    candidates,
    cityHint,
    rawLines: lines,
  };
}
