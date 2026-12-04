const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ExternalBackup } = require('../src/backup');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bk-'));
const data = path.join(tmp, 'data'); const out = path.join(tmp, 'usb');
fs.mkdirSync(data); fs.mkdirSync(out);
fs.writeFileSync(path.join(data, 'a.sqlite'), 'A1'); fs.writeFileSync(path.join(data, 'b.sqlite'), 'B1');
let saved = 0;
const mk = () => new ExternalBackup({ configPath: path.join(data, 'backup.json'), beforeCopy: () => saved++,
  companies: () => [{ id: 'c1', name: '(주)가나:상사', file: path.join(data, 'a.sqlite') }, { id: 'c2', name: '', file: path.join(data, 'b.sqlite') }] });
let b = mk();
assert.ok(b.run('x').error, '폴더 없으면 오류');
assert.strictEqual(b.runDailyIfDue(), null);
b.set({ folder: out, keep: 3 });
const d = (day, h) => new Date(2026, 11, day, h, 0);
assert.ok(b.runDailyIfDue(d(1, 9)).ok);
assert.strictEqual(b.runDailyIfDue(d(1, 15)), null, '같은 날 두 번 안 함');
const dirA = path.join(out, '법인장부 백업', '(주)가나_상사');
assert.deepStrictEqual(fs.readdirSync(dirA), ['(주)가나_상사_2026-12-01_0900.sqlite']);
assert.ok(fs.existsSync(path.join(out, '법인장부 백업', '회사_c2')));
for (let i = 2; i <= 6; i++) b.run('t', d(i, 9));
assert.strictEqual(fs.readdirSync(dirA).length, 3, '최근 3개만 보관');
assert.strictEqual(fs.readdirSync(dirA)[0], '(주)가나_상사_2026-12-04_0900.sqlite');
assert.strictEqual(fs.readFileSync(path.join(dirA, fs.readdirSync(dirA)[2]), 'utf8'), 'A1');
assert.ok(saved >= 6, '복사 전에 저장');
// 설정 유지 + 끌 때 백업
b = mk(); assert.strictEqual(b.get().keep, 3); assert.ok(b.runOnExit().ok);
b.set({ onExit: false }); assert.strictEqual(b.runOnExit(), null);
// USB 빠짐
fs.rmSync(out, { recursive: true });
const r = b.run('t');
assert.ok(r.error.includes('찾을 수 없습니다')); assert.strictEqual(mk().get().last.ok, false);
fs.rmSync(tmp, { recursive: true });
console.log('백업 테스트 통과');
