'use strict';
// 급여 계산: 4대보험(근로자·사업주), 근로소득 간이세액(산식), 지방소득세
// 기준: 2026년 요율 (국민연금 9.5%, 건강보험 7.19%, 장기요양 건강보험료의 13.14%(소득 대비 0.9448%), 고용보험 실업급여 0.9%)

const RATES = {
  np: 0.0475,                // 국민연금 근로자(=사업주) 부담률
  hi: 0.03595,               // 건강보험 근로자(=사업주)
  ltcOfHi: 0.9448 / 7.19,    // 장기요양 = 건강보험료 × 13.14%
  ei: 0.009,                 // 고용보험 실업급여 근로자(=사업주)
  eiEmployerExtra: 0.0025,   // 고용안정·직업능력개발 (150인 미만)
};
// 국민연금 기준소득월액 상·하한
function npLimits(ym) {
  return ym >= '2026-07' ? { min: 410000, max: 6590000 } : { min: 400000, max: 6370000 };
}
const floor10 = (v) => Math.floor(Math.round(v * 1000) / 10000) * 10; // 부동소수 오차 보정 후 10원 미만 절사

// 근로소득공제 (연)
function earnedDeduction(t) {
  let d;
  if (t <= 5000000) d = t * 0.7;
  else if (t <= 15000000) d = 3500000 + (t - 5000000) * 0.4;
  else if (t <= 45000000) d = 7500000 + (t - 15000000) * 0.15;
  else if (t <= 100000000) d = 12000000 + (t - 45000000) * 0.05;
  else d = 14750000 + (t - 100000000) * 0.02;
  return Math.min(d, 20000000);
}
// 간이세액표 특별소득공제 등 (공제대상가족 수별)
function specialDeduction(t, fam) {
  const n = fam >= 3 ? 3 : fam;
  const base = { 1: 3100000, 2: 3600000, 3: 5000000 }[n];
  const extra40 = n === 3 ? Math.max(0, t - 40000000) * 0.04 : 0;
  if (t <= 30000000) return base + t * { 1: 0.04, 2: 0.04, 3: 0.07 }[n] + extra40;
  if (t <= 45000000) return base + t * { 1: 0.04, 2: 0.04, 3: 0.07 }[n] - (t - 30000000) * 0.05 + extra40;
  if (t <= 70000000) return base + t * { 1: 0.015, 2: 0.02, 3: 0.05 }[n] + extra40;
  if (t <= 120000000) return base + t * { 1: 0.005, 2: 0.01, 3: 0.03 }[n] + extra40;
  return 0;
}
// 종합소득세 기본세율
function incomeTaxByBase(b) {
  const T = [[14000000, 0.06, 0], [50000000, 0.15, 1260000], [88000000, 0.24, 5760000], [150000000, 0.35, 15440000],
    [300000000, 0.38, 19940000], [500000000, 0.40, 25940000], [1000000000, 0.42, 35940000], [Infinity, 0.45, 65940000]];
  for (const [lim, r, q] of T) if (b <= lim) return Math.max(0, b * r - q);
  return 0;
}
// 근로소득세액공제
function earnedCredit(tax, t) {
  let c = tax <= 1300000 ? tax * 0.55 : 715000 + (tax - 1300000) * 0.3;
  let lim;
  if (t <= 33000000) lim = 740000;
  else if (t <= 70000000) lim = Math.max(660000, 740000 - (t - 33000000) * 0.008);
  else if (t <= 120000000) lim = Math.max(500000, 660000 - (t - 70000000) * 0.5);
  else lim = Math.max(200000, 500000 - (t - 120000000) * 0.5);
  return Math.min(c, lim);
}
// 월 간이세액 (산식에 따른 계산값)
function monthlyIncomeTax(monthlyTaxable, family = 1, children = 0, npMonthly = 0) {
  if (monthlyTaxable <= 1060000) return 0; // 간이세액표상 과세 시작 전 구간
  // 간이세액표는 구간 중간값으로 계산 (300만원 미만 1만원, 1천만원 이하 2만원 단위)
  let mid = monthlyTaxable;
  if (monthlyTaxable < 3000000) mid = Math.floor(monthlyTaxable / 10000) * 10000 + 5000;
  else if (monthlyTaxable <= 10000000) mid = 3000000 + Math.floor((monthlyTaxable - 3000000) / 20000) * 20000 + 10000;
  const t = mid * 12;
  const fam = Math.max(1, family);
  const base = t - earnedDeduction(t) - 1500000 * fam - npMonthly * 12 - specialDeduction(t, fam);
  if (base <= 0) return 0;
  const tax = incomeTaxByBase(base);
  let annual = tax - earnedCredit(tax, t);
  let m = annual / 12;
  // 자녀세액공제 (8~20세 자녀)
  if (children >= 1) m -= children === 1 ? 12500 : children === 2 ? 29160 : 29160 + (children - 2) * 25000;
  return Math.max(0, floor10(m));
}

// emp: {kind:'임원'|'직원', family, children, ins_base, np_on, hi_on, ei_on, tax_rate(80|100|120)}
// pay: {base, allowance, meal, other_nt}
function calcPay(emp, pay, ym, opts = {}) {
  const base = Math.round(pay.base || 0), allowance = Math.round(pay.allowance || 0);
  const meal = Math.round(pay.meal || 0), otherNt = Math.round(pay.other_nt || 0);
  const gross = base + allowance + meal + otherNt;
  const nonTax = Math.min(meal, 200000) + otherNt;
  const taxable = gross - nonTax;
  const insBase = emp.ins_base > 0 ? emp.ins_base : taxable;
  const lim = npLimits(ym);
  const npBase = Math.min(lim.max, Math.max(lim.min, Math.floor(insBase / 1000) * 1000));
  const np = emp.np_on === 0 ? 0 : floor10(npBase * RATES.np);
  const hi = emp.hi_on === 0 ? 0 : floor10(insBase * RATES.hi);
  const ltc = emp.hi_on === 0 ? 0 : floor10(hi * RATES.ltcOfHi);
  const ei = emp.ei_on === 0 || emp.kind === '임원' ? 0 : floor10(insBase * RATES.ei);
  let incomeTax = monthlyIncomeTax(taxable, emp.family || 1, emp.children || 0, np);
  const rate = Number(emp.tax_rate || 100);
  if (rate !== 100) incomeTax = floor10(incomeTax * rate / 100);
  if (pay.income_tax_override !== undefined && pay.income_tax_override !== null && pay.income_tax_override !== '') incomeTax = Math.round(pay.income_tax_override);
  const localTax = floor10(incomeTax * 0.1);
  const deductions = np + hi + ltc + ei + incomeTax + localTax;
  const iaRate = Number(opts.iaRate || 0) / 100;
  return {
    base, allowance, meal, other_nt: otherNt, gross, non_tax: nonTax, taxable,
    np, hi, ltc, ei, income_tax: incomeTax, local_tax: localTax, deductions, net: gross - deductions,
    er_np: np, er_hi: hi, er_ltc: ltc,
    er_ei: emp.ei_on === 0 || emp.kind === '임원' ? 0 : floor10(insBase * (RATES.ei + RATES.eiEmployerExtra)),
    er_ia: floor10(taxable * iaRate),
  };
}

// 법인세 (각 사업연도 소득) 세율: 2026.1.1 이후 개시 사업연도부터 10/20/22/25%
function corporateTax(base, fyStart) {
  if (base <= 0) return 0;
  const T = fyStart >= '2026-01-01'
    ? [[200000000, 0.10, 0], [20000000000, 0.20, 20000000], [300000000000, 0.22, 420000000], [Infinity, 0.25, 9420000000]]
    : [[200000000, 0.09, 0], [20000000000, 0.19, 20000000], [300000000000, 0.21, 420000000], [Infinity, 0.24, 9420000000]];
  for (const [lim, r, q] of T) if (base <= lim) return Math.floor(base * r - q);
  return 0;
}

module.exports = { RATES, calcPay, monthlyIncomeTax, corporateTax, npLimits };
