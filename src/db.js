// 법인장부 데이터 계층 (sql.js / SQLite)
'use strict';
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');
const { DEFAULT_ACCOUNTS } = require('./accounts');
const { calcPay, corporateTax } = require('./payroll');
const fmtWon = (n) => Number(n || 0).toLocaleString('ko-KR');

const EXCLUDE_VAT_KIND = '부가세정리';

// 매입매출 유형 코드 (일반적인 회계프로그램 관행)
const VAT_CODES = {
  11: { side: 'sale', name: '과세', type: '과세', evidence: '세금계산서', taxable: true },
  12: { side: 'sale', name: '영세', type: '영세', evidence: '세금계산서', taxable: false },
  13: { side: 'sale', name: '면세', type: '면세', evidence: '계산서', taxable: false },
  14: { side: 'sale', name: '건별', type: '과세', evidence: '없음', taxable: true },
  16: { side: 'sale', name: '수출', type: '영세', evidence: '없음', taxable: false },
  17: { side: 'sale', name: '카과', type: '과세', evidence: '신용카드', taxable: true },
  18: { side: 'sale', name: '카면', type: '면세', evidence: '신용카드', taxable: false },
  22: { side: 'sale', name: '현과', type: '과세', evidence: '현금영수증', taxable: true },
  51: { side: 'purchase', name: '과세', type: '과세', evidence: '세금계산서', taxable: true },
  52: { side: 'purchase', name: '영세', type: '영세', evidence: '세금계산서', taxable: false },
  53: { side: 'purchase', name: '면세', type: '면세', evidence: '계산서', taxable: false },
  54: { side: 'purchase', name: '불공', type: '불공제', evidence: '세금계산서', taxable: true },
  57: { side: 'purchase', name: '카과', type: '과세', evidence: '신용카드', taxable: true },
  58: { side: 'purchase', name: '카면', type: '면세', evidence: '신용카드', taxable: false },
  61: { side: 'purchase', name: '현과', type: '과세', evidence: '현금영수증', taxable: true },
  62: { side: 'purchase', name: '현면', type: '면세', evidence: '현금영수증', taxable: false },
};

// 동기 대기 (저장 재시도용)
const sleepMs = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { const t = Date.now() + ms; while (Date.now() < t) { /* 대기 */ } } };

class Ledger {
  constructor(SQL, db, filePath) {
    this.SQL = SQL;
    this.db = db;
    this.filePath = filePath;
  }

  static async open(filePath) {
    const SQL = await initSqlJs({
      locateFile: (f) => {
        const p = require.resolve('sql.js/dist/' + f);
        return p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
      },
    });
    let db;
    if (filePath && fs.existsSync(filePath)) {
      db = new SQL.Database(fs.readFileSync(filePath));
    } else {
      db = new SQL.Database();
    }
    const l = new Ledger(SQL, db, filePath);
    l._stamp = l.fileStamp();
    l.migrate();
    return l;
  }

  // ---------- low level ----------
  all(sql, params = []) {
    const st = this.db.prepare(sql);
    st.bind(params);
    const rows = [];
    while (st.step()) rows.push(st.getAsObject());
    st.free();
    return rows;
  }
  get(sql, params = []) {
    return this.all(sql, params)[0];
  }
  run(sql, params = []) {
    this.db.run(sql, params);
  }
  lastId() {
    return this.get('SELECT last_insert_rowid() AS id').id;
  }
  tx(fn) {
    if (this._inTx) return fn();
    // 공유 폴더에서 다른 PC가 저장했으면, 덮어쓰지 않도록 먼저 다시 읽음
    this.reloadIfChanged();
    this.db.run('BEGIN');
    this._inTx = true;
    try {
      const r = fn();
      this._inTx = false;
      this.db.run('COMMIT');
      this._dirty = true;
      try { this.save(); } catch (e) {
        // 저장 못한 변경은 다음 작업 때 파일에서 다시 읽어 버림 (파일과 화면이 어긋나지 않게)
        this._stamp = 'unsaved';
        throw new Error(`장부 파일에 저장하지 못했습니다. 방금 입력한 내용은 저장되지 않았습니다. 장부 폴더(네트워크) 연결을 확인하세요. (${e.code || e.message})`);
      }
      return r;
    } catch (e) {
      this._inTx = false;
      this.db.run('ROLLBACK');
      throw e;
    }
  }
  save() {
    if (!this.filePath) return;
    const data = Buffer.from(this.db.export());
    const tmp = `${this.filePath}.${process.pid}-${Date.now()}.tmp`;
    fs.writeFileSync(tmp, data);
    // Windows·공유 폴더에서는 백신 검사나 다른 PC가 파일을 읽는 순간 바꾸기(rename)가 잠깐 막힐 수 있음 → 잠시 기다렸다 다시 시도
    let lastErr = null;
    for (let i = 0; i < 12; i++) {
      try { fs.renameSync(tmp, this.filePath); lastErr = null; break; } catch (e) {
        lastErr = e;
        if (!['EPERM', 'EBUSY', 'EACCES', 'EEXIST', 'ENOTEMPTY', 'UNKNOWN'].includes(e.code)) break;
        sleepMs(60 + i * 60);
      }
    }
    if (lastErr) {
      // 마지막 방법: 원래 파일에 내용을 덮어씀
      try { fs.copyFileSync(tmp, this.filePath); lastErr = null; } catch (e) { lastErr = e; }
      try { fs.unlinkSync(tmp); } catch { /* 임시 파일 정리 실패는 무시 */ }
    }
    if (lastErr) throw lastErr;
    // 저장할 때마다 바뀌는 표식 파일 (공유 폴더에서 파일 정보가 늦게 갱신돼도 내용으로 변경을 알 수 있게)
    try { fs.writeFileSync(this.filePath + '.rev', `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`); } catch { /* 표식 실패는 무시 */ }
    this._dirty = false;
    this._stamp = this.fileStamp();
  }
  saveIfDirty() { if (this._dirty) this.save(); }
  // 파일의 수정 시각·크기 (다른 PC가 저장했는지 확인용)
  fileStamp() {
    if (!this.filePath) return null;
    let st;
    try { st = fs.statSync(this.filePath); } catch { return null; }
    let rev = '';
    try { rev = fs.readFileSync(this.filePath + '.rev', 'utf8'); } catch { /* 표식 없음 (이전 버전이 저장) */ }
    return `${st.mtimeMs}:${st.size}:${st.ino}:${st.birthtimeMs}|${rev}`;
  }
  // 파일이 바뀌었으면 다시 읽음. 다시 읽었으면 true
  reloadIfChanged() {
    if (!this.filePath || this._inTx) return false;
    const now = this.fileStamp();
    if (now === null || now === this._stamp) return false;
    const db = new this.SQL.Database(fs.readFileSync(this.filePath));
    this.db.close();
    this.db = db;
    this._stamp = now;
    this._dirty = false;
    this.migrate();
    return true;
  }
  exportBytes() {
    return Buffer.from(this.db.export());
  }

  migrate() {
    const sig = () => { const r = this.db.exec("SELECT group_concat(sql, ';') FROM sqlite_master"); return (r[0] && r[0].values[0][0]) || ''; };
    const before = sig();
    const changes0 = this.db.exec('SELECT total_changes()')[0].values[0][0];
    this.db.run(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
      CREATE TABLE IF NOT EXISTS accounts (
        code TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
        grp TEXT NOT NULL, normal TEXT NOT NULL, active INTEGER DEFAULT 1, is_system INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS partners (
        id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, biz_no TEXT, ceo TEXT,
        kind TEXT DEFAULT '공통', phone TEXT, email TEXT, address TEXT, memo TEXT);
      CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL, description TEXT,
        kind TEXT DEFAULT '일반', evidence TEXT DEFAULT '없음', vat_type TEXT, vat_side TEXT,
        supply INTEGER DEFAULT 0, vat INTEGER DEFAULT 0, partner_id INTEGER,
        created_at TEXT DEFAULT (datetime('now','localtime')));
      CREATE TABLE IF NOT EXISTS lines (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        seq INTEGER, account_code TEXT NOT NULL REFERENCES accounts(code),
        debit INTEGER DEFAULT 0, credit INTEGER DEFAULT 0, partner_id INTEGER, memo TEXT);
      CREATE INDEX IF NOT EXISTS idx_entries_date ON entries(date);
      CREATE INDEX IF NOT EXISTS idx_lines_entry ON lines(entry_id);
      CREATE INDEX IF NOT EXISTS idx_lines_acct ON lines(account_code);
    `);
    const addCol = (t, c, def) => {
      if (!this.all(`PRAGMA table_info(${t})`).some((r) => r.name === c)) this.db.run(`ALTER TABLE ${t} ADD COLUMN ${c} ${def}`);
    };
    addCol('partners', 'code', 'TEXT');
    addCol('partners', 'terms_days', 'INTEGER');
    this.db.run(`CREATE TABLE IF NOT EXISTS employees (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, code TEXT, kind TEXT DEFAULT '직원', position TEXT,
      hire_date TEXT, leave_date TEXT, family INTEGER DEFAULT 1, children INTEGER DEFAULT 0, base INTEGER DEFAULT 0, allowance INTEGER DEFAULT 0, meal INTEGER DEFAULT 0,
      other_nt INTEGER DEFAULT 0, ins_base INTEGER DEFAULT 0, np_on INTEGER DEFAULT 1, hi_on INTEGER DEFAULT 1, ei_on INTEGER DEFAULT 1, tax_rate INTEGER DEFAULT 100,
      active INTEGER DEFAULT 1, memo TEXT)`);
    addCol('employees', 'birth', 'TEXT');
    addCol('employees', 'allowance_note', 'TEXT');
    addCol('employees', 'allowance_name', 'TEXT');
    addCol('employees', 'other_nt_name', 'TEXT');
    this.db.run(`CREATE TABLE IF NOT EXISTS payroll_runs (id INTEGER PRIMARY KEY AUTOINCREMENT, ym TEXT UNIQUE, pay_date TEXT, entry_id INTEGER, employer_entry_id INTEGER,
      created_at TEXT DEFAULT (datetime('now','localtime')))`);
    this.db.run(`CREATE TABLE IF NOT EXISTS payroll_lines (id INTEGER PRIMARY KEY AUTOINCREMENT, run_id INTEGER, employee_id INTEGER, base INTEGER, allowance INTEGER, meal INTEGER,
      other_nt INTEGER, gross INTEGER, non_tax INTEGER, taxable INTEGER, np INTEGER, hi INTEGER, ltc INTEGER, ei INTEGER, income_tax INTEGER, local_tax INTEGER,
      deductions INTEGER, net INTEGER, er_np INTEGER, er_hi INTEGER, er_ltc INTEGER, er_ei INTEGER, er_ia INTEGER)`);
    addCol('payroll_lines', 'note', 'TEXT');
    addCol('entries', 'vat_code', 'TEXT');
    addCol('entries', 'item', 'TEXT');
    addCol('entries', 'qty', 'REAL');
    addCol('entries', 'price', 'INTEGER');
    addCol('entries', 'e_invoice', 'INTEGER DEFAULT 0');
    addCol('entries', 'settle', 'TEXT');
    addCol('entries', 'import_key', 'TEXT');
    this.db.run('CREATE INDEX IF NOT EXISTS idx_entries_ikey ON entries(import_key)');
    this.db.run('CREATE TABLE IF NOT EXISTS import_rules (keyword TEXT, dir TEXT, account_code TEXT, updated_at TEXT, PRIMARY KEY(keyword, dir))');
    for (const p of this.all("SELECT id FROM partners WHERE code IS NULL OR code='' ORDER BY id")) {
      this.run('UPDATE partners SET code=? WHERE id=?', [this.nextPartnerCode(), p.id]);
    }
    const n = this.get('SELECT COUNT(*) AS n FROM accounts').n;
    if (n === 0) {
      this.db.run('BEGIN');
      for (const a of DEFAULT_ACCOUNTS) {
        this.run('INSERT INTO accounts(code,name,type,grp,normal,is_system) VALUES (?,?,?,?,?,1)',
          [a[0], a[1], a[2], a[3], a[4]]);
      }
      this.db.run('COMMIT');
    }
    const defaults = { company_name: '', biz_no: '', ceo: '', fiscal_start_month: '1', address: '' };
    for (const [k, v] of Object.entries(defaults)) {
      this.run('INSERT OR IGNORE INTO settings(key,value) VALUES (?,?)', [k, v]);
    }
    // 바뀐 것이 있을 때만 저장 (공유 폴더에서 불필요한 덮어쓰기 방지)
    if (sig() !== before || this.db.exec('SELECT total_changes()')[0].values[0][0] !== changes0 || !this._stamp) this.save();
  }

  // ---------- settings ----------
  getSettings() {
    const o = {};
    for (const r of this.all('SELECT key,value FROM settings')) o[r.key] = r.value;
    return o;
  }
  saveSettings(obj) {
    return this.tx(() => {
      for (const [k, v] of Object.entries(obj)) {
        this.run('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [k, String(v ?? '')]);
      }
      return this.getSettings();
    });
  }

  // ---------- accounts ----------
  listAccounts(includeInactive = true) {
    return this.all(`SELECT a.*, (SELECT COUNT(*) FROM lines l WHERE l.account_code=a.code) AS used
      FROM accounts a ${includeInactive ? '' : 'WHERE active=1'} ORDER BY code`);
  }
  saveAccount(a) {
    if (!/^\d{3,5}$/.test(String(a.code || ''))) throw new Error('계정코드는 3~5자리 숫자여야 합니다.');
    if (!a.name) throw new Error('계정명을 입력하세요.');
    const types = ['asset', 'liability', 'equity', 'revenue', 'expense'];
    if (!types.includes(a.type)) throw new Error('계정 구분이 올바르지 않습니다.');
    const normal = a.normal || (['asset', 'expense'].includes(a.type) ? 'D' : 'C');
    return this.tx(() => {
      const ex = this.get('SELECT * FROM accounts WHERE code=?', [a.code]);
      if (ex) {
        this.run('UPDATE accounts SET name=?, grp=?, active=?, type=?, normal=? WHERE code=?',
          [a.name, a.grp || ex.grp, a.active === 0 || a.active === false ? 0 : 1,
            ex.is_system ? ex.type : a.type, ex.is_system ? ex.normal : normal, a.code]);
      } else {
        this.run('INSERT INTO accounts(code,name,type,grp,normal,active) VALUES (?,?,?,?,?,1)',
          [a.code, a.name, a.type, a.grp || '', normal]);
      }
      return this.get('SELECT * FROM accounts WHERE code=?', [a.code]);
    });
  }
  deleteAccount(code) {
    const used = this.get('SELECT COUNT(*) AS n FROM lines WHERE account_code=?', [code]).n;
    if (used) throw new Error('전표에 사용된 계정은 삭제할 수 없습니다. 대신 "사용 안 함"으로 바꾸세요.');
    const a = this.get('SELECT * FROM accounts WHERE code=?', [code]);
    if (a && a.is_system) throw new Error('기본 계정은 삭제할 수 없습니다. 대신 "사용 안 함"으로 바꾸세요.');
    return this.tx(() => this.run('DELETE FROM accounts WHERE code=?', [code]));
  }

  // ---------- partners ----------
  listPartners() {
    return this.all(`SELECT p.*,
      (SELECT COUNT(*) FROM entries e WHERE e.partner_id=p.id) AS used
      FROM partners p ORDER BY code`);
  }
  nextPartnerCode() {
    const r = this.get("SELECT MAX(CAST(code AS INTEGER)) AS m FROM partners WHERE code GLOB '[0-9]*'");
    return String(Math.max(100, r.m || 0) + 1).padStart(5, '0');
  }
  savePartner(p) {
    if (!p.name) throw new Error('거래처명을 입력하세요.');
    const code = String(p.code || '').trim() || (p.id ? (this.get('SELECT code FROM partners WHERE id=?', [p.id]) || {}).code : '') || this.nextPartnerCode();
    if (!/^\d{1,6}$/.test(code)) throw new Error('거래처 코드는 숫자 6자리 이내여야 합니다.');
    const dup = this.get('SELECT id FROM partners WHERE code=? AND id<>?', [code, p.id || 0]);
    if (dup) throw new Error(`거래처 코드 ${code}는 이미 사용 중입니다.`);
    return this.tx(() => {
      const terms = p.terms_days === '' || p.terms_days === undefined || p.terms_days === null ? null : toInt(p.terms_days);
      const vals = [p.name, p.biz_no || '', p.ceo || '', p.kind || '공통', p.phone || '', p.email || '', p.address || '', p.memo || '', code, terms];
      if (p.id) {
        this.run('UPDATE partners SET name=?,biz_no=?,ceo=?,kind=?,phone=?,email=?,address=?,memo=?,code=?,terms_days=? WHERE id=?', [...vals, p.id]);
        return p.id;
      }
      this.run('INSERT INTO partners(name,biz_no,ceo,kind,phone,email,address,memo,code,terms_days) VALUES (?,?,?,?,?,?,?,?,?,?)', vals);
      return this.lastId();
    });
  }
  deletePartner(id) {
    const used = this.get('SELECT COUNT(*) AS n FROM entries WHERE partner_id=?', [id]).n
      + this.get('SELECT COUNT(*) AS n FROM lines WHERE partner_id=?', [id]).n;
    if (used) throw new Error('전표에 사용된 거래처는 삭제할 수 없습니다.');
    return this.tx(() => this.run('DELETE FROM partners WHERE id=?', [id]));
  }

  // ---------- entries ----------
  // entry: {id?, date, description, kind, evidence, vat_type, vat_side, supply, vat, partner_id, lines:[{account_code, debit, credit, memo, partner_id}]}
  validateEntry(e) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date || '')) throw new Error('날짜를 YYYY-MM-DD 형식으로 입력하세요.');
    const lines = (e.lines || []).filter((l) => l.account_code && (toInt(l.debit) || toInt(l.credit)));
    if (lines.length < 2) throw new Error('분개는 최소 2줄(차변·대변) 이상이어야 합니다.');
    let d = 0, c = 0;
    for (const l of lines) {
      const dv = toInt(l.debit), cv = toInt(l.credit);
      if (dv < 0 || cv < 0) throw new Error('금액은 음수일 수 없습니다. 반대 변에 입력하세요.');
      if (dv && cv) throw new Error('한 줄에 차변과 대변을 동시에 입력할 수 없습니다.');
      if (!this.get('SELECT code FROM accounts WHERE code=?', [l.account_code])) throw new Error(`계정코드 ${l.account_code} 가 없습니다.`);
      d += dv; c += cv;
    }
    if (d !== c) throw new Error(`차변 합계(${d.toLocaleString()})와 대변 합계(${c.toLocaleString()})가 일치하지 않습니다.`);
    if (d === 0) throw new Error('금액을 입력하세요.');
    return lines;
  }

  saveEntry(e) {
    const lines = this.validateEntry(e);
    // 일반전표의 부가세 정보 자동 산출
    // recalc_vat: 분개 라인에서 공급가액/세액을 다시 계산 (일반전표 입력·수정 시)
    if ((e.recalc_vat || e.vat_side === undefined) && e.kind !== EXCLUDE_VAT_KIND) {
      const out = lines.filter((l) => l.account_code === '255').reduce((s, l) => s + toInt(l.credit) - toInt(l.debit), 0);
      const inp = lines.filter((l) => l.account_code === '135').reduce((s, l) => s + toInt(l.debit) - toInt(l.credit), 0);
      const side = e.vat_side || (out ? 'sale' : inp ? 'purchase' : null);
      e.vat_side = side;
      if (side === 'sale') {
        e.vat = out; e.vat_type = e.vat_type || (out ? '과세' : '면세');
        e.supply = lines.filter((l) => l.account_code !== '255').reduce((s, l) => s + toInt(l.credit), 0);
      } else if (side === 'purchase') {
        e.vat = inp; e.vat_type = e.vat_type || (inp ? '과세' : '면세');
        e.supply = lines.filter((l) => l.account_code !== '135').reduce((s, l) => s + toInt(l.debit), 0);
      } else {
        e.vat = 0; e.supply = 0; e.vat_type = null;
      }
    }
    return this.tx(() => {
      const vals = [e.date, e.description || '', e.kind || '일반', e.evidence || '없음', e.vat_type || null,
        e.vat_side || null, toInt(e.supply), toInt(e.vat), e.partner_id || null,
        e.vat_code || null, e.item || null, e.qty || null, e.price ? toInt(e.price) : null, e.e_invoice ? 1 : 0, e.settle || null, e.import_key || null];
      let id = e.id;
      if (id) {
        this.run('UPDATE entries SET date=?,description=?,kind=?,evidence=?,vat_type=?,vat_side=?,supply=?,vat=?,partner_id=?,vat_code=?,item=?,qty=?,price=?,e_invoice=?,settle=?,import_key=COALESCE(?,import_key) WHERE id=?', [...vals, id]);
        this.run('DELETE FROM lines WHERE entry_id=?', [id]);
      } else {
        this.run('INSERT INTO entries(date,description,kind,evidence,vat_type,vat_side,supply,vat,partner_id,vat_code,item,qty,price,e_invoice,settle,import_key) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)', vals);
        id = this.lastId();
      }
      lines.forEach((l, i) => {
        this.run('INSERT INTO lines(entry_id,seq,account_code,debit,credit,partner_id,memo) VALUES (?,?,?,?,?,?,?)',
          [id, i + 1, l.account_code, toInt(l.debit), toInt(l.credit), l.partner_id || e.partner_id || null, l.memo || '']);
      });
      return id;
    });
  }

  // 간편 수입/지출 입력 → 복식 분개 자동 생성
  // q: {date, direction:'income'|'expense', account_code, pay_account, amount, vat_mode:'포함'|'별도'|'없음', vat_type:'과세'|'영세'|'면세'|'불공제', evidence, partner_id, description}
  buildQuickEntry(q) {
    const amount = q.vat_mode === '직접' ? toInt(q.supply) + toInt(q.vat) : toInt(q.amount);
    if (!amount || amount <= 0) throw new Error('금액을 입력하세요.');
    if (!q.account_code) throw new Error('계정과목을 선택하세요.');
    if (!q.pay_account) throw new Error('결제 수단을 선택하세요.');
    let supply = amount, vat = 0;
    const taxable = (q.vat_type || '과세') === '과세' || q.vat_type === '불공제';
    if (taxable && q.vat_mode === '포함') {
      supply = Math.round(amount / 1.1);
      vat = amount - supply;
    } else if (taxable && q.vat_mode === '별도') {
      vat = Math.floor(amount * 0.1);
    } else if (q.vat_mode === '직접') {
      supply = toInt(q.supply); vat = taxable ? toInt(q.vat) : 0;
      if (supply < 0 || vat < 0) throw new Error('금액은 음수일 수 없습니다.');
    }
    const total = supply + vat;
    const lines = [];
    const inc = q.direction === 'income';
    let vat_side = null;
    if (inc) {
      lines.push({ account_code: q.pay_account, debit: total, credit: 0 });
      lines.push({ account_code: q.account_code, debit: 0, credit: supply });
      if (vat) lines.push({ account_code: '255', debit: 0, credit: vat });
      if (q.vat_type && q.vat_type !== '해당없음') vat_side = 'sale';
    } else {
      if (q.vat_type === '불공제') {
        lines.push({ account_code: q.account_code, debit: total, credit: 0 });
      } else {
        lines.push({ account_code: q.account_code, debit: supply, credit: 0 });
        if (vat) lines.push({ account_code: '135', debit: vat, credit: 0 });
      }
      lines.push({ account_code: q.pay_account, debit: 0, credit: total });
      if (q.vat_type && q.vat_type !== '해당없음') vat_side = 'purchase';
    }
    return {
      id: q.id || undefined, quick: { account_code: q.account_code, pay_account: q.pay_account },
      date: q.date, description: q.description || '', kind: inc ? '수입' : '지출',
      evidence: q.evidence || '없음', vat_type: q.vat_type === '해당없음' ? null : (q.vat_type || '과세'),
      vat_side, supply, vat, partner_id: q.partner_id || null,
      lines: lines.map((l) => ({ ...l, memo: q.description || '' })),
    };
  }
  saveQuickEntry(q) {
    return this.saveEntry(this.buildQuickEntry(q));
  }

  deleteEntry(id) {
    return this.tx(() => {
      this.run('DELETE FROM lines WHERE entry_id=?', [id]);
      this.run('DELETE FROM entries WHERE id=?', [id]);
    });
  }

  getEntry(id) {
    const e = this.get('SELECT * FROM entries WHERE id=?', [id]);
    if (!e) return null;
    e.lines = this.all(`SELECT l.*, a.name AS account_name, lp.name AS partner_name, lp.code AS partner_code
      FROM lines l JOIN accounts a ON a.code=l.account_code LEFT JOIN partners lp ON lp.id=l.partner_id
      WHERE entry_id=? ORDER BY seq`, [id]);
    return e;
  }

  listEntries(f = {}) {
    const where = [], p = [];
    if (f.from) { where.push('e.date>=?'); p.push(f.from); }
    if (f.to) { where.push('e.date<=?'); p.push(f.to); }
    if (f.kind) { where.push('e.kind=?'); p.push(f.kind); }
    if (f.partner_id) { where.push('(e.partner_id=? OR EXISTS(SELECT 1 FROM lines x WHERE x.entry_id=e.id AND x.partner_id=?))'); p.push(f.partner_id, f.partner_id); }
    if (f.account_code) { where.push('EXISTS(SELECT 1 FROM lines x WHERE x.entry_id=e.id AND x.account_code=?)'); p.push(f.account_code); }
    if (f.q) { where.push('(e.description LIKE ? OR EXISTS(SELECT 1 FROM lines x WHERE x.entry_id=e.id AND x.memo LIKE ?))'); p.push(`%${f.q}%`, `%${f.q}%`); }
    const entries = this.all(`SELECT e.*, pt.name AS partner_name, pt.code AS partner_code,
        (SELECT SUM(debit) FROM lines WHERE entry_id=e.id) AS total
      FROM entries e LEFT JOIN partners pt ON pt.id=e.partner_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY e.date ${f.asc ? 'ASC' : 'DESC'}, e.id ${f.asc ? 'ASC' : 'DESC'} ${f.limit ? 'LIMIT ' + Number(f.limit) : ''}`, p);
    if (!entries.length) return [];
    const ids = entries.map((e) => e.id);
    const lines = this.all(`SELECT l.*, a.name AS account_name, lp.name AS partner_name, lp.code AS partner_code
      FROM lines l JOIN accounts a ON a.code=l.account_code LEFT JOIN partners lp ON lp.id=l.partner_id
      WHERE entry_id IN (${ids.map(() => '?').join(',')}) ORDER BY entry_id, seq`, ids);
    const by = {};
    for (const l of lines) (by[l.entry_id] ||= []).push(l);
    for (const e of entries) e.lines = by[e.id] || [];
    return entries;
  }

  // ---------- 회계연도 ----------
  fiscalYearStart(dateStr) {
    const m = Number(this.getSettings().fiscal_start_month || 1);
    const [y, mm] = dateStr.split('-').map(Number);
    const year = mm >= m ? y : y - 1;
    return `${year}-${String(m).padStart(2, '0')}-01`;
  }

  // ---------- 계정별 원장 ----------
  ledger(code, from, to, partnerId) {
    const acc = this.get('SELECT * FROM accounts WHERE code=?', [code]);
    if (!acc) throw new Error('계정을 찾을 수 없습니다.');
    const sign = acc.normal === 'D' ? 1 : -1;
    let openFrom = null;
    if (['revenue', 'expense'].includes(acc.type)) openFrom = this.fiscalYearStart(from);
    const pf = partnerId !== undefined && partnerId !== null && partnerId !== '' ? Number(partnerId) : null;
    const pw = pf === null ? '' : ' AND COALESCE(l.partner_id,e.partner_id,0)=' + pf;
    const o = this.get(`SELECT COALESCE(SUM(debit),0) d, COALESCE(SUM(credit),0) c FROM lines l JOIN entries e ON e.id=l.entry_id
      WHERE l.account_code=? AND e.date<? ${openFrom ? 'AND e.date>=?' : ''}${pw}`, openFrom ? [code, from, openFrom] : [code, from]);
    let bal = (o.d - o.c) * sign;
    const opening = bal;
    const rows = this.all(`SELECT e.id AS entry_id, e.date, e.description, l.memo, l.debit, l.credit, pt.name AS partner_name,
        (SELECT group_concat(a2.name, ', ') FROM lines l2 JOIN accounts a2 ON a2.code=l2.account_code
          WHERE l2.entry_id=e.id AND l2.account_code<>l.account_code
          AND ((l.debit>0 AND l2.credit>0) OR (l.credit>0 AND l2.debit>0))) AS counter
      FROM lines l JOIN entries e ON e.id=l.entry_id LEFT JOIN partners pt ON pt.id=COALESCE(l.partner_id,e.partner_id)
      WHERE l.account_code=? AND e.date BETWEEN ? AND ?${pw} ORDER BY e.date, e.id, l.seq`, [code, from, to]);
    let td = 0, tc = 0;
    for (const r of rows) {
      bal += (r.debit - r.credit) * sign;
      r.balance = bal;
      td += r.debit; tc += r.credit;
    }
    return { account: acc, opening, rows, totalDebit: td, totalCredit: tc, closing: bal };
  }

  // ---------- 잔액 계산 (기준일) ----------
  // 자산/부채/자본: 누적, 수익/비용: 회계연도 시작~기준일. 이전 연도 손익은 이월이익잉여금(375)에 가산.
  balances(asOf) {
    const fy = this.fiscalYearStart(asOf);
    const rows = this.all(`SELECT a.code, a.name, a.type, a.grp, a.normal,
        COALESCE(SUM(CASE WHEN a.type IN ('revenue','expense') AND l.date<'${fy}' THEN 0 ELSE l.debit END),0) AS d,
        COALESCE(SUM(CASE WHEN a.type IN ('revenue','expense') AND l.date<'${fy}' THEN 0 ELSE l.credit END),0) AS c
      FROM accounts a LEFT JOIN (SELECT l.account_code, l.debit, l.credit, e.date FROM lines l
          JOIN entries e ON e.id=l.entry_id WHERE e.date<=?) l ON l.account_code=a.code
      GROUP BY a.code ORDER BY a.code`, [asOf]);
    const prior = this.get(`SELECT COALESCE(SUM(l.credit-l.debit),0) AS v FROM lines l JOIN entries e ON e.id=l.entry_id
      JOIN accounts a ON a.code=l.account_code WHERE a.type IN ('revenue','expense') AND e.date<?`, [fy]).v;
    for (const r of rows) {
      if (r.code === '375' && prior) {
        if (prior > 0) r.c += prior; else r.d += -prior;
        r.prior_pl = prior;
      }
      r.balance = (r.d - r.c) * (r.normal === 'D' ? 1 : -1);
    }
    return { asOf, fiscalStart: fy, rows };
  }

  trialBalance(asOf) {
    const { rows, fiscalStart } = this.balances(asOf);
    const out = rows.filter((r) => r.d || r.c).map((r) => {
      const net = r.d - r.c;
      return { ...r, debitBalance: net > 0 ? net : 0, creditBalance: net < 0 ? -net : 0 };
    });
    const sum = (k) => out.reduce((s, r) => s + r[k], 0);
    return { asOf, fiscalStart, rows: out, totals: { d: sum('d'), c: sum('c'), db: sum('debitBalance'), cb: sum('creditBalance') } };
  }

  incomeStatement(from, to) {
    const rows = this.all(`SELECT a.code, a.name, a.type, a.grp, COALESCE(SUM(l.debit),0) d, COALESCE(SUM(l.credit),0) c
      FROM lines l JOIN entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code
      WHERE a.type IN ('revenue','expense') AND e.date BETWEEN ? AND ?
      GROUP BY a.code ORDER BY a.code`, [from, to]);
    const amt = (r) => (r.type === 'revenue' ? r.c - r.d : r.d - r.c);
    const groups = {};
    for (const r of rows) {
      r.amount = amt(r);
      (groups[r.grp] ||= []).push(r);
    }
    const tot = (g) => (groups[g] || []).reduce((s, r) => s + r.amount, 0);
    const sales = tot('매출액'), cogs = tot('매출원가'), sga = tot('판매비와관리비');
    const nonOpInc = tot('영업외수익'), nonOpExp = tot('영업외비용'), tax = tot('법인세비용');
    const gross = sales - cogs, op = gross - sga, pretax = op + nonOpInc - nonOpExp, net = pretax - tax;
    return { from, to, groups, sales, cogs, gross, sga, op, nonOpInc, nonOpExp, pretax, tax, net };
  }

  balanceSheet(asOf) {
    const { rows, fiscalStart } = this.balances(asOf);
    const is = this.incomeStatement(fiscalStart, asOf);
    const pick = (type) => rows.filter((r) => r.type === type && (r.d || r.c));
    const signed = (r, type) => {
      // 차감계정(대손충당금, 감가상각누계액 등)은 음수로 표시
      const natural = type === 'asset' ? 'D' : 'C';
      return r.normal === natural ? r.balance : -r.balance;
    };
    const build = (type) => {
      const list = pick(type).map((r) => ({ code: r.code, name: r.name, grp: r.grp, amount: signed(r, type), prior_pl: r.prior_pl }));
      const groups = {};
      for (const r of list) (groups[r.grp] ||= []).push(r);
      return { groups, total: list.reduce((s, r) => s + r.amount, 0) };
    };
    const assets = build('asset'), liabilities = build('liability'), equity = build('equity');
    equity.netIncome = is.net;
    equity.total += is.net;
    return { asOf, fiscalStart, assets, liabilities, equity, balanced: assets.total === liabilities.total + equity.total };
  }

  // ---------- 통계 ----------
  monthlySummary(from, to) {
    return this.all(`SELECT substr(e.date,1,7) AS month,
        COALESCE(SUM(CASE WHEN a.type='revenue' THEN l.credit-l.debit ELSE 0 END),0) AS revenue,
        COALESCE(SUM(CASE WHEN a.type='expense' THEN l.debit-l.credit ELSE 0 END),0) AS expense
      FROM lines l JOIN entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code
      WHERE e.date BETWEEN ? AND ? GROUP BY month ORDER BY month`, [from, to]);
  }
  byAccount(type, from, to) {
    const sign = type === 'revenue' ? 'l.credit-l.debit' : 'l.debit-l.credit';
    return this.all(`SELECT a.code, a.name, a.grp, SUM(${sign}) AS amount, COUNT(DISTINCT e.id) AS cnt
      FROM lines l JOIN entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code
      WHERE a.type=? AND e.date BETWEEN ? AND ? GROUP BY a.code HAVING amount<>0 ORDER BY amount DESC`, [type, from, to]);
  }
  byPartner(from, to) {
    return this.all(`SELECT pt.id, pt.name,
        COALESCE(SUM(CASE WHEN a.type='revenue' THEN l.credit-l.debit ELSE 0 END),0) AS revenue,
        COALESCE(SUM(CASE WHEN a.type='expense' THEN l.debit-l.credit ELSE 0 END),0) AS expense
      FROM lines l JOIN entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code
      JOIN partners pt ON pt.id=COALESCE(l.partner_id, e.partner_id)
      WHERE e.date BETWEEN ? AND ? GROUP BY pt.id HAVING revenue<>0 OR expense<>0 ORDER BY revenue+expense DESC`, [from, to]);
  }
  accountBalance(codes, asOf) {
    return this.get(`SELECT COALESCE(SUM(l.debit-l.credit),0) AS v FROM lines l JOIN entries e ON e.id=l.entry_id
      WHERE l.account_code IN (${codes.map(() => '?').join(',')}) AND e.date<=?`, [...codes, asOf]).v;
  }

  // ---------- 부가세 ----------
  vatReport(from, to) {
    const p = [from, to, EXCLUDE_VAT_KIND];
    const bySide = (side) => this.all(`SELECT COALESCE(vat_type,'과세') AS vat_type, evidence, COUNT(*) AS cnt,
        SUM(supply) AS supply, SUM(vat) AS vat FROM entries
      WHERE date BETWEEN ? AND ? AND kind<>? AND vat_side=? GROUP BY vat_type, evidence ORDER BY vat_type, evidence`, [...p, side]);
    const byPartner = (side) => this.all(`SELECT COALESCE(pt.name,'(거래처 미지정)') AS name, pt.biz_no, COUNT(*) AS cnt,
        SUM(e.supply) AS supply, SUM(e.vat) AS vat FROM entries e LEFT JOIN partners pt ON pt.id=e.partner_id
      WHERE e.date BETWEEN ? AND ? AND e.kind<>? AND e.vat_side=? AND e.evidence='세금계산서'
      GROUP BY e.partner_id ORDER BY supply DESC`, [...p, side]);
    const acct = (code, sign) => this.get(`SELECT COALESCE(SUM(${sign}),0) AS v FROM lines l JOIN entries e ON e.id=l.entry_id
      WHERE l.account_code=? AND e.date BETWEEN ? AND ? AND e.kind<>?`, [code, from, to, EXCLUDE_VAT_KIND]).v;
    const outputVat = acct('255', 'l.credit-l.debit');
    const inputVat = acct('135', 'l.debit-l.credit');
    const settled = this.get(`SELECT id FROM entries WHERE kind=? AND date=? AND description LIKE ?`,
      [EXCLUDE_VAT_KIND, to, `%${from}~${to}%`]);
    return {
      from, to, sales: bySide('sale'), purchases: bySide('purchase'),
      salesInvoices: byPartner('sale'), purchaseInvoices: byPartner('purchase'),
      outputVat, inputVat, payable: outputVat - inputVat, settledEntryId: settled ? settled.id : null,
    };
  }

  // 부가세 정리분개: 부가세예수금/대급금 상계 → 미지급세금(납부) 또는 미수금(환급)
  createVatSettlement(from, to) {
    const r = this.vatReport(from, to);
    if (r.settledEntryId) throw new Error('이 기간의 부가세 정리분개가 이미 있습니다.');
    if (!r.outputVat && !r.inputVat) throw new Error('정리할 부가세가 없습니다.');
    const lines = [];
    if (r.outputVat) lines.push({ account_code: '255', debit: r.outputVat, credit: 0 });
    if (r.inputVat) lines.push({ account_code: '135', debit: 0, credit: r.inputVat });
    if (r.payable > 0) lines.push({ account_code: '261', debit: 0, credit: r.payable });
    else if (r.payable < 0) lines.push({ account_code: '120', debit: -r.payable, credit: 0 });
    return this.saveEntry({ date: to, kind: EXCLUDE_VAT_KIND, description: `부가세 정리 (${from}~${to})`, lines });
  }

  // ---------- 매입매출전표 ----------
  // s: {id?, date, vat_code, item, qty, price, supply, vat, partner_id, e_invoice, settle:'1'현금|'2'외상|'3'혼합|'4'카드, account_code, lines?(혼합), description}
  buildSalesEntry(s) {
    const t = VAT_CODES[s.vat_code];
    if (!t) throw new Error('유형 코드가 올바르지 않습니다. (매출 11~22, 매입 51~61)');
    const supply = toInt(s.supply);
    if (!supply || supply < 0) throw new Error('공급가액을 입력하세요.');
    let vat = t.taxable ? toInt(s.vat) : 0;
    if (vat < 0) throw new Error('부가세는 음수일 수 없습니다.');
    const total = supply + vat;
    const sale = t.side === 'sale';
    const settle = String(s.settle || '');
    if (!['1', '2', '3', '4'].includes(settle)) throw new Error('분개 유형을 선택하세요. (1현금 2외상 3혼합 4카드)');
    const acct = s.account_code || (sale ? '401' : '146');
    let lines;
    if (settle === '3') {
      lines = (s.lines || []).map((l) => ({ account_code: l.account_code, debit: toInt(l.debit), credit: toInt(l.credit), memo: l.memo || s.item || '' }));
    } else {
      const pay = { 1: '101', 2: sale ? '108' : '251', 4: sale ? '108' : '253' }[settle];
      const nonDed = s.vat_code === '54';
      lines = sale
        ? [{ account_code: pay, debit: total, credit: 0 }, { account_code: acct, debit: 0, credit: supply }, ...(vat ? [{ account_code: '255', debit: 0, credit: vat }] : [])]
        : [{ account_code: acct, debit: nonDed ? total : supply, credit: 0 }, ...(vat && !nonDed ? [{ account_code: '135', debit: vat, credit: 0 }] : []), { account_code: pay, debit: 0, credit: total }];
      lines = lines.map((l) => ({ ...l, memo: s.item || '' }));
    }
    return {
      id: s.id || undefined, date: s.date, description: s.description || s.item || '', kind: sale ? '매출' : '매입',
      evidence: t.evidence, vat_type: t.type, vat_side: t.side, supply, vat, partner_id: s.partner_id || null,
      vat_code: s.vat_code, item: s.item || '', qty: s.qty || null, price: s.price || null, e_invoice: s.e_invoice ? 1 : 0, settle, lines, import_key: s.import_key,
    };
  }
  saveSalesEntry(s) {
    return this.saveEntry(this.buildSalesEntry(s));
  }

  // 매입매출장
  salesBook(from, to, side, code) {
    const p = [from, to, EXCLUDE_VAT_KIND];
    let w = '';
    if (side) { w += ' AND e.vat_side=?'; p.push(side); }
    if (code) { w += ' AND e.vat_code=?'; p.push(code); }
    return this.all(`SELECT e.*, pt.name AS partner_name, pt.code AS partner_code, pt.biz_no
      FROM entries e LEFT JOIN partners pt ON pt.id=e.partner_id
      WHERE e.date BETWEEN ? AND ? AND e.kind<>? AND e.vat_side IS NOT NULL ${w} ORDER BY e.date, e.id`, p);
  }

  // 부가세 신고서 주요 항목 집계
  vatReturn(from, to) {
    const rows = this.salesBook(from, to);
    const z = () => ({ cnt: 0, supply: 0, vat: 0 });
    const r = {
      s_inv: z(), s_card: z(), s_other: z(), s_zero_inv: z(), s_zero_other: z(), s_exempt: z(),
      p_inv: z(), p_other: z(), p_nonded: z(), p_exempt: z(),
    };
    const add = (k, e) => { r[k].cnt++; r[k].supply += e.supply; r[k].vat += e.vat; };
    for (const e of rows) {
      const card = ['신용카드', '현금영수증'].includes(e.evidence);
      if (e.vat_side === 'sale') {
        if (e.vat_type === '과세') add(e.evidence === '세금계산서' ? 's_inv' : card ? 's_card' : 's_other', e);
        else if (e.vat_type === '영세') add(e.evidence === '세금계산서' ? 's_zero_inv' : 's_zero_other', e);
        else if (e.vat_type === '면세') add('s_exempt', e);
      } else {
        if (e.vat_type === '면세') { add('p_exempt', e); continue; }
        if (e.evidence === '세금계산서') add('p_inv', e);
        else if (card && e.vat_type !== '불공제') add('p_other', e);
        if (e.vat_type === '불공제') add('p_nonded', e);
      }
    }
    const salesVat = r.s_inv.vat + r.s_card.vat + r.s_other.vat;
    const salesSupply = r.s_inv.supply + r.s_card.supply + r.s_other.supply + r.s_zero_inv.supply + r.s_zero_other.supply;
    const purVat = r.p_inv.vat + r.p_other.vat - r.p_nonded.vat;
    return { from, to, ...r, salesVat, salesSupply, purVat, payable: salesVat - purVat };
  }

  // 거래처원장: 계정별 거래처 잔액
  partnerBalances(code, from, to) {
    const acc = this.get('SELECT * FROM accounts WHERE code=?', [code]);
    if (!acc) throw new Error('계정을 찾을 수 없습니다.');
    const sign = acc.normal === 'D' ? 1 : -1;
    const rows = this.all(`SELECT COALESCE(pt.id,0) AS id, COALESCE(pt.code,'') AS code, COALESCE(pt.name,'(거래처 없음)') AS name, pt.biz_no,
        COALESCE(SUM(CASE WHEN e.date<? THEN l.debit-l.credit ELSE 0 END),0) AS open_raw,
        COALESCE(SUM(CASE WHEN e.date>=? THEN l.debit ELSE 0 END),0) AS d,
        COALESCE(SUM(CASE WHEN e.date>=? THEN l.credit ELSE 0 END),0) AS c
      FROM lines l JOIN entries e ON e.id=l.entry_id LEFT JOIN partners pt ON pt.id=COALESCE(l.partner_id,e.partner_id)
      WHERE l.account_code=? AND e.date<=? GROUP BY COALESCE(pt.id,0) ORDER BY pt.code`, [from, from, from, code, to]);
    for (const r of rows) { r.opening = r.open_raw * sign; r.closing = r.opening + (r.d - r.c) * sign; }
    return { account: acc, rows: rows.filter((r) => r.opening || r.d || r.c) };
  }

  // 일계표/월계표: 계정별 현금·대체 구분 집계
  dailySummary(from, to) {
    const rows = this.all(`SELECT a.code, a.name, a.type, a.grp,
        SUM(CASE WHEN cash.e IS NOT NULL THEN l.debit ELSE 0 END) AS d_cash,
        SUM(CASE WHEN cash.e IS NULL THEN l.debit ELSE 0 END) AS d_trans,
        SUM(CASE WHEN cash.e IS NOT NULL THEN l.credit ELSE 0 END) AS c_cash,
        SUM(CASE WHEN cash.e IS NULL THEN l.credit ELSE 0 END) AS c_trans
      FROM lines l JOIN entries e ON e.id=l.entry_id JOIN accounts a ON a.code=l.account_code
      LEFT JOIN (SELECT DISTINCT entry_id AS e FROM lines WHERE account_code='101') cash ON cash.e=l.entry_id
      WHERE e.date BETWEEN ? AND ? AND l.account_code<>'101'
      GROUP BY a.code HAVING d_cash+d_trans+c_cash+c_trans<>0 ORDER BY a.code`, [from, to]);
    const cashBal = (d) => this.get(`SELECT COALESCE(SUM(l.debit-l.credit),0) AS v FROM lines l JOIN entries e ON e.id=l.entry_id
      WHERE l.account_code='101' AND e.date<?`, [d]).v;
    const openCash = cashBal(from);
    const closeCash = this.accountBalance(['101'], to);
    return { from, to, rows, openCash, closeCash };
  }

  // ---------- 엑셀 불러오기 ----------
  importHints() {
    const rules = this.all('SELECT keyword, dir, account_code FROM import_rules ORDER BY length(keyword) DESC');
    const pa = {};
    // 거래처별 최근 사용한 수익·비용(또는 재고·유형자산) 계정
    const rows = this.all(`SELECT COALESCE(l.partner_id, e.partner_id) AS pid, l.account_code, l.debit, l.credit FROM lines l JOIN entries e ON e.id=l.entry_id
      JOIN accounts a ON a.code=l.account_code
      WHERE COALESCE(l.partner_id, e.partner_id) IS NOT NULL
        AND (a.type IN ('revenue','expense') OR l.account_code IN ('146','150','153') OR (l.account_code BETWEEN '201' AND '249'))
      ORDER BY e.date, e.id`);
    for (const r of rows) { (pa[r.pid] ||= {})[r.credit ? 'in' : 'out'] = r.account_code; }
    // 외상매출금·받을어음 / 외상매입금·지급어음·미지급금이 있었던 거래처
    const pids = (codes) => this.all(`SELECT DISTINCT COALESCE(l.partner_id, e.partner_id) AS pid FROM lines l JOIN entries e ON e.id=l.entry_id
      WHERE l.account_code IN (${codes.map(() => '?').join(',')}) AND COALESCE(l.partner_id, e.partner_id) IS NOT NULL`, codes).map((r) => r.pid);
    return { rules, partnerAccounts: pa, arPartners: pids(['108', '110']), apPartners: pids(['251', '252']) };
  }
  // keys: 이미 불러온 키, similar: [{i, date, account_code, debit, credit}] 직접 입력한 비슷한 전표
  importCheck(keys, similar) {
    const dup = [];
    for (let i = 0; i < keys.length; i += 400) {
      const part = keys.slice(i, i + 400);
      if (!part.length) continue;
      for (const r of this.all(`SELECT import_key FROM entries WHERE import_key IN (${part.map(() => '?').join(',')})`, part)) dup.push(r.import_key);
    }
    const sim = [];
    for (const x of similar || []) {
      const hit = this.get(`SELECT e.id FROM entries e JOIN lines l ON l.entry_id=e.id WHERE e.date=? AND l.account_code=? AND l.debit=? AND l.credit=? AND e.import_key IS NULL LIMIT 1`,
        [x.date, x.account_code, toInt(x.debit), toInt(x.credit)]);
      if (hit) sim.push(x.i);
    }
    return { dup, sim };
  }
  // items: [{kind:'entry'|'sales', data, partner:{id?|name,biz_no}, rule:{keyword, dir, account_code}}]
  saveImport(items, opts = {}) {
    return this.tx(() => {
      const created = {};
      let saved = 0, newPartners = 0;
      for (const it of items) {
        let pid = null;
        const p = it.partner;
        if (p && p.id) pid = p.id;
        else if (p && (p.name || p.biz_no)) {
          const biz = String(p.biz_no || '').replace(/\D/g, '');
          const ck = biz || p.name;
          if (created[ck]) pid = created[ck];
          else {
            const ex = biz ? this.all('SELECT id, biz_no FROM partners').find((x) => String(x.biz_no || '').replace(/\D/g, '') === biz)
              : this.get('SELECT id FROM partners WHERE name=?', [p.name]);
            if (ex) pid = ex.id;
            else if (opts.createPartners !== false) {
              const bizFmt = biz.length === 10 ? `${biz.slice(0, 3)}-${biz.slice(3, 5)}-${biz.slice(5)}` : biz;
              pid = this.savePartner({ name: p.name || bizFmt, biz_no: bizFmt, kind: p.kind || '공통' });
              newPartners++;
            }
            if (pid) created[ck] = pid;
          }
        }
        try {
          if (it.kind === 'sales') this.saveSalesEntry({ ...it.data, partner_id: pid });
          else this.saveEntry({ ...it.data, partner_id: pid, lines: it.data.lines.map((l) => ({ ...l, partner_id: pid })) });
        } catch (e) {
          throw new Error(`엑셀 ${it.row || ''}행: ${e.message}`);
        }
        saved++;
        if (it.rule && it.rule.keyword && it.rule.account_code) {
          this.run(`INSERT INTO import_rules(keyword, dir, account_code, updated_at) VALUES (?,?,?,datetime('now','localtime'))
            ON CONFLICT(keyword, dir) DO UPDATE SET account_code=excluded.account_code, updated_at=excluded.updated_at`, [it.rule.keyword, it.rule.dir, it.rule.account_code]);
        }
      }
      return { saved, newPartners };
    });
  }

  // ---------- 직원·급여 ----------
  listEmployees(all = true) {
    return this.all(`SELECT * FROM employees ${all ? '' : "WHERE active=1"} ORDER BY active DESC, code, id`);
  }
  saveEmployee(e) {
    if (!e.name) throw new Error('이름을 입력하세요.');
    const f = ['name', 'code', 'kind', 'position', 'hire_date', 'leave_date', 'family', 'children', 'base', 'allowance', 'meal', 'other_nt', 'ins_base', 'np_on', 'hi_on', 'ei_on', 'tax_rate', 'active', 'memo', 'birth', 'allowance_note', 'allowance_name', 'other_nt_name'];
    const v = {
      name: e.name, code: e.code || '', kind: e.kind === '임원' ? '임원' : '직원', position: e.position || '', hire_date: e.hire_date || '', leave_date: e.leave_date || '',
      family: Math.max(1, toInt(e.family) || 1), children: Math.max(0, toInt(e.children)), base: toInt(e.base), allowance: toInt(e.allowance), meal: toInt(e.meal), other_nt: toInt(e.other_nt),
      ins_base: toInt(e.ins_base), np_on: e.np_on === 0 || e.np_on === false ? 0 : 1, hi_on: e.hi_on === 0 || e.hi_on === false ? 0 : 1, ei_on: e.ei_on === 0 || e.ei_on === false ? 0 : 1,
      tax_rate: [80, 100, 120].includes(Number(e.tax_rate)) ? Number(e.tax_rate) : 100, active: e.active === 0 || e.active === false ? 0 : 1, memo: e.memo || '',
      birth: e.birth || '', allowance_note: e.allowance_note || '', allowance_name: e.allowance_name || '', other_nt_name: e.other_nt_name || '',
    };
    return this.tx(() => {
      if (e.id) { this.run(`UPDATE employees SET ${f.map((k) => k + '=?').join(',')} WHERE id=?`, [...f.map((k) => v[k]), e.id]); return e.id; }
      this.run(`INSERT INTO employees(${f.join(',')}) VALUES (${f.map(() => '?').join(',')})`, f.map((k) => v[k]));
      return this.lastId();
    });
  }
  deleteEmployee(id) {
    const used = this.get('SELECT COUNT(*) AS n FROM payroll_lines WHERE employee_id=?', [id]).n;
    if (used) throw new Error('급여 기록이 있는 직원은 삭제할 수 없습니다. 퇴사일을 입력하거나 "재직 안 함"으로 바꾸세요.');
    return this.tx(() => this.run('DELETE FROM employees WHERE id=?', [id]));
  }
  // 귀속월(ym) 급여 계산 미리보기. inputs: {employee_id: {base, allowance, meal, other_nt, income_tax_override}}
  payrollPreview(ym, inputs = {}) {
    const [y, m] = ym.split('-').map(Number);
    const first = `${ym}-01`, last = `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`;
    const iaRate = Number(this.getSettings().ia_rate || 0);
    const emps = this.all(`SELECT * FROM employees WHERE active=1 AND (hire_date='' OR hire_date IS NULL OR hire_date<=?) AND (leave_date='' OR leave_date IS NULL OR leave_date>=?) ORDER BY code, id`, [last, first]);
    return emps.map((e) => {
      const inp = inputs[e.id] || {};
      const pay = { base: inp.base ?? e.base, allowance: inp.allowance ?? e.allowance, meal: inp.meal ?? e.meal, other_nt: inp.other_nt ?? e.other_nt, income_tax_override: inp.income_tax_override };
      return { employee_id: e.id, name: e.name, code: e.code, kind: e.kind, position: e.position, family: e.family, children: e.children, ...calcPay(e, pay, ym, { iaRate }) };
    });
  }
  getPayroll(ym) {
    const run = this.get('SELECT * FROM payroll_runs WHERE ym=?', [ym]);
    if (!run) return null;
    run.lines = this.all(`SELECT pl.*, e.name, e.code, e.kind, e.position, e.family, e.children, e.birth, e.hire_date, e.ins_base, e.tax_rate, e.allowance_note, e.allowance_name, e.other_nt_name FROM payroll_lines pl JOIN employees e ON e.id=pl.employee_id WHERE run_id=? ORDER BY e.code, e.id`, [run.id]);
    return run;
  }
  // 급여명세서 "상세 내역" (직원·월마다)
  setPayslipNote(ym, employeeId, note) {
    return this.tx(() => {
      const run = this.get('SELECT id FROM payroll_runs WHERE ym=?', [ym]);
      if (!run) throw new Error('확정한 급여대장이 없습니다.');
      this.run('UPDATE payroll_lines SET note=? WHERE run_id=? AND employee_id=?', [String(note || ''), run.id, employeeId]);
      return true;
    });
  }
  listPayrollRuns(year) {
    return this.all(`SELECT r.*, COUNT(l.id) AS cnt, SUM(l.gross) AS gross, SUM(l.net) AS net, SUM(l.income_tax) AS income_tax
      FROM payroll_runs r LEFT JOIN payroll_lines l ON l.run_id=r.id WHERE r.ym LIKE ? GROUP BY r.id ORDER BY r.ym`, [`${year}-%`]);
  }
  savePayroll(ym, payDate, inputs = {}, opts = {}) {
    if (this.get('SELECT id FROM payroll_runs WHERE ym=?', [ym])) throw new Error(`${ym} 급여가 이미 확정되어 있습니다. 다시 하려면 먼저 확정을 취소하세요.`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate || '')) throw new Error('지급일을 입력하세요.');
    const lines = this.payrollPreview(ym, inputs).filter((l) => l.gross > 0);
    if (!lines.length) throw new Error('급여를 지급할 직원이 없습니다. 직원 등록에서 급여를 입력하세요.');
    const payAcct = opts.payAccount || '103';
    const sum = (k, f = () => true) => lines.filter(f).reduce((s, l) => s + l[k], 0);
    return this.tx(() => {
      const L = [];
      const exec = sum('gross', (l) => l.kind === '임원'), staff = sum('gross', (l) => l.kind !== '임원');
      if (exec) L.push({ account_code: '801', debit: exec, credit: 0, memo: `${ym} 임원급여` });
      if (staff) L.push({ account_code: '802', debit: staff, credit: 0, memo: `${ym} 직원급여` });
      const ded = sum('deductions');
      if (ded) L.push({ account_code: '254', debit: 0, credit: ded, memo: '4대보험·소득세 예수' });
      L.push({ account_code: payAcct, debit: 0, credit: sum('net'), memo: `${ym} 급여 ${payAcct === '262' ? '미지급' : '지급'}` });
      const entryId = this.saveEntry({ date: payDate, kind: '급여', description: `${ym} 급여`, lines: L });
      let erId = null;
      if (opts.employerEntry !== false) {
        const np = sum('er_np'), welfare = sum('er_hi') + sum('er_ltc') + sum('er_ei') + sum('er_ia');
        if (np + welfare) {
          const E = [];
          if (np) E.push({ account_code: '817', debit: np, credit: 0, memo: '국민연금 회사부담분' });
          if (welfare) E.push({ account_code: '811', debit: welfare, credit: 0, memo: '건강·장기요양·고용·산재 회사부담분' });
          E.push({ account_code: '262', debit: 0, credit: np + welfare, memo: '4대보험 회사부담분 미지급' });
          erId = this.saveEntry({ date: payDate, kind: '급여', description: `${ym} 4대보험 회사부담분`, lines: E });
        }
      }
      this.run('INSERT INTO payroll_runs(ym, pay_date, entry_id, employer_entry_id) VALUES (?,?,?,?)', [ym, payDate, entryId, erId]);
      const runId = this.lastId();
      const cols = ['employee_id', 'base', 'allowance', 'meal', 'other_nt', 'gross', 'non_tax', 'taxable', 'np', 'hi', 'ltc', 'ei', 'income_tax', 'local_tax', 'deductions', 'net', 'er_np', 'er_hi', 'er_ltc', 'er_ei', 'er_ia'];
      for (const l of lines) this.run(`INSERT INTO payroll_lines(run_id, ${cols.join(',')}) VALUES (?, ${cols.map(() => '?').join(',')})`, [runId, ...cols.map((c) => l[c])]);
      return runId;
    });
  }
  deletePayroll(ym) {
    const run = this.get('SELECT * FROM payroll_runs WHERE ym=?', [ym]);
    if (!run) return;
    return this.tx(() => {
      for (const id of [run.entry_id, run.employer_entry_id].filter(Boolean)) { this.run('DELETE FROM lines WHERE entry_id=?', [id]); this.run('DELETE FROM entries WHERE id=?', [id]); }
      this.run('DELETE FROM payroll_lines WHERE run_id=?', [run.id]);
      this.run('DELETE FROM payroll_runs WHERE id=?', [run.id]);
    });
  }
  // 원천징수 집계 (귀속월 기준)
  withholdingSummary(year) {
    return this.all(`SELECT r.ym, r.pay_date, COUNT(l.id) AS cnt, SUM(l.gross) AS gross, SUM(l.non_tax) AS non_tax, SUM(l.taxable) AS taxable,
        SUM(l.income_tax) AS income_tax, SUM(l.local_tax) AS local_tax, SUM(l.np+l.hi+l.ltc+l.ei) AS ins_emp, SUM(l.er_np+l.er_hi+l.er_ltc+l.er_ei+l.er_ia) AS ins_er
      FROM payroll_runs r JOIN payroll_lines l ON l.run_id=r.id WHERE r.ym LIKE ? GROUP BY r.id ORDER BY r.ym`, [`${year}-%`]);
  }

  // ---------- 법인세 예상 ----------
  corporateTaxEstimate(fyStart, adj = {}) {
    const d = new Date(fyStart); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1);
    const fyEnd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const is = this.incomeStatement(fyStart, fyEnd);
    const add = toInt(adj.add), sub = toInt(adj.sub), loss = toInt(adj.loss), credit = toInt(adj.credit);
    const income = is.pretax + add - sub;
    const base = Math.max(0, income - loss);
    const tax = corporateTax(base, fyStart);
    const taxAfter = Math.max(0, tax - credit);
    const local = Math.floor(taxAfter * 0.1 / 10) * 10;
    const prepaid = this.accountBalance(['136'], fyEnd);
    const existing = this.get("SELECT id FROM entries WHERE kind='법인세' AND date=?", [fyEnd]);
    return { fyStart, fyEnd, pretax: is.pretax, booked: is.tax, add, sub, income, loss, base, tax, credit, taxAfter, local, total: taxAfter + local, prepaid, payable: taxAfter + local - prepaid, entryId: existing ? existing.id : null, newRates: fyStart >= '2026-01-01' };
  }
  createCorporateTaxEntry(fyStart, adj = {}) {
    const r = this.corporateTaxEstimate(fyStart, adj);
    if (r.entryId) throw new Error('이 사업연도의 법인세 결산분개가 이미 있습니다.');
    if (!r.total) throw new Error('계산된 법인세가 없습니다.');
    const pre = Math.max(0, Math.min(r.prepaid, r.total));
    const L = [{ account_code: '998', debit: r.total, credit: 0, memo: `법인세 ${fmtWon(r.taxAfter)} + 지방소득세 ${fmtWon(r.local)}` }];
    if (pre) L.push({ account_code: '136', debit: 0, credit: pre, memo: '선납세금 정리' });
    if (r.total - pre) L.push({ account_code: '261', debit: 0, credit: r.total - pre, memo: '법인세 미지급' });
    return this.saveEntry({ date: r.fyEnd, kind: '법인세', description: `${r.fyStart.slice(0, 4)} 사업연도 법인세 추산`, lines: L });
  }

  // ---------- 채권·채무 연령 분석 ----------
  // side: 'ar'(받을 돈) | 'ap'(줄 돈)
  aging(side, asOf) {
    const codes = side === 'ar' ? ['108', '110', '120', '131'] : ['251', '252', '253', '259'];
    const recv = side === 'ar';
    const rows = this.all(`SELECT COALESCE(l.partner_id, e.partner_id, 0) AS pid, l.account_code, e.date, l.debit, l.credit
      FROM lines l JOIN entries e ON e.id=l.entry_id WHERE l.account_code IN (${codes.map(() => '?').join(',')}) AND e.date<=? ORDER BY e.date, e.id`, [...codes, asOf]);
    const partners = {};
    for (const p of this.all('SELECT id, code, name, biz_no, phone, terms_days FROM partners')) partners[p.id] = p;
    const by = {};
    for (const r of rows) {
      const g = (by[r.pid] ||= { pid: r.pid, inc: [], incSum: 0, decSum: 0, accounts: new Set() });
      g.accounts.add(r.account_code);
      const inc = recv ? r.debit - r.credit : r.credit - r.debit;
      if (inc > 0) { g.inc.push({ date: r.date, amt: inc }); g.incSum += inc; } else g.decSum += -inc;
    }
    const day = (d) => Math.floor((new Date(asOf) - new Date(d)) / 86400000);
    const out = [];
    for (const g of Object.values(by)) {
      const bal = g.incSum - g.decSum;
      if (bal === 0) continue;
      const p = partners[g.pid] || { id: 0, code: '', name: '(거래처 없음)', terms_days: null };
      const terms = p.terms_days ?? 30;
      const b = { d30: 0, d60: 0, d90: 0, d180: 0, over: 0 };
      let left = bal, oldest = null, overdue = 0;
      for (let i = g.inc.length - 1; i >= 0 && left > 0; i--) {
        const a = Math.min(left, g.inc[i].amt); left -= a;
        const dd = day(g.inc[i].date); oldest = g.inc[i].date;
        if (dd <= 30) b.d30 += a; else if (dd <= 60) b.d60 += a; else if (dd <= 90) b.d90 += a; else if (dd <= 180) b.d180 += a; else b.over += a;
        if (dd > terms) overdue += a;
      }
      out.push({ pid: p.id || 0, code: p.code, name: p.name, phone: p.phone || '', terms, balance: bal, ...b, oldest: bal > 0 ? oldest : null, days: bal > 0 && oldest ? day(oldest) : null, overdue, accounts: [...g.accounts].join(',') });
    }
    return out.sort((a, b2) => b2.overdue - a.overdue || b2.balance - a.balance);
  }

  // ---------- 백업 ----------
  replaceWith(bytes) {
    const test = new this.SQL.Database(bytes);
    const ok = test.exec("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('entries','lines','accounts')");
    test.close();
    if (!ok.length || ok[0].values.length < 3) throw new Error('법인장부 백업 파일이 아닙니다.');
    this.db.close();
    this.db = new this.SQL.Database(bytes);
    this.migrate();
    this.save();
  }
}

function toInt(v) {
  if (v === null || v === undefined || v === '') return 0;
  const n = Number(String(v).replace(/[,\s원]/g, ''));
  if (!Number.isFinite(n)) return 0;
  return Math.round(n);
}

module.exports = { Ledger, toInt, VAT_CODES };
