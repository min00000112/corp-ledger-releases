// 자동 업데이트 (GitHub 릴리스). 설치형(Setup)으로 설치한 경우에만 동작한다.
const { app, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

let updater = null;
let state = { status: 'idle', message: '' };
let getWin = () => null;
let beforeInstall = () => {};

function supported() {
  return app.isPackaged && fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'));
}

function send(status, message, extra = {}) {
  state = { status, message, ...extra };
  const w = getWin();
  if (w && !w.isDestroyed()) w.webContents.send('update-status', state);
}

function init(opts) {
  getWin = opts.getWin; beforeInstall = opts.beforeInstall || beforeInstall;
  if (!supported()) return;
  ({ autoUpdater: updater } = require('electron-updater'));
  // 문제 확인용 기록: %APPDATA%\corp-ledger\update.log (최근 200KB)
  const logFile = path.join(app.getPath('userData'), 'update.log');
  const log = (lv) => (...a) => { try {
    if (fs.existsSync(logFile) && fs.statSync(logFile).size > 200000) fs.renameSync(logFile, logFile + '.old');
    fs.appendFileSync(logFile, `${new Date().toISOString()} [${lv}] ${a.map((x) => (x && x.stack) || String(x)).join(' ')}\n`);
  } catch { /* 기록 실패는 무시 */ } };
  updater.logger = { info: log('info'), warn: log('warn'), error: log('error'), debug: () => {} };
  updater.autoDownload = true;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => send('checking', '업데이트 확인 중…'));
  updater.on('update-not-available', () => send('latest', `최신 버전입니다. (${app.getVersion()})`));
  updater.on('update-available', (i) => send('downloading', `새 버전 ${i.version}을 받는 중입니다…`, { version: i.version }));
  updater.on('download-progress', (p) => send('downloading', `새 버전을 받는 중입니다… ${Math.round(p.percent)}%`, { percent: p.percent }));
  updater.on('error', (e) => send('error', `업데이트 확인에 실패했습니다: ${String(e && e.message || e).split('\n')[0].slice(0, 160)}`, { detail: String(e && e.message || e) }));
  updater.on('update-downloaded', async (i) => {
    send('ready', `새 버전 ${i.version}이 준비됐습니다. 프로그램을 다시 시작하면 적용됩니다.`, { version: i.version });
    const w = getWin();
    const r = await dialog.showMessageBox(w, {
      type: 'info', buttons: ['지금 재시작', '나중에'], defaultId: 0, cancelId: 1,
      title: '업데이트', message: `법인장부 ${i.version} 업데이트가 준비됐습니다.`,
      detail: '지금 재시작하면 바로 적용됩니다. "나중에"를 누르면 프로그램을 끌 때 자동으로 설치됩니다. 장부 데이터는 그대로 유지됩니다.',
    });
    if (r.response === 0) install();
  });
  setTimeout(() => check(), 4000);
}

function check() {
  if (!supported()) {
    state = { status: 'unsupported', message: '자동 업데이트는 설치형(Setup)으로 설치한 경우에만 됩니다.' };
    return state;
  }
  updater.checkForUpdates().catch((e) => send('error', '업데이트 확인에 실패했습니다. 인터넷 연결을 확인하세요.', { detail: String(e && e.message || e) }));
  return state;
}

function install() {
  if (!updater) return;
  try { beforeInstall(); } catch { /* 저장 실패는 무시하지 않고 아래에서 진행 */ }
  setImmediate(() => updater.quitAndInstall(false, true));
}

module.exports = { init, check, install, status: () => (supported() ? state : { status: 'unsupported', message: '자동 업데이트는 설치형(Setup)으로 설치한 경우에만 됩니다.' }) };
