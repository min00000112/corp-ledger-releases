'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const { Ledger, VAT_CODES } = require('./db');
const { GROUPS } = require('./accounts');
const { exportWorkbook } = require('./excel');
const { readTable } = require('./reader');
const updater = require('./updater');
const { ExternalBackup } = require('./backup');
const { payslipHtml } = require('./payslip');

let win, ledger;
if (process.env.LEDGER_DATA_DIR) app.setPath('userData', process.env.LEDGER_DATA_DIR);
// 이 PC 전용 폴더(설정·자동 백업·업데이트 기록)와 장부 폴더(회사 목록·장부 파일)를 나눔.
// 장부 폴더는 공유 폴더(\\PC이름\장부, NAS)로 바꿀 수 있어 여러 PC가 같은 장부를 씀.
const localDir = () => app.getPath('userData');
const locPath = () => path.join(localDir(), 'location.json');
let loc = null; // {dataDir, current}
function loadLoc() { try { loc = JSON.parse(fs.readFileSync(locPath(), 'utf8')); } catch { loc = {}; } }
function saveLoc() { fs.mkdirSync(localDir(), { recursive: true }); fs.writeFileSync(locPath(), JSON.stringify(loc, null, 2)); }
const dataDir = () => (loc && loc.dataDir) || localDir();
const isShared = () => !!(loc && loc.dataDir);
// 문제 확인용 기록: 이 PC의 데이터 폴더\error.log (최근 500KB)
function logError(where, err) {
  try {
    const f = path.join(localDir(), 'error.log');
    if (fs.existsSync(f) && fs.statSync(f).size > 500000) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, `${new Date().toISOString()} v${app.getVersion()} [${where}] ${err && err.stack ? err.stack : String(err)}\n`);
  } catch { /* 기록 실패는 무시 */ }
}
// 폴더에 읽고 쓸 수 있는지 확인
function checkDir(dir) {
  try {
    if (!fs.existsSync(dir)) return '폴더를 찾을 수 없습니다.';
    const t = path.join(dir, `.write-test-${process.pid}-${Date.now()}`);
    fs.writeFileSync(t, 'ok'); fs.unlinkSync(t);
    return null;
  } catch (e) { return `폴더에 쓸 수 없습니다 (${e.code || e.message}).`; }
}
// ---------- 여러 회사: companies.json 에 회사 목록, 회사마다 별도 SQLite 파일 ----------
const regPath = () => path.join(dataDir(), 'companies.json');
let reg = null; // {current, list:[{id, name, file}]}
function loadRegistry() {
  if (fs.existsSync(regPath())) {
    try { reg = JSON.parse(fs.readFileSync(regPath(), 'utf8')); } catch { reg = null; }
  }
  if (!reg || !Array.isArray(reg.list) || !reg.list.length) {
    // 1.2 이하 버전 데이터(ledger.sqlite)는 첫 번째 회사로 등록
    reg = { current: 'c1', list: [{ id: 'c1', name: '', file: 'ledger.sqlite' }] };
    saveRegistry();
  }
  // 어떤 회사를 열지는 PC마다 따로 기억 (공유 폴더에서 다른 PC의 선택에 끌려가지 않게)
  if (loc && loc.current && reg.list.find((c) => c.id === loc.current)) reg.current = loc.current;
  if (!reg.list.find((c) => c.id === reg.current)) reg.current = reg.list[0].id;
}
// 다른 PC가 회사를 추가·삭제했을 수 있으니 회사 목록을 다룰 때마다 다시 읽음
function refreshRegistry() {
  const cur = reg && reg.current;
  try { const r = JSON.parse(fs.readFileSync(regPath(), 'utf8')); if (Array.isArray(r.list) && r.list.length) reg = { ...r, current: cur || r.current }; } catch { /* 그대로 */ }
  if (!reg.list.find((c) => c.id === reg.current)) reg.current = reg.list[0].id;
}
function saveRegistry() {
  const tmp = `${regPath()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
  fs.renameSync(tmp, regPath());
  loc.current = reg.current; try { saveLoc(); } catch { /* 무시 */ }
}
const currentCompany = () => reg.list.find((c) => c.id === reg.current);
const dbPath = () => path.join(dataDir(), currentCompany().file);
let extBackup = null;
const getExtBackup = () => extBackup || (extBackup = new ExternalBackup({
  configPath: path.join(localDir(), 'backup.json'),
  companies: () => reg.list.map((c) => ({ id: c.id, name: c.name, file: path.join(dataDir(), c.file) })),
  beforeCopy: () => { if (ledger) ledger.saveIfDirty(); },
}));

function autoBackup() {
  // 회사별로 하루 1회 자동 백업 (회사마다 최근 30개 보관)
  try {
    if (!fs.existsSync(dbPath())) return;
    const dir = path.join(localDir(), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    const prefix = currentCompany().id === 'c1' ? 'ledger-' : `${currentCompany().id}-`;
    const target = path.join(dir, `${prefix}${today}.sqlite`);
    if (!fs.existsSync(target)) fs.copyFileSync(dbPath(), target);
    const files = fs.readdirSync(dir).filter((f) => f.startsWith(prefix) && /\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
    while (files.length > 30) fs.unlinkSync(path.join(dir, files.shift()));
  } catch (e) { console.error('auto backup failed', e); }
}
async function openCurrent() {
  if (ledger) { try { ledger.saveIfDirty(); ledger.db.close(); } catch { /* 이미 닫힘 */ } }
  autoBackup();
  ledger = await Ledger.open(dbPath());
  const c = currentCompany();
  const nm = ledger.getSettings().company_name;
  if (nm && nm !== c.name) { c.name = nm; saveRegistry(); }
  if (win) win.setTitle(`법인장부 - ${c.name || '회사'}`);
}

// 공유 장부 폴더에 연결할 수 없을 때: 다시 시도 / 이 PC 기본 위치로 / 종료
function ensureDataDir() {
  for (;;) {
    if (!isShared()) { fs.mkdirSync(dataDir(), { recursive: true }); return true; }
    const err = checkDir(dataDir());
    if (!err) return true;
    const r = dialog.showMessageBoxSync({ type: 'warning', title: '법인장부', buttons: ['다시 시도', '이 PC 기본 위치로 열기', '종료'], defaultId: 0, cancelId: 2,
      message: '장부 폴더에 연결할 수 없습니다.',
      detail: `${dataDir()}\n${err}\n\n장부를 공유하는 PC가 켜져 있는지, 같은 네트워크에 연결돼 있는지 확인한 뒤 "다시 시도"를 누르세요.\n"이 PC 기본 위치로 열기"를 누르면 공유 설정을 끄고 이 PC에 있는 장부를 엽니다. (공유 폴더의 장부와는 따로입니다)` });
    if (r === 1) { delete loc.dataDir; saveLoc(); continue; }
    if (r === 2) return false;
  }
}

async function createWindow() {
  loadLoc();
  if (!ensureDataDir()) { app.exit(0); return; }
  loadRegistry();
  await openCurrent();
  win = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1100, minHeight: 700,
    title: '법인장부', backgroundColor: '#f5f6f8',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.setTitle(`법인장부 - ${currentCompany().name || '회사'}`);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });
}

// 렌더러에서 호출 가능한 DB 메서드(화이트리스트)
const METHODS = ['getSettings', 'saveSettings', 'listAccounts', 'saveAccount', 'deleteAccount',
  'listPartners', 'savePartner', 'deletePartner', 'saveEntry', 'saveQuickEntry', 'buildQuickEntry',
  'deleteEntry', 'getEntry', 'listEntries', 'ledger', 'trialBalance', 'incomeStatement', 'balanceSheet',
  'monthlySummary', 'byAccount', 'byPartner', 'accountBalance', 'vatReport', 'createVatSettlement', 'fiscalYearStart',
  'buildSalesEntry', 'saveSalesEntry', 'salesBook', 'vatReturn', 'partnerBalances', 'dailySummary',
  'importHints', 'importCheck', 'saveImport',
  'listEmployees', 'saveEmployee', 'deleteEmployee', 'payrollPreview', 'getPayroll', 'listPayrollRuns', 'savePayroll', 'deletePayroll',
  'withholdingSummary', 'setPayslipNote', 'corporateTaxEstimate', 'createCorporateTaxEntry', 'aging'];

ipcMain.handle('db', async (_e, method, args) => {
  if (!METHODS.includes(method)) return { error: '허용되지 않은 요청' };
  try {
    try { ledger.reloadIfChanged(); } catch { /* 읽기 실패 시 메모리 내용 사용 */ }
    const ok = ledger[method](...(args || []));
    if (method === 'saveImport') logError('import-ok', `${ok.saved}건 저장 → ${dbPath()}`);
    if (method === 'saveSettings') { currentCompany().name = ok.company_name || currentCompany().name; saveRegistry(); win.setTitle(`법인장부 - ${currentCompany().name || '회사'}`); }
    return { ok };
  } catch (err) {
    logError(method, err);
    return { error: err.message };
  }
});

ipcMain.handle('meta', () => ({ groups: GROUPS, vatCodes: VAT_CODES, dbPath: dbPath(), dataDir: dataDir(), shared: isShared(), version: app.getVersion() }));

// ---------- 장부 저장 위치 (여러 PC 함께 쓰기) ----------
ipcMain.handle('location-get', () => ({ dataDir: dataDir(), shared: isShared(), localDir: localDir() }));
ipcMain.handle('location-browse', async () => {
  const r = await dialog.showOpenDialog(win, { title: '장부를 저장할 폴더 (공유 폴더)', properties: ['openDirectory', 'createDirectory'] });
  return r.canceled || !r.filePaths[0] ? { canceled: true } : { ok: r.filePaths[0] };
});
ipcMain.handle('location-set', async (_e, target) => {
  target = String(target || '').trim();
  const toLocal = !target;
  const dest = toLocal ? localDir() : path.resolve(target);
  if (path.resolve(dest) === path.resolve(dataDir())) return { error: '지금 쓰고 있는 폴더입니다.' };
  if (!toLocal) { const err = checkDir(dest); if (err) return { error: `${dest}\n${err}` }; }
  const hasLedger = fs.existsSync(path.join(dest, 'companies.json')) || fs.existsSync(path.join(dest, 'ledger.sqlite'));
  let names = '';
  if (hasLedger) { try { names = JSON.parse(fs.readFileSync(path.join(dest, 'companies.json'), 'utf8')).list.map((c) => c.name || c.id).join(', '); } catch { names = ''; } }
  const mine = reg.list.length;
  const opt = hasLedger
    ? { buttons: ['이 폴더의 장부 쓰기', '취소'], message: '이 폴더에 이미 장부가 있습니다.', detail: `${dest}\n회사: ${names || '(확인 불가)'}\n\n이 장부를 열어 함께 씁니다. 지금 보고 있는 장부(${dataDir()})는 지우지 않고 그대로 남겨 둡니다.` }
    : { buttons: ['지금 장부를 옮겨서 쓰기', '취소'], message: toLocal ? '이 PC 기본 위치로 되돌립니다.' : '이 폴더를 장부 폴더로 씁니다.', detail: `${dest}\n\n지금 장부(회사 ${mine}개)를 이 폴더로 복사해서 씁니다. 원래 있던 파일은 지우지 않습니다.${toLocal ? '' : '\n다른 PC에서는 회사등록·백업 화면에서 같은 폴더를 지정하면 같은 장부를 씁니다.'}` };
  const c = await dialog.showMessageBox(win, { type: 'question', defaultId: 0, cancelId: 1, ...opt });
  if (c.response !== 0) return { canceled: true };
  try {
    if (ledger) ledger.saveIfDirty();
    if (!hasLedger) {
      // 회사 목록과 장부 파일 복사 (임시 이름으로 복사 후 바꿔서 반쯤 복사된 파일이 남지 않게)
      for (const co of reg.list) {
        const src = path.join(dataDir(), co.file);
        if (!fs.existsSync(src)) continue;
        const tmp = path.join(dest, `${co.file}.copying`);
        fs.copyFileSync(src, tmp); fs.renameSync(tmp, path.join(dest, co.file));
      }
      fs.writeFileSync(path.join(dest, 'companies.json'), JSON.stringify({ current: reg.current, list: reg.list }, null, 2));
    }
    if (toLocal) delete loc.dataDir; else loc.dataDir = dest;
    if (hasLedger) delete loc.current;
    saveLoc();
    loadRegistry();
    await openCurrent();
    return { ok: dataDir() };
  } catch (e) { return { error: `옮기지 못했습니다: ${e.message}` }; }
});

ipcMain.handle('export-excel', async (_e, { fileName, sheets }) => {
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), fileName.replace(/[\\/:*?"<>|]/g, '_') + '.xlsx'),
    filters: [{ name: 'Excel', extensions: ['xlsx'] }],
  });
  if (r.canceled) return { canceled: true };
  try {
    const s = ledger.getSettings();
    await exportWorkbook(r.filePath, sheets, s.company_name);
    shell.showItemInFolder(r.filePath);
    return { ok: r.filePath };
  } catch (err) { return { error: err.message }; }
});

ipcMain.handle('backup', async () => {
  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '');
  const r = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath('documents'), `법인장부_백업_${stamp}.sqlite`),
    filters: [{ name: '법인장부 백업', extensions: ['sqlite'] }],
  });
  if (r.canceled) return { canceled: true };
  fs.writeFileSync(r.filePath, ledger.exportBytes());
  return { ok: r.filePath };
});

// 지정 폴더 자동 백업
ipcMain.handle('backup-config', () => ({ ...getExtBackup().get(), dataBackupDir: path.join(localDir(), 'backups') }));
ipcMain.handle('backup-config-set', (_e, patch) => getExtBackup().set(patch || {}));
ipcMain.handle('backup-choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: '백업 파일을 저장할 폴더', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  getExtBackup().set({ folder: r.filePaths[0] });
  return { ok: getExtBackup().run('폴더 지정') };
});
ipcMain.handle('backup-run-now', () => getExtBackup().run('지금 백업'));
// 폴더 열기: shell.openPath가 실패하면 탐색기로 직접 연다
async function openFolder(dir) {
  try {
    if (!dir) return { error: '열 폴더가 없습니다.' };
    if (!fs.existsSync(dir)) return { error: `폴더를 찾을 수 없습니다: ${dir} (USB·외장 드라이브나 공유 PC가 연결돼 있는지 확인하세요)` };
    const err = await shell.openPath(dir);
    if (!err) return { ok: dir };
    logError('openPath', new Error(err + ' : ' + dir));
    if (process.platform === 'win32') {
      require('child_process').spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
      return { ok: dir };
    }
    return { error: `폴더를 열지 못했습니다: ${err}` };
  } catch (e) { logError('openFolder', e); return { error: `폴더를 열지 못했습니다: ${e.message}` }; }
}
ipcMain.handle('backup-open-folder', () => {
  const c = getExtBackup().get();
  if (!c.folder) {
    // 지정 폴더가 없으면 이 PC의 자동 백업(backups) 폴더를 연다
    const dir = path.join(localDir(), 'backups'); fs.mkdirSync(dir, { recursive: true });
    return openFolder(dir);
  }
  const p = path.join(c.folder, '법인장부 백업');
  return openFolder(fs.existsSync(p) ? p : c.folder);
});

ipcMain.handle('restore', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: '법인장부 백업', extensions: ['sqlite', 'db'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  const c = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['복원', '취소'], defaultId: 1, cancelId: 1,
    message: '현재 데이터를 백업 파일로 바꿀까요?', detail: '복원 전 현재 데이터는 backups 폴더에 자동 저장됩니다.',
  });
  if (c.response !== 0) return { canceled: true };
  try {
    const dir = path.join(localDir(), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `before-restore-${Date.now()}.sqlite`), ledger.exportBytes());
    ledger.replaceWith(fs.readFileSync(r.filePaths[0]));
    return { ok: r.filePaths[0] };
  } catch (err) { return { error: err.message }; }
});

// ---------- 회사 도장 이미지 (회사 장부 안에 저장) ----------
// 흰 배경은 투명하게 바꾸고 최대 360px로 줄여 PNG data URL로 저장
function sealDataUrl(file) {
  let img = nativeImage.createFromPath(file);
  if (img.isEmpty()) throw new Error('이미지를 읽지 못했습니다. PNG 또는 JPG 파일을 고르세요.');
  const { width, height } = img.getSize();
  const max = 360;
  if (Math.max(width, height) > max) img = img.resize(width >= height ? { width: max, quality: 'best' } : { height: max, quality: 'best' });
  const sz = img.getSize();
  const bmp = Buffer.from(img.toBitmap()); // BGRA
  for (let i = 0; i < bmp.length; i += 4) {
    const b = bmp[i], g = bmp[i + 1], r = bmp[i + 2];
    const minC = Math.min(r, g, b);
    if (minC > 235) bmp[i + 3] = 0; // 거의 흰색 → 투명
    else if (minC > 200) bmp[i + 3] = Math.min(bmp[i + 3], Math.round((235 - minC) / 35 * 255)); // 경계 부드럽게
  }
  return 'data:image/png;base64,' + nativeImage.createFromBitmap(bmp, { width: sz.width, height: sz.height }).toPNG().toString('base64');
}
ipcMain.handle('seal-choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: '회사 도장 이미지', properties: ['openFile'], filters: [{ name: '이미지', extensions: ['png', 'jpg', 'jpeg', 'bmp'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  try {
    ledger.reloadIfChanged();
    return { ok: ledger.saveSettings({ seal_image: sealDataUrl(r.filePaths[0]), seal_on_payslip: '1' }) };
  } catch (e) { return { error: e.message }; }
});
ipcMain.handle('seal-clear', () => { ledger.reloadIfChanged(); return { ok: ledger.saveSettings({ seal_image: '' }) }; });

// ---------- 급여명세서: 미리보기·PDF·인쇄 ----------
// opts: {ym, ids:[employee_id], mode:'preview'|'pdf'|'pdfs'|'print'}
async function renderPayslip(html, show) {
  const w = new BrowserWindow({ show: !!show, width: 900, height: 1000, title: '급여명세서', autoHideMenuBar: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: false } });
  w.setMenu(null);
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return w;
}
const pdfOf = async (html) => { const w = await renderPayslip(html, false); try { return await w.webContents.printToPDF({ pageSize: 'A4', printBackground: true, margins: { marginType: 'none' } }); } finally { w.destroy(); } };
const fileSafe = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim();
ipcMain.handle('payslip', async (_e, opts) => {
  try {
    ledger.reloadIfChanged();
    const run = ledger.getPayroll(opts.ym);
    if (!run) return { error: '확정한 급여대장이 없습니다.' };
    const ids = new Set((opts.ids || []).map(Number));
    const lines = run.lines.filter((l) => !ids.size || ids.has(l.employee_id));
    if (!lines.length) return { error: '직원을 선택하세요.' };
    const company = ledger.getSettings();
    const [y, m] = opts.ym.split('-');
    if (opts.mode === 'preview') { await renderPayslip(payslipHtml(run, lines, company), true); return { ok: true }; }
    if (opts.mode === 'print') {
      const w = await renderPayslip(payslipHtml(run, lines, company), false);
      return await new Promise((res) => w.webContents.print({ silent: false, printBackground: true }, (ok, why) => { w.destroy(); res(ok ? { ok: true } : why === 'cancelled' ? { canceled: true } : { error: `인쇄하지 못했습니다 (${why})` }); }));
    }
    if (opts.mode === 'pdfs') {
      const r = await dialog.showOpenDialog(win, { title: '직원별 급여명세서 PDF를 저장할 폴더', properties: ['openDirectory', 'createDirectory'] });
      if (r.canceled || !r.filePaths[0]) return { canceled: true };
      for (const l of lines) {
        const f = path.join(r.filePaths[0], `${y}년${m}월_급여명세서_${fileSafe(l.name)}${l.code ? '_' + fileSafe(l.code) : ''}.pdf`);
        fs.writeFileSync(f, await pdfOf(payslipHtml(run, [l], company)));
      }
      shell.openPath(r.filePaths[0]);
      return { ok: lines.length };
    }
    const r = await dialog.showSaveDialog(win, {
      defaultPath: path.join(app.getPath('documents'), `${y}년${m}월_급여명세서${lines.length === 1 ? '_' + fileSafe(lines[0].name) : ''}.pdf`),
      filters: [{ name: 'PDF', extensions: ['pdf'] }] });
    if (r.canceled) return { canceled: true };
    fs.writeFileSync(r.filePath, await pdfOf(payslipHtml(run, lines, company)));
    shell.openPath(r.filePath);
    return { ok: lines.length };
  } catch (err) { return { error: err.message }; }
});

ipcMain.handle('open-table', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: '엑셀·CSV', extensions: ['xlsx', 'xls', 'csv', 'xlsm', 'txt'] }] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  try {
    return { ok: { file: path.basename(r.filePaths[0]), sheets: await readTable(r.filePaths[0]) } };
  } catch (err) { return { error: '파일을 읽지 못했습니다: ' + err.message }; }
});

// ---------- 회사 목록 ----------
ipcMain.handle('companies', () => { refreshRegistry(); return { current: reg.current, list: reg.list.map((c) => ({ id: c.id, name: c.name || '(이름 없음)', file: c.file })) }; });
ipcMain.handle('company-add', async (_e, name) => {
  name = String(name || '').trim();
  if (!name) return { error: '회사명을 입력하세요.' };
  refreshRegistry();
  let n = reg.list.length + 1;
  while (fs.existsSync(path.join(dataDir(), `company-${n}.sqlite`))) n++;
  while (reg.list.find((c) => c.id === 'c' + n)) n++;
  const c = { id: 'c' + n, name, file: `company-${n}.sqlite` };
  reg.list.push(c);
  reg.current = c.id; saveRegistry();
  await openCurrent();
  ledger.saveSettings({ company_name: name });
  return { ok: c.id };
});
ipcMain.handle('company-switch', async (_e, id) => {
  refreshRegistry();
  if (!reg.list.find((c) => c.id === id)) return { error: '회사를 찾을 수 없습니다.' };
  reg.current = id; saveRegistry();
  await openCurrent();
  return { ok: id };
});
ipcMain.handle('company-delete', async (_e, id) => {
  refreshRegistry();
  const c = reg.list.find((x) => x.id === id);
  if (!c) return { error: '회사를 찾을 수 없습니다.' };
  if (reg.list.length === 1) return { error: '마지막 회사는 삭제할 수 없습니다.' };
  if (id === reg.current) return { error: '지금 열려 있는 회사는 삭제할 수 없습니다. 다른 회사로 전환한 뒤 삭제하세요.' };
  const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['삭제', '취소'], defaultId: 1, cancelId: 1,
    message: `"${c.name}" 회사를 목록에서 삭제할까요?`, detail: '데이터 파일은 지우지 않고 backups 폴더로 옮겨 둡니다. 필요하면 "백업에서 복원"으로 되살릴 수 있습니다.' });
  if (r.response !== 0) return { canceled: true };
  const src = path.join(dataDir(), c.file);
  if (fs.existsSync(src)) {
    const dir = path.join(dataDir(), 'backups'); fs.mkdirSync(dir, { recursive: true });
    fs.renameSync(src, path.join(dir, `deleted-${c.id}-${Date.now()}.sqlite`));
  }
  reg.list = reg.list.filter((x) => x.id !== id); saveRegistry();
  return { ok: true };
});

ipcMain.handle('open-data-folder', () => openFolder(dataDir()));

ipcMain.handle('update-check', () => updater.check());
ipcMain.handle('update-status', () => updater.status());
ipcMain.handle('update-install', () => updater.install());

// ---------- 장부 파일(.sqlite)을 더블클릭해서 열기 ----------
const fileArg = (argv) => argv.slice(1).find((a) => /\.(sqlite|db)$/i.test(a) && fs.existsSync(a));
async function openLedgerFile(file) {
  if (!file || !win) return;
  try {
    refreshRegistry();
    const full = path.resolve(file);
    // 1) 지금 장부 폴더에 있는 회사 파일이면 그 회사로 전환
    const c = reg.list.find((x) => path.resolve(path.join(dataDir(), x.file)).toLowerCase() === full.toLowerCase());
    if (c) {
      if (reg.current !== c.id) { reg.current = c.id; saveRegistry(); await openCurrent(); win.webContents.reload(); }
      return;
    }
    // 2) 다른 장부 폴더(공유 폴더 등)의 회사 파일이면: 그 폴더를 이 PC의 장부 폴더로 바꿔서 함께 쓰기
    const fdir = path.dirname(full);
    let other = null;
    try { other = JSON.parse(fs.readFileSync(path.join(fdir, 'companies.json'), 'utf8')); } catch { other = null; }
    const oc = other && Array.isArray(other.list) && other.list.find((x) => x.file && x.file.toLowerCase() === path.basename(full).toLowerCase());
    if (oc) {
      const q = await dialog.showMessageBox(win, {
        type: 'question', buttons: ['이 폴더 장부를 함께 쓰기', '취소'], defaultId: 0, cancelId: 1,
        message: `"${oc.name || oc.id}" 장부가 있는 폴더입니다. 이 폴더의 장부를 함께 쓸까요?`,
        detail: `${fdir}\n\n이 PC의 장부 저장 위치를 이 폴더로 바꿔서, 다른 PC와 같은 장부를 씁니다. 복사본을 만들지 않으므로 여기서 입력한 내용이 다른 PC에도 그대로 보입니다.\n지금 보던 장부(${dataDir()})는 지우지 않고 남겨 둡니다.`,
      });
      if (q.response !== 0) return;
      const err = checkDir(fdir);
      if (err) { dialog.showMessageBox(win, { type: 'error', message: '이 폴더를 쓸 수 없습니다.', detail: `${fdir}\n${err}` }); return; }
      if (ledger) ledger.saveIfDirty();
      loc.dataDir = fdir; delete loc.current; saveLoc();
      loadRegistry();
      if (reg.list.find((x) => x.id === oc.id)) { reg.current = oc.id; saveRegistry(); }
      await openCurrent(); win.webContents.reload();
      return;
    }
    // 3) 다른 곳의 파일(백업 등): 장부 파일인지 확인하고 어떻게 열지 묻기
    const tmp = path.join(app.getPath('temp'), `ledger-open-${Date.now()}.sqlite`);
    fs.copyFileSync(full, tmp);
    let name = '';
    try { const L = await Ledger.open(tmp); name = L.getSettings().company_name || ''; L.db.close(); }
    catch { try { fs.unlinkSync(tmp); } catch { /* 무시 */ } dialog.showMessageBox(win, { type: 'error', message: '법인장부 파일이 아닙니다.', detail: full }); return; }
    const cur = currentCompany().name || '지금 회사';
    const r = await dialog.showMessageBox(win, {
      type: 'question', buttons: ['새 회사로 추가해서 열기', `"${cur}"를 이 파일로 복원`, '취소'], defaultId: 0, cancelId: 2,
      message: `${name ? `"${name}" ` : ''}장부 파일을 열까요?`,
      detail: `${full}\n\n· 새 회사로 추가: 지금 장부는 그대로 두고 회사 목록에 추가해서 엽니다.\n· 복원: 지금 회사의 장부를 이 파일 내용으로 바꿉니다. 바꾸기 전 장부는 backups 폴더에 저장됩니다.`,
    });
    if (r.response === 0) {
      let n = reg.list.length + 1;
      while (fs.existsSync(path.join(dataDir(), `company-${n}.sqlite`)) || reg.list.find((x) => x.id === 'c' + n)) n++;
      const nc = { id: 'c' + n, name: name || path.basename(full, path.extname(full)), file: `company-${n}.sqlite` };
      fs.copyFileSync(tmp, path.join(dataDir(), nc.file));
      reg.list.push(nc); reg.current = nc.id; saveRegistry();
      await openCurrent(); win.webContents.reload();
    } else if (r.response === 1) {
      const dir = path.join(localDir(), 'backups'); fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `before-restore-${Date.now()}.sqlite`), ledger.exportBytes());
      ledger.replaceWith(fs.readFileSync(full));
      await openCurrent(); win.webContents.reload();
    }
    try { fs.unlinkSync(tmp); } catch { /* 무시 */ }
  } catch (e) { logError('openLedgerFile', e); dialog.showMessageBox(win, { type: 'error', message: '파일을 열지 못했습니다.', detail: e.message }); }
}
// 이미 켜져 있으면 새로 켜지 않고 그 창에서 연다
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
app.on('second-instance', (_e, argv) => {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.focus();
  openLedgerFile(fileArg(argv));
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  await createWindow();
  if (!win) return;
  const startFile = fileArg(process.argv);
  if (startFile) win.webContents.once('did-finish-load', () => openLedgerFile(startFile));
  const daily = getExtBackup().runDailyIfDue();
  if (daily && daily.error) win.webContents.once('did-finish-load', () => win.webContents.send('backup-failed', daily.error));
  updater.init({ getWin: () => win, beforeInstall: () => { if (ledger) ledger.saveIfDirty(); } });
  // 공유 폴더: 다른 PC가 저장했는지 몇 초마다 확인해서 화면에 알림
  setInterval(() => {
    if (!isShared() || !ledger || !win || win.isDestroyed()) return;
    try { if (ledger.reloadIfChanged()) win.webContents.send('data-changed'); } catch (e) { logError('poll', e); }
  }, 4000);
});
let exitBackupDone = false;
app.on('before-quit', () => {
  if (!gotLock) return;
  try { if (ledger) ledger.saveIfDirty(); } catch { /* 무시 */ }
  if (!exitBackupDone) { exitBackupDone = true; try { getExtBackup().runOnExit(); } catch { /* 종료는 막지 않음 */ } }
});
app.on('window-all-closed', () => app.quit());
