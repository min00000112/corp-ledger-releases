// 두 PC가 같은 장부 파일을 쓰는 경우: 저장 전에 다시 읽어서 서로 덮어쓰지 않아야 함
const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { Ledger } = require('../src/db');
(async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sh-')), 'l.sqlite');
  const A = await Ledger.open(f); A.saveSettings({ company_name: 'X' });
  const st = fs.statSync(f).mtimeMs;
  const B = await Ledger.open(f);
  assert.strictEqual(fs.statSync(f).mtimeMs, st, '여는 것만으로는 저장하지 않음');
  A.savePartner({ name: 'A1' }); B.savePartner({ name: 'B1' }); A.savePartner({ name: 'A2' });
  A.saveEntry({ date: '2026-12-01', lines: [{ account_code: '101', debit: 1000 }, { account_code: '401', credit: 1000 }] });
  B.saveEntry({ date: '2026-12-01', lines: [{ account_code: '101', debit: 2000 }, { account_code: '401', credit: 2000 }] });
  const C = await Ledger.open(f);
  assert.deepStrictEqual(C.listPartners().map((p) => p.name).sort(), ['A1', 'A2', 'B1']);
  assert.strictEqual(C.listEntries({ from: '2026-01-01', to: '2026-12-31' }).length, 2);
  assert.strictEqual(A.reloadIfChanged(), true); assert.strictEqual(A.listPartners().length, 3);
  assert.strictEqual(A.reloadIfChanged(), false);
  console.log('공유 폴더 테스트 통과');
})().catch((e) => { console.error(e); process.exit(1); });
