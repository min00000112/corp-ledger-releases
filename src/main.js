'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { Ledger, VAT_CODES } = require('./db');
const { GROUPS } = require('./accounts');
const { exportWorkbook } = require('./excel');
const { readTable } = require('./reader');
const updater = require('./updater');
const { ExternalBackup } = require('./backup');

let win, ledger;
if (process.env.LEDGER_DATA_DIR) app.setPath('userData', process.env.LEDGER_DATA_DIR);
const dataDir = () => app.getPath('userData');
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
  if (!reg.list.find((c) => c.id === reg.current)) reg.current = reg.list[0].id;
}
function saveRegistry() {
  const tmp = regPath() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(reg, null, 2));
  fs.renameSync(tmp, regPath());
}
const currentCompany = () => reg.list.find((c) => c.id === reg.current);
const dbPath = () => path.join(dataDir(), currentCompany().file);
let extBackup = null;
const getExtBackup = () => extBackup || (extBackup = new ExternalBackup({
  configPath: path.join(dataDir(), 'backup.json'),
  companies: () => reg.list.map((c) => ({ id: c.id, name: c.name, file: path.join(dataDir(), c.file) })),
  beforeCopy: () => { if (ledger) ledger.save(); },
}));

function autoBackup() {
  // 회사별로 하루 1회 자동 백업 (회사마다 최근 30개 보관)
  try {
    if (!fs.existsSync(dbPath())) return;
    const dir = path.join(dataDir(), 'backups');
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
  if (ledger) { try { ledger.save(); ledger.db.close(); } catch { /* 이미 닫힘 */ } }
  autoBackup();
  ledger = await Ledger.open(dbPath());
  const c = currentCompany();
  const nm = ledger.getSettings().company_name;
  if (nm && nm !== c.name) { c.name = nm; saveRegistry(); }
  if (win) win.setTitle(`법인장부 - ${c.name || '회사'}`);
}

async function createWindow() {
  fs.mkdirSync(dataDir(), { recursive: true });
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
  'withholdingSummary', 'corporateTaxEstimate', 'createCorporateTaxEntry', 'aging'];

ipcMain.handle('db', async (_e, method, args) => {
  if (!METHODS.includes(method)) return { error: '허용되지 않은 요청' };
  try {
    const ok = ledger[method](...(args || []));
    if (method === 'saveSettings') { currentCompany().name = ok.company_name || currentCompany().name; saveRegistry(); win.setTitle(`법인장부 - ${currentCompany().name || '회사'}`); }
    return { ok };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('meta', () => ({ groups: GROUPS, vatCodes: VAT_CODES, dbPath: dbPath(), version: app.getVersion() }));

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
ipcMain.handle('backup-config', () => ({ ...getExtBackup().get(), dataBackupDir: path.join(dataDir(), 'backups') }));
ipcMain.handle('backup-config-set', (_e, patch) => getExtBackup().set(patch || {}));
ipcMain.handle('backup-choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: '백업 파일을 저장할 폴더', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { canceled: true };
  getExtBackup().set({ folder: r.filePaths[0] });
  return { ok: getExtBackup().run('폴더 지정') };
});
ipcMain.handle('backup-run-now', () => getExtBackup().run('지금 백업'));
ipcMain.handle('backup-open-folder', () => {
  const c = getExtBackup().get();
  if (!c.folder) return { error: '백업 폴더가 지정되지 않았습니다.' };
  const p = path.join(c.folder, '법인장부 백업');
  return shell.openPath(fs.existsSync(p) ? p : c.folder);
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
    const dir = path.join(dataDir(), 'backups');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `before-restore-${Date.now()}.sqlite`), ledger.exportBytes());
    ledger.replaceWith(fs.readFileSync(r.filePaths[0]));
    return { ok: r.filePaths[0] };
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
ipcMain.handle('companies', () => ({ current: reg.current, list: reg.list.map((c) => ({ id: c.id, name: c.name || '(이름 없음)', file: c.file })) }));
ipcMain.handle('company-add', async (_e, name) => {
  name = String(name || '').trim();
  if (!name) return { error: '회사명을 입력하세요.' };
  let n = reg.list.length + 1;
  while (reg.list.find((c) => c.id === 'c' + n)) n++;
  const c = { id: 'c' + n, name, file: `company-${n}.sqlite` };
  reg.list.push(c);
  reg.current = c.id; saveRegistry();
  await openCurrent();
  ledger.saveSettings({ company_name: name });
  return { ok: c.id };
});
ipcMain.handle('company-switch', async (_e, id) => {
  if (!reg.list.find((c) => c.id === id)) return { error: '회사를 찾을 수 없습니다.' };
  reg.current = id; saveRegistry();
  await openCurrent();
  return { ok: id };
});
ipcMain.handle('company-delete', async (_e, id) => {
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

ipcMain.handle('open-data-folder', () => shell.openPath(dataDir()));

ipcMain.handle('update-check', () => updater.check());
ipcMain.handle('update-status', () => updater.status());
ipcMain.handle('update-install', () => updater.install());

app.whenReady().then(async () => {
  await createWindow();
  const daily = getExtBackup().runDailyIfDue();
  if (daily && daily.error) win.webContents.once('did-finish-load', () => win.webContents.send('backup-failed', daily.error));
  updater.init({ getWin: () => win, beforeInstall: () => { if (ledger) ledger.save(); } });
});
let exitBackupDone = false;
app.on('before-quit', () => {
  try { if (ledger) ledger.save(); } catch { /* 무시 */ }
  if (!exitBackupDone) { exitBackupDone = true; try { getExtBackup().runOnExit(); } catch { /* 종료는 막지 않음 */ } }
});
app.on('window-all-closed', () => app.quit());
