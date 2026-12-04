const assert = require('assert');
const { Ledger } = require('../src/db');
const P = require('../src/payroll');
(async () => {
  // 간이세액 산식: 국세청 표와 근사 (±3%)
  const near = (a, b, pct) => Math.abs(a - b) / b <= pct;
  const np = (s) => Math.floor(Math.min(6370000, s) * 0.0475 / 10) * 10;
  assert.ok(near(P.monthlyIncomeTax(2000000, 1, 0, np(2000000)), 19520, 0.03));
  assert.ok(near(P.monthlyIncomeTax(3000000, 1, 0, np(3000000)), 61110, 0.03));
  assert.strictEqual(P.monthlyIncomeTax(1000000, 1, 0, 0), 0);
  // 4대보험 (2026.7 이후)
  const c = P.calcPay({ kind: '직원', family: 1, children: 0 }, { base: 3000000, meal: 200000 }, '2026-12');
  assert.strictEqual(c.taxable, 3000000); assert.strictEqual(c.non_tax, 200000);
  assert.strictEqual(c.np, 142500); assert.strictEqual(c.hi, 107850); assert.strictEqual(c.ltc, 14170); assert.strictEqual(c.ei, 27000);
  assert.strictEqual(c.local_tax, Math.floor(c.income_tax * 0.1 / 10) * 10);
  assert.strictEqual(c.net, c.gross - c.deductions);
  // 임원: 고용보험 없음
  assert.strictEqual(P.calcPay({ kind: '임원' }, { base: 5000000 }, '2026-12').ei, 0);
  // 국민연금 상한
  assert.strictEqual(P.calcPay({}, { base: 10000000 }, '2026-12').np, Math.floor(6590000 * 0.0475 / 10) * 10);
  assert.strictEqual(P.calcPay({}, { base: 10000000 }, '2026-03').np, Math.floor(6370000 * 0.0475 / 10) * 10);
  // 법인세
  assert.strictEqual(P.corporateTax(300000000, '2026-01-01'), 40000000);
  assert.strictEqual(P.corporateTax(300000000, '2025-01-01'), 37000000);
  assert.strictEqual(P.corporateTax(100000000, '2026-01-01'), 10000000);

  const l = await Ledger.open(null);
  const e1 = l.saveEmployee({ name: '김대표', kind: '임원', base: 5000000, family: 2 });
  const e2 = l.saveEmployee({ name: '이직원', base: 3000000, meal: 200000, hire_date: '2026-03-02' });
  l.saveEmployee({ name: '퇴사자', base: 2500000, hire_date: '2025-01-01', leave_date: '2026-10-31' });
  assert.strictEqual(l.payrollPreview('2026-12').length, 2, '퇴사자 제외');
  assert.strictEqual(l.payrollPreview('2026-02').length, 2, '입사 전 직원 제외, 퇴사 전 직원 포함');
  const prev = l.payrollPreview('2026-12', { [e2]: { allowance: 100000 } });
  assert.strictEqual(prev.find((x) => x.employee_id === e2).gross, 3300000);
  l.savePayroll('2026-12', '2026-12-25', { [e2]: { allowance: 100000 } });
  assert.throws(() => l.savePayroll('2026-12', '2026-12-25'), /이미 확정/);
  const run = l.getPayroll('2026-12');
  assert.strictEqual(run.lines.length, 2);
  const tb = l.trialBalance('2026-12-31');
  assert.strictEqual(tb.totals.d, tb.totals.c);
  const led254 = l.ledger('254', '2026-01-01', '2026-12-31');
  assert.strictEqual(led254.closing, run.lines.reduce((s, x) => s + x.deductions, 0));
  assert.strictEqual(l.ledger('801', '2026-01-01', '2026-12-31').closing, 5000000);
  const ws = l.withholdingSummary(2026);
  assert.strictEqual(ws[0].cnt, 2);
  l.deletePayroll('2026-12');
  assert.strictEqual(l.listEntries({}).length, 0);
  l.savePayroll('2026-11', '2026-11-25');
  assert.throws(() => l.deleteEmployee(e1), /급여 기록/);

  // 법인세 예상
  const l2 = await Ledger.open(null);
  l2.saveEntry({ date: '2026-03-01', lines: [{ account_code: '103', debit: 500000000 }, { account_code: '412', credit: 500000000 }] });
  l2.saveEntry({ date: '2026-03-02', lines: [{ account_code: '819', debit: 200000000 }, { account_code: '103', credit: 200000000 }] });
  l2.saveEntry({ date: '2026-08-31', lines: [{ account_code: '136', debit: 10000000 }, { account_code: '103', credit: 10000000 }] });
  const ct = l2.corporateTaxEstimate('2026-01-01', { add: 5000000 });
  assert.strictEqual(ct.base, 305000000);
  assert.strictEqual(ct.tax, 20000000 + 105000000 * 0.2);
  assert.strictEqual(ct.local, 4100000);
  assert.strictEqual(ct.payable, ct.total - 10000000);
  l2.createCorporateTaxEntry('2026-01-01', { add: 5000000 });
  assert.strictEqual(l2.ledger('261', '2026-01-01', '2026-12-31').closing, ct.total - 10000000);
  assert.strictEqual(l2.ledger('136', '2026-01-01', '2026-12-31').closing, 0);
  const bs = l2.balanceSheet('2026-12-31'); assert.ok(bs.balanced);

  // 채권 연령
  const l3 = await Ledger.open(null);
  const p = l3.savePartner({ name: 'A', terms_days: 30 });
  l3.saveEntry({ date: '2026-08-01', partner_id: p, lines: [{ account_code: '108', debit: 1000000 }, { account_code: '401', credit: 1000000 }] });
  l3.saveEntry({ date: '2026-11-20', partner_id: p, lines: [{ account_code: '108', debit: 500000 }, { account_code: '401', credit: 500000 }] });
  l3.saveEntry({ date: '2026-12-01', partner_id: p, lines: [{ account_code: '103', debit: 700000 }, { account_code: '108', credit: 700000 }] });
  const ag = l3.aging('ar', '2026-12-04');
  assert.strictEqual(ag[0].balance, 800000);
  assert.strictEqual(ag[0].d30, 500000);   // 11/20분
  assert.strictEqual(ag[0].over, 0);
  assert.strictEqual(ag[0].d180, 300000);  // 8/1분 중 남은 30만 (125일)
  assert.strictEqual(ag[0].overdue, 300000);
  assert.strictEqual(ag[0].oldest, '2026-08-01');
  console.log('급여·법인세·채권 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
