const assert = require('assert');
const { Ledger } = require('../src/db');
(async () => {
  const l = await Ledger.open(null);
  // 자본금 납입
  l.saveEntry({ date: '2025-01-02', description: '자본금 납입', lines: [
    { account_code: '103', debit: 10000000 }, { account_code: '331', credit: 10000000 }] });
  // 전년도 매출 (이월이익잉여금 검증)
  l.saveQuickEntry({ date: '2025-06-01', direction: 'income', account_code: '412', pay_account: '103', amount: 1100000, vat_mode: '포함', vat_type: '과세', evidence: '세금계산서' });
  const pid = l.savePartner({ name: '(주)테스트상사', biz_no: '123-45-67890' });
  // 당해 매출 220만(VAT 포함)
  const s1 = l.saveQuickEntry({ date: '2026-01-15', direction: 'income', account_code: '401', pay_account: '108', amount: 2200000, vat_mode: '포함', vat_type: '과세', evidence: '세금계산서', partner_id: pid, description: '상품 판매' });
  // 비용 33만(VAT 포함, 카드)
  l.saveQuickEntry({ date: '2026-02-10', direction: 'expense', account_code: '830', pay_account: '253', amount: 330000, vat_mode: '포함', vat_type: '과세', evidence: '신용카드', description: '사무용품' });
  // 불공제 기업업무추진비 11만
  l.saveQuickEntry({ date: '2026-02-11', direction: 'expense', account_code: '813', pay_account: '101', amount: 110000, vat_mode: '포함', vat_type: '불공제', evidence: '신용카드' });
  // 면세 급여성 아님: 통신비 별도 VAT 10만 + 1만
  l.saveQuickEntry({ date: '2026-03-05', direction: 'expense', account_code: '814', pay_account: '103', amount: 100000, vat_mode: '별도', vat_type: '과세', evidence: '세금계산서' });

  const e = l.getEntry(s1);
  assert.deepStrictEqual(e.lines.map(x => [x.account_code, x.debit, x.credit]), [['108', 2200000, 0], ['401', 0, 2000000], ['255', 0, 200000]]);

  const v = l.vatReport('2026-01-01', '2026-03-31');
  assert.strictEqual(v.outputVat, 200000);
  assert.strictEqual(v.inputVat, 30000 + 10000);
  assert.strictEqual(v.payable, 160000);
  assert.strictEqual(v.salesInvoices[0].name, '(주)테스트상사');

  const tb = l.trialBalance('2026-03-31');
  assert.strictEqual(tb.totals.d, tb.totals.c, '시산표 합계 불일치');
  assert.strictEqual(tb.totals.db, tb.totals.cb, '시산표 잔액 불일치');

  const is = l.incomeStatement('2026-01-01', '2026-12-31');
  assert.strictEqual(is.sales, 2000000);
  assert.strictEqual(is.sga, 300000 + 110000 + 100000);
  const bs = l.balanceSheet('2026-03-31');
  assert.ok(bs.balanced, `재무상태표 불일치 ${bs.assets.total} vs ${bs.liabilities.total + bs.equity.total}`);
  const re = bs.equity.groups['이익잉여금'].find(r => r.code === '375');
  assert.strictEqual(re.amount, 1000000, '전기 손익이 이월이익잉여금에 반영돼야 함');

  const vid = l.createVatSettlement('2026-01-01', '2026-03-31');
  assert.throws(() => l.createVatSettlement('2026-01-01', '2026-03-31'));
  const v2 = l.vatReport('2026-01-01', '2026-03-31');
  assert.strictEqual(v2.payable, 160000, '정리분개는 신고서 집계에서 제외');
  const bs2 = l.balanceSheet('2026-03-31');
  assert.ok(bs2.balanced);
  assert.strictEqual(l.ledger('261', '2026-01-01', '2026-12-31').closing, 160000);
  assert.strictEqual(l.ledger('255', '2026-01-01', '2026-12-31').closing, 100000, '전년도 미정리분만 남음');

  assert.throws(() => l.saveEntry({ date: '2026-01-01', lines: [{ account_code: '101', debit: 100 }, { account_code: '401', credit: 90 }] }), /일치/);
  const m = l.monthlySummary('2026-01-01', '2026-12-31');
  assert.strictEqual(m.length, 3);
  const led = l.ledger('103', '2026-01-01', '2026-12-31');
  assert.strictEqual(led.opening, 11100000);
  l.deleteEntry(vid);
  console.log('모든 테스트 통과');
})().catch(e => { console.error(e); process.exit(1); });
(async () => {
  const { Ledger } = require('../src/db');
  const l = await Ledger.open(null);
  const p = l.savePartner({ name: 'A상사' });
  assert.strictEqual(l.listPartners()[0].code, '00101');
  // 11 과세매출 외상
  const id = l.saveSalesEntry({ date: '2026-04-03', vat_code: '11', item: '상품', supply: 1000000, vat: 100000, partner_id: p, settle: '2', account_code: '401' });
  assert.deepStrictEqual(l.getEntry(id).lines.map(x => [x.account_code, x.debit, x.credit]), [['108', 1100000, 0], ['401', 0, 1000000], ['255', 0, 100000]]);
  // 57 카과매입 카드
  l.saveSalesEntry({ date: '2026-04-05', vat_code: '57', item: '복사지', supply: 50000, vat: 5000, settle: '4', account_code: '830' });
  // 54 불공 현금
  l.saveSalesEntry({ date: '2026-04-06', vat_code: '54', item: '선물', supply: 100000, vat: 10000, settle: '1', account_code: '813' });
  // 혼합
  l.saveSalesEntry({ date: '2026-04-07', vat_code: '51', item: '비품', supply: 200000, vat: 20000, settle: '3',
    lines: [{ account_code: '212', debit: 200000 }, { account_code: '135', debit: 20000 }, { account_code: '101', credit: 100000 }, { account_code: '253', credit: 120000 }] });
  const r = l.vatReturn('2026-04-01', '2026-06-30');
  assert.strictEqual(r.salesVat, 100000);
  assert.strictEqual(r.p_inv.vat, 30000); // 54 + 51
  assert.strictEqual(r.p_other.vat, 5000);
  assert.strictEqual(r.p_nonded.vat, 10000);
  assert.strictEqual(r.purVat, 25000);
  assert.strictEqual(r.payable, 75000);
  const acc = l.vatReport('2026-04-01', '2026-06-30');
  assert.strictEqual(acc.inputVat, 25000, '장부 대급금과 신고서 매입세액 일치');
  const pb = l.partnerBalances('108', '2026-01-01', '2026-12-31');
  assert.strictEqual(pb.rows[0].closing, 1100000);
  assert.strictEqual(l.ledger('108', '2026-01-01', '2026-12-31', p).closing, 1100000);
  const ds = l.dailySummary('2026-04-01', '2026-04-30');
  const r813 = ds.rows.find(x => x.code === '813');
  assert.strictEqual(r813.d_cash, 110000);
  const r830 = ds.rows.find(x => x.code === '830');
  assert.strictEqual(r830.d_trans, 50000);
  assert.strictEqual(ds.closeCash, -210000);
  assert.strictEqual(l.salesBook('2026-04-01', '2026-06-30', 'purchase').length, 3);
  console.log('매입매출 테스트 통과');
})().catch(e => { console.error(e); process.exit(1); });
