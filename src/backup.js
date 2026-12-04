// 지정한 폴더(USB·NAS·OneDrive·구글드라이브 폴더 등)로 자동 백업
'use strict';
const path = require('path');
const fs = require('fs');

const pad = (n) => String(n).padStart(2, '0');
const stamp = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_').replace(/\s+/g, ' ').trim() || '회사';

const DEFAULTS = { folder: '', daily: true, onExit: true, keep: 30, last: null };

class ExternalBackup {
  // opts: { configPath, companies: () => [{id, name, file(절대경로)}], beforeCopy: () => void }
  constructor(opts) { this.o = opts; this.cfg = this.load(); }
  load() {
    try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(this.o.configPath, 'utf8')) }; } catch { return { ...DEFAULTS }; }
  }
  save() {
    const tmp = this.o.configPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.cfg, null, 2));
    fs.renameSync(tmp, this.o.configPath);
  }
  get() { return { ...this.cfg }; }
  set(patch) {
    const c = this.cfg;
    if (patch.folder !== undefined) c.folder = String(patch.folder || '');
    if (patch.daily !== undefined) c.daily = !!patch.daily;
    if (patch.onExit !== undefined) c.onExit = !!patch.onExit;
    if (patch.keep !== undefined) c.keep = Math.min(365, Math.max(1, Math.round(Number(patch.keep) || 30)));
    this.save();
    return this.get();
  }
  // 회사마다 <폴더>/법인장부 백업/<회사명>/<회사명>_YYYY-MM-DD_HHMM.sqlite 로 복사하고 오래된 것은 지움
  run(reason, now = new Date()) {
    const c = this.cfg;
    if (!c.folder) return { error: '백업 폴더를 먼저 지정하세요.' };
    let result;
    try {
      if (!fs.existsSync(c.folder)) throw new Error(`백업 폴더를 찾을 수 없습니다: ${c.folder} (USB·외장 드라이브가 연결돼 있는지 확인하세요)`);
      if (this.o.beforeCopy) this.o.beforeCopy();
      const root = path.join(c.folder, '법인장부 백업');
      const files = [];
      for (const co of this.o.companies()) {
        if (!fs.existsSync(co.file)) continue;
        const nm = safeName(co.name || `회사_${co.id}`);
        const dir = path.join(root, nm);
        fs.mkdirSync(dir, { recursive: true });
        let target = path.join(dir, `${nm}_${stamp(now)}.sqlite`);
        // 같은 분에 두 번 백업하면 덮어씀 (원본과 같은 내용)
        const tmp = target + '.part';
        fs.copyFileSync(co.file, tmp);
        fs.renameSync(tmp, target);
        files.push(target);
        const olds = fs.readdirSync(dir).filter((f) => f.startsWith(`${nm}_`) && /_\d{4}-\d{2}-\d{2}_\d{4}\.sqlite$/.test(f)).sort();
        while (olds.length > c.keep) fs.unlinkSync(path.join(dir, olds.shift()));
      }
      result = { ok: true, time: now.toISOString(), reason, files: files.length, folder: root, message: `${files.length}개 회사 백업 완료` };
    } catch (e) {
      result = { ok: false, time: now.toISOString(), reason, message: e.message };
    }
    c.last = result;
    if (result.ok) c.lastOkDay = today(now);
    try { this.save(); } catch { /* 설정 저장 실패는 무시 */ }
    return result.ok ? { ok: result } : { error: result.message, last: result };
  }
  // 켤 때: 하루 1회 (오늘 아직 성공한 백업이 없으면)
  runDailyIfDue(now = new Date()) {
    if (!this.cfg.folder || !this.cfg.daily || this.cfg.lastOkDay === today(now)) return null;
    return this.run('하루 1회', now);
  }
  runOnExit() {
    if (!this.cfg.folder || !this.cfg.onExit) return null;
    return this.run('종료할 때');
  }
}

module.exports = { ExternalBackup, stamp, safeName };
