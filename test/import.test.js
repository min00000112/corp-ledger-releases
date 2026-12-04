const assert = require('assert');
const path = require('path');
const { readTable } = require('../src/reader');
const L = require('../src/renderer/import-logic');
const F = (f) => path.join(__dirname, 'fixtures', f);
(async () => {
  // 통장
  let [sh] = await readTable(F('bank.xlsx'));
  let h = L.detectHeader(sh.rows);
  assert.strictEqual(h, 3, 'bank header row');
  let t = L.guessType(sh.rows[h], sh.rows[h + 1]);
  assert.strictEqual(t, 'bank');
  let m = L.autoMap(sh.rows[h], t);
  console.log('bank map', m);
  let rows = L.buildRows(sh.rows, h, t, m, { year: 2026 });
  assert.strictEqual(rows.length, 6, '합계 행 제외');
  assert.strictEqual(rows[0].date, '2026-11-03'); assert.strictEqual(rows[0].inAmt, 3300000);
  assert.strictEqual(rows[1].outAmt, 55000);
  assert.notStrictEqual(rows[3].key, rows[4].key, '같은 날 같은 금액도 잔액으로 구분');
  const hints = { rules: [], partnerAccounts: {} };
  assert.strictEqual(L.suggestAccount(rows[1], t, hints).code, '814');
  assert.strictEqual(L.suggestAccount(rows[2], t, hints).code, '819');
  assert.strictEqual(L.suggestAccount(rows[3], t, hints).code, '802');
  assert.strictEqual(L.suggestAccount(rows[5], t, hints).code, '901');
  // 홈택스 매출 xls
  [sh] = await readTable(F('hometax_sales.xls'));
  h = L.detectHeader(sh.rows);
  assert.strictEqual(h, 2);
  t = L.guessType(sh.rows[h], sh.rows[h + 1], '123-45-67891');
  assert.strictEqual(t, 'invoice_sale');
  m = L.autoMap(sh.rows[h], t);
  console.log('inv map', m);
  assert.strictEqual(m.bizno, 8); assert.strictEqual(m.partner, 10);
  rows = L.buildRows(sh.rows, h, t, m, {});
  assert.strictEqual(rows.length, 2);
  assert.deepStrictEqual([rows[0].supply, rows[0].vat, rows[0].bizNo, rows[0].partnerName], [3000000, 300000, '2208162517', '(주)가나상사']);
  assert.strictEqual(L.guessType(sh.rows[h], sh.rows[h + 1], '') , 'invoice_purchase');
  // 카드 CSV (EUC-KR)
  for (const f of ['card.csv', 'card_euckr.csv']) {
    [sh] = await readTable(F(f));
    h = L.detectHeader(sh.rows);
    t = L.guessType(sh.rows[h], sh.rows[h + 1]);
    assert.strictEqual(t, 'card', f);
    m = L.autoMap(sh.rows[h], t);
    rows = L.buildRows(sh.rows, h, t, m, {});
    assert.strictEqual(rows.length, 3, f);
    assert.deepStrictEqual([rows[1].memo, rows[1].amount, rows[1].vat, rows[1].supply], ['GS칼텍스 역삼주유소', 88000, 8000, 80000]);
    assert.strictEqual(L.suggestAccount(rows[1], t, hints).code, '822');
    assert.strictEqual(L.suggestAccount(rows[0], t, hints).code, '811');
  }
  // 날짜 형식
  assert.strictEqual(L.parseDate('2026.1.5'), '2026-01-05');
  assert.strictEqual(L.parseDate('20260105'), '2026-01-05');
  assert.strictEqual(L.parseDate(46000), '2025-12-09');
  assert.strictEqual(L.parseDate('01/05', 2026), '2026-01-05');
  assert.strictEqual(L.parseDate('합계'), null);
  assert.strictEqual(L.parseAmount('(1,000)'), -1000);

  // DB 저장·중복
  const { Ledger } = require('../src/db');
  const db = await Ledger.open(null);
  const items = [
    { kind: 'entry', row: 5, data: { date: '2026-11-03', description: '입금', import_key: 'k1', lines: [{ account_code: '103', debit: 3300000 }, { account_code: '108', credit: 3300000 }] }, partner: { name: '(주)가나상사', biz_no: '2208162517' }, rule: { keyword: '(주)가나상사', dir: 'in', account_code: '108' } },
    { kind: 'sales', row: 4, data: { date: '2026-11-03', vat_code: '11', supply: 3000000, vat: 300000, settle: '2', account_code: '412', e_invoice: 1, import_key: 'k2' }, partner: { name: '(주)가나상사', biz_no: '220-81-62517' } },
  ];
  const r = db.saveImport(items);
  assert.deepStrictEqual(r, { saved: 2, newPartners: 1 });
  const chk = db.importCheck(['k1', 'k2', 'k3'], [{ i: 0, date: '2026-11-03', account_code: '103', debit: 3300000, credit: 0 }]);
  assert.deepStrictEqual(chk.dup.sort(), ['k1', 'k2']);
  assert.deepStrictEqual(chk.sim, [], '불러온 전표는 유사 검사에서 제외');
  const hn = db.importHints();
  assert.strictEqual(hn.rules[0].account_code, '108');
  const pid = db.listPartners()[0].id;
  assert.strictEqual(hn.partnerAccounts[pid].in, '412');
  assert.throws(() => db.saveImport([{ kind: 'entry', row: 9, data: { date: '2026-11-04', lines: [{ account_code: '103', debit: 1 }, { account_code: '', credit: 1 }] } }]), /9행/);
  assert.strictEqual(db.listEntries({}).length, 2, '실패 시 전체 취소');

  // 농협·우리은행형: 거래기록사항/기재내용 + 이체메모·거래메모 (가상의 이름)
  {
    const rows = [['입출금거래내역조회'], [], ['구분', '거래일자', '출금금액(원)', '입금금액(원)', '거래 후 잔액(원)', '거래내용', '거래기록사항', '거래점', '거래시간', '이체메모', '거래메모'],
      ['1', '2026/11/30', 300000, '', 1000, 'G-국민은행', '국민가상물류', '본점', '10:00:00', '11월분', '11월분'],
      ['2', '2026/11/29', 200000, '', 1300, 'G-카카오', '홍길동 운송료', '본점', '10:00:00', '', ''],
      ['3', '2026/11/28', 50000, '', 1500, '인터넷당행', '세종회차비', '본점', '10:00:00', '', ''],
      ['4', '2026/11/27', 2000000, '', 1550, '인터넷당행', '김가상 급여', '본점', '10:00:00', '10월', '10월'],
      ['5', '2026/11/26', 80000, '', 3550, 'G-우리은행', '8월세종', '본점', '10:00:00', '', '']];
    const h2 = L.detectHeader(rows); assert.strictEqual(h2, 2);
    const t2 = L.guessType(rows[h2], rows[h2 + 1]); assert.strictEqual(t2, 'bank');
    const m2 = L.autoMap(rows[h2], t2);
    assert.strictEqual(m2.bankpartner, 6); assert.strictEqual(m2.out, 2); assert.strictEqual(m2.memo2, 9); assert.strictEqual(m2.memo3, 10);
    const r2 = L.buildRows(rows, h2, t2, m2, {});
    assert.strictEqual(r2[0].memo, '국민가상물류 · 11월분 · G-국민은행');
    assert.deepStrictEqual(L.splitBankText(r2[0].bankPartner), { name: '가상물류', desc: '', payroll: false });
    assert.strictEqual(L.splitBankText(r2[1].bankPartner).name, '홍길동');
    assert.strictEqual(L.ruleKeyword(r2[1]), '운송료');
    assert.strictEqual(L.splitBankText(r2[2].bankPartner).name, '', '회차비는 거래처 아님');
    assert.strictEqual(L.splitBankText(r2[3].bankPartner).payroll, true);
    const H = { rules: [], partnerAccounts: {} };
    assert.strictEqual(L.suggestAccount(r2[1], t2, H, null).code, '824');
    assert.strictEqual(L.suggestAccount(r2[3], t2, H, null).code, '802');
    assert.notStrictEqual(L.suggestAccount(r2[4], t2, H, null).code, '819', '8월세종은 월세 아님');
    const ps = [{ id: 7, name: '(주)가상물류' }];
    assert.strictEqual(L.matchPartner('국민가상물류', ps).id, 7);
    assert.strictEqual(L.suggestAccount(r2[0], t2, { rules: [], partnerAccounts: { 7: { out: '824' } }, apPartners: [] }, ps[0]).code, '824');
    assert.strictEqual(L.suggestAccount(r2[0], t2, { rules: [], partnerAccounts: {}, apPartners: [7] }, ps[0]).code, '251');
    assert.strictEqual(L.suggestAccount(r2[1], t2, { rules: [{ keyword: '운송료', dir: 'out', account_code: '533' }] }, null).code, '533');
  }
  console.log('불러오기 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
