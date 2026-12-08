const assert = require('assert');
const path = require('path');
const { readTable } = require('../src/reader');
const T = require('../src/renderer/taxinv-logic');
(async () => {
  const [sh] = await readTable(path.join(__dirname, 'fixtures', 'hometax_sales.xls'));
  const hx = T.parseHometax(sh.rows);
  assert.strictEqual(hx.length, 2);
  assert.strictEqual(hx[0].buyerBiz, '2208162517'); assert.strictEqual(hx[0].buyerName, '(주)가나상사');
  assert.strictEqual(hx[0].supplierName, '(주)샘플테크'); assert.strictEqual(hx[0].supply, 3000000); assert.strictEqual(hx[0].tax, 300000);
  assert.strictEqual(T.guessSide(hx, '123-45-67891', ''), 'sale');
  assert.strictEqual(T.guessSide(hx, '', '전자세금계산서 목록조회 (매출)'), 'sale');
  assert.deepStrictEqual(T.period(hx), { from: '2026-11-01', to: '2026-11-30' });
  const extra = { ...hx[0], date: '2026-11-25', approval: 'x3', buyerBiz: '9998887777', buyerName: '새거래처', supply: 500000, tax: 50000, total: 550000 };
  const extra2 = { ...hx[0], date: '2026-11-10', approval: 'x4', supply: 200000, tax: 20000, total: 220000 };
  const book = [
    { id: 1, date: '2026-11-03', biz_no: '220-81-62517', partner_name: '가나상사', supply: 3000000, vat: 300000 }, // 일치
    { id: 2, date: '2026-11-20', biz_no: '', partner_name: '마바물산', supply: 1000000, vat: 90000 }, // 금액 다름(번호 없음 → 이름)
    { id: 3, date: '2026-11-12', biz_no: '2208162517', partner_name: '(주)가나상사', supply: 200000, vat: 20000 }, // 날짜 다름
    { id: 4, date: '2026-11-28', biz_no: '1112223333', partner_name: '미발행처', supply: 70000, vat: 7000 }, // 홈택스에 없음
  ];
  const r = T.reconcile([...hx, extra, extra2], book, 'sale');
  const by = (s) => r.filter((x) => x.status === s);
  assert.strictEqual(by('ok').length, 1); assert.strictEqual(by('ok')[0].book.id, 1);
  assert.strictEqual(by('date').length, 1); assert.strictEqual(by('date')[0].book.id, 3);
  assert.strictEqual(by('amount').length, 1); assert.strictEqual(by('amount')[0].book.id, 2); assert.ok(by('amount')[0].note.includes('세액'));
  assert.strictEqual(by('nobook').length, 1); assert.strictEqual(by('nobook')[0].hx.approval, 'x3');
  assert.strictEqual(by('nohometax').length, 1); assert.strictEqual(by('nohometax')[0].book.id, 4);
  // 매입 목록: 우리가 공급받는자
  const pur = T.parseHometax([['작성일자', '승인번호', '공급자사업자등록번호', '상호', '공급받는자사업자등록번호', '상호', '공급가액', '세액'], ['20261105', 'a', '555-55-55555', '공급사', '123-45-67891', '우리', '-100,000', '-10,000'], ['합계', '', '', '', '', '', '0', '0']]);
  assert.strictEqual(pur.length, 1); assert.strictEqual(pur[0].supply, -100000); assert.strictEqual(pur[0].date, '2026-11-05');
  assert.strictEqual(T.guessSide(pur, '1234567891', ''), 'purchase');
  console.log('세금계산서 대조 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
