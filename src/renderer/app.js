'use strict';
/* 법인장부 화면 로직 */

// ---------------- 공통 유틸 ----------------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const main = $('#main');
const fmt = (n) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString('ko-KR'));
const fmtS = (n) => { const v = Number(n || 0); return `<span class="${v < 0 ? 'neg' : ''}">${v.toLocaleString('ko-KR')}</span>`; };
const parseAmt = (v) => { const n = Number(String(v || '').replace(/[^\d.-]/g, '')); return Number.isFinite(n) ? Math.round(n) : 0; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
const lastDay = (y, m) => new Date(y, m, 0).getDate(); // m: 1-12

async function db(method, ...args) {
  const r = await window.api.db(method, ...args);
  if (r.error) throw new Error(r.error);
  return r.ok;
}
function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'show' + (err ? ' err' : '');
  clearTimeout(t._h); t._h = setTimeout(() => (t.className = ''), err ? 4000 : 2200);
}
async function safe(fn) {
  try { return await fn(); } catch (e) {
    // 저장 실패는 잠깐 뜨고 사라지면 놓치기 쉬우므로 창으로 알림
    if (/저장하지 못했습니다/.test(e.message)) {
      openModal(`<h2>저장하지 못했습니다</h2><p>${esc(e.message)}</p><p class="muted">장부 폴더가 있는 PC가 켜져 있는지, 네트워크가 연결돼 있는지 확인한 뒤 다시 저장하세요.</p><div class="toolbar"><span class="spacer"></span><button class="primary" id="m-ok">확인</button></div>`);
      $('#m-ok').onclick = closeModal;
    } else toast(e.message, true);
  }
}
function bindMoney(root = document) {
  $$('input.money', root).forEach((i) => {
    if (i._bound) return; i._bound = true;
    i.addEventListener('blur', () => { if (i.value !== '') i.value = fmt(parseAmt(i.value)); });
    i.addEventListener('focus', () => { if (i.value !== '') i.value = String(parseAmt(i.value)); i.select(); });
  });
}
function openModal(html) { $('#modal-box').innerHTML = html; $('#modal').classList.remove('hidden'); bindMoney($('#modal-box')); }
function closeModal() { $('#modal').classList.add('hidden'); $('#modal-box').style.width = ''; }
$('#modal').addEventListener('mousedown', (e) => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeModal(); });

// 툴팁
const tip = $('#tooltip');
document.addEventListener('mousemove', (e) => {
  const t = e.target.closest('[data-tip]');
  if (!t) { tip.style.display = 'none'; return; }
  tip.innerHTML = t.dataset.tip; tip.style.display = 'block';
  const x = Math.min(e.clientX + 14, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = x + 'px'; tip.style.top = (e.clientY + 14) + 'px';
});

// ---------------- 기간 ----------------
function periodPresets() {
  const d = new Date(), y = d.getFullYear(), m = d.getMonth() + 1, q = Math.ceil(m / 3);
  return {
    thisMonth: ['이번 달', `${y}-${pad(m)}-01`, `${y}-${pad(m)}-${lastDay(y, m)}`],
    lastMonth: (() => { const lm = m === 1 ? 12 : m - 1, ly = m === 1 ? y - 1 : y; return ['지난 달', `${ly}-${pad(lm)}-01`, `${ly}-${pad(lm)}-${lastDay(ly, lm)}`]; })(),
    thisQuarter: ['이번 분기', `${y}-${pad(q * 3 - 2)}-01`, `${y}-${pad(q * 3)}-${lastDay(y, q * 3)}`],
    thisYear: ['올해', `${y}-01-01`, `${y}-12-31`],
    lastYear: ['작년', `${y - 1}-01-01`, `${y - 1}-12-31`],
  };
}
function periodBar(id, from, to) {
  const p = periodPresets();
  return `<div class="row" id="${id}">
    <input type="date" class="from" value="${from}"> ~ <input type="date" class="to" value="${to}">
    ${Object.entries(p).map(([k, v]) => `<button class="small" data-preset="${k}">${v[0]}</button>`).join('')}
  </div>`;
}
function wirePeriod(id, onChange) {
  const el = $('#' + id);
  const p = periodPresets();
  $$('[data-preset]', el).forEach((b) => b.addEventListener('click', () => {
    const v = p[b.dataset.preset]; $('.from', el).value = v[1]; $('.to', el).value = v[2]; onChange(v[1], v[2]);
  }));
  $$('input', el).forEach((i) => i.addEventListener('change', () => onChange($('.from', el).value, $('.to', el).value)));
}

// ---------------- 상태 ----------------
const S = { accounts: [], partners: [], settings: {}, meta: {}, page: 'dashboard', params: {}, memo: {} };
const TYPE_LABEL = { asset: '자산', liability: '부채', equity: '자본', revenue: '수익', expense: '비용' };
const acctName = (code) => (S.accounts.find((a) => a.code === code) || {}).name || code;
async function loadRefs() {
  [S.accounts, S.partners, S.settings] = await Promise.all([db('listAccounts'), db('listPartners'), db('getSettings')]);
  $('#company-label').textContent = S.settings.company_name || '복식부기';
}
function acctOptions(selected, filter = () => true, withBlank = true) {
  const groups = {};
  for (const a of S.accounts.filter((a) => (a.active || a.code === selected) && filter(a))) (groups[a.type] ||= []).push(a);
  return (withBlank ? '<option value="">계정 선택</option>' : '') + Object.entries(groups).map(([t, list]) =>
    `<optgroup label="${TYPE_LABEL[t]}">${list.map((a) => `<option value="${a.code}" ${a.code === selected ? 'selected' : ''}>${a.code} ${esc(a.name)}</option>`).join('')}</optgroup>`).join('');
}
function partnerOptions(selected, blank = '거래처 없음') {
  return `<option value="">${blank}</option>` + S.partners.map((p) => `<option value="${p.id}" ${String(p.id) === String(selected) ? 'selected' : ''}>${esc(p.name)}${p.biz_no ? ' (' + esc(p.biz_no) + ')' : ''}</option>`).join('');
}
const EVIDENCE = ['세금계산서', '계산서', '신용카드', '현금영수증', '간이영수증', '없음'];
const opt = (list, sel) => list.map((v) => `<option ${v === sel ? 'selected' : ''}>${v}</option>`).join('');

// ---------------- 라우터 ----------------
const PAGES = {};
async function go(page, params = {}) {
  S.page = page; S.params = params;
  $$('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  main.scrollTop = 0; main.onkeydown = null;
  { const b = document.getElementById('chg-bar'); if (b) b.style.display = 'none'; }
  try { await PAGES[page](params); bindMoney(main); } catch (e) { main.innerHTML = `<div class="card neg">오류: ${esc(e.message)}</div>`; }
}
$$('#nav a').forEach((a) => a.addEventListener('click', () => go(a.dataset.page)));

// ---------------- 차트 ----------------
// 월별 수익/비용 묶음 막대 (2계열, 범례 + 호버 툴팁)
function monthlyChart(rows) {
  if (!rows.length) return '<div class="empty">데이터가 없습니다.</div>';
  const W = 760, H = 240, padL = 64, padB = 26, padT = 10;
  const max = Math.max(1, ...rows.map((r) => Math.max(r.revenue, r.expense)));
  const nice = niceMax(max);
  const plotW = W - padL - 10, plotH = H - padB - padT;
  const slot = plotW / rows.length, bw = Math.min(26, (slot - 10) / 2);
  const y = (v) => padT + plotH - (Math.max(0, v) / nice) * plotH;
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = (nice / 4) * i, yy = y(v);
    g += `<line x1="${padL}" x2="${W - 10}" y1="${yy}" y2="${yy}" stroke="#eceef2"/><text x="${padL - 6}" y="${yy + 4}" text-anchor="end">${short(v)}</text>`;
  }
  rows.forEach((r, i) => {
    const cx = padL + slot * i + slot / 2;
    const tipHtml = esc(`<b>${r.month}</b><br>수익 ${fmt(r.revenue)}원<br>비용 ${fmt(r.expense)}원<br>손익 ${fmt(r.revenue - r.expense)}원`);
    g += `<rect x="${cx - slot / 2}" y="${padT}" width="${slot}" height="${plotH}" fill="transparent" data-tip="${tipHtml}"/>`;
    g += bar(cx - bw - 1, y(r.revenue), bw, padT + plotH - y(r.revenue), 'var(--rev)', tipHtml);
    g += bar(cx + 1, y(r.expense), bw, padT + plotH - y(r.expense), 'var(--exp)', tipHtml);
    g += `<text x="${cx}" y="${H - 8}" text-anchor="middle">${r.month.slice(2).replace('-', '.')}</text>`;
  });
  g += `<line x1="${padL}" x2="${W - 10}" y1="${padT + plotH}" y2="${padT + plotH}" stroke="#c9ced6"/>`;
  return `<div class="chart"><div class="legend"><span><i style="background:var(--rev)"></i>수익</span><span><i style="background:var(--exp)"></i>비용</span></div>
    <svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="월별 수익과 비용">${g}</svg></div>`;
}
function bar(x, y, w, h, color, t) {
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `<path d="M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z" fill="${color}" data-tip="${t}"/>`;
}
function niceMax(v) { const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }
function short(v) { if (v >= 1e8) return +(v / 1e8).toFixed(1) + '억'; if (v >= 1e4) return +(v / 1e4).toFixed(0) + '만'; return fmt(v); }
function hbars(rows, color) {
  if (!rows.length) return '<div class="empty">데이터가 없습니다.</div>';
  const total = rows.reduce((s, r) => s + r.amount, 0);
  const max = Math.max(...rows.map((r) => r.amount));
  return rows.map((r) => `<div class="hbar" data-tip="${esc(`<b>${r.code} ${r.name}</b><br>${fmt(r.amount)}원 · ${r.cnt}건`)}">
    <div>${esc(r.name)}</div><div class="bar"><div style="width:${Math.max(0, (r.amount / max) * 100)}%;background:${color}"></div></div>
    <div class="v">${fmt(r.amount)}</div><div class="p">${total ? ((r.amount / total) * 100).toFixed(1) : 0}%</div></div>`).join('');
}

// ---------------- 엑셀 ----------------
const M = (header, key, width) => ({ header, key, width, type: 'money' });
const T = (header, key, width) => ({ header, key, width, type: 'text' });
async function exportXlsx(fileName, sheets) {
  const r = await window.api.exportExcel(fileName, sheets);
  if (r.error) toast(r.error, true); else if (r.ok) toast('엑셀 파일을 저장했습니다.');
}
function entryLineRows(entries) {
  const rows = [];
  for (const e of entries.slice().reverse()) {
    e.lines.forEach((l, i) => rows.push({
      date: i ? '' : e.date, no: i ? '' : e.id, kind: i ? '' : e.kind, desc: i ? '' : e.description,
      partner: i ? '' : e.partner_name || '', evidence: i ? '' : e.evidence,
      code: l.account_code, account: l.account_name, debit: l.debit || null, credit: l.credit || null, memo: l.memo,
    }));
  }
  return rows;
}
const ENTRY_COLS = [T('일자', 'date', 12), T('전표번호', 'no', 9), T('구분', 'kind', 9), T('적요', 'desc', 28), T('거래처', 'partner', 18), T('증빙', 'evidence', 11),
  T('계정코드', 'code', 9), T('계정과목', 'account', 18), M('차변', 'debit'), M('대변', 'credit'), T('메모', 'memo', 24)];

// ================= 대시보드 =================
PAGES.dashboard = async () => {
  const p = periodPresets();
  const [, mFrom, mTo] = p.thisMonth, [, qFrom, qTo] = p.thisQuarter;
  const fyStart = await db('fiscalYearStart', today());
  const fyEnd = (() => { const d = new Date(fyStart); d.setFullYear(d.getFullYear() + 1); d.setDate(d.getDate() - 1); return ymd(d); })();
  const [month, monthly, cash, vat, recent] = await Promise.all([
    db('incomeStatement', mFrom, mTo), db('monthlySummary', fyStart, fyEnd),
    db('accountBalance', ['101', '102', '103', '104', '105'], today()), db('vatReport', qFrom, qTo), db('listEntries', { limit: 10 }),
  ]);
  const rev = Object.values(month.groups).flat().filter((r) => r.type === 'revenue').reduce((s, r) => s + r.amount, 0);
  const exp = Object.values(month.groups).flat().filter((r) => r.type === 'expense').reduce((s, r) => s + r.amount, 0);
  main.innerHTML = `
    <h1>${esc(S.settings.company_name || '대시보드')}</h1>
    <p class="sub">${today()} 기준 · 회계연도 ${fyStart} ~ ${fyEnd}</p>
    ${!S.settings.company_name ? `<div class="info" style="margin-bottom:16px">처음 사용하시나요? <button class="link" id="go-settings">회사정보</button>를 먼저 입력하고, 자본금·통장 잔액 같은 기초 잔액은 <b>일반전표 입력</b>으로 등록하세요.</div>` : ''}
    <div class="grid g4">
      <div class="card kpi"><div class="label">이번 달 수익</div><div class="value">${fmt(rev)}</div><div class="hint">원</div></div>
      <div class="card kpi"><div class="label">이번 달 비용</div><div class="value">${fmt(exp)}</div><div class="hint">원</div></div>
      <div class="card kpi"><div class="label">이번 달 순이익</div><div class="value ${month.net < 0 ? 'neg' : ''}">${fmt(month.net)}</div><div class="hint">법인세 차감 후</div></div>
      <div class="card kpi"><div class="label">현금·예금 잔액</div><div class="value">${fmt(cash)}</div><div class="hint">현금 + 각종 예금</div></div>
    </div>
    <div class="grid" style="grid-template-columns:2fr 1fr">
      <div class="card"><h2>월별 수익·비용 (회계연도)</h2>${monthlyChart(monthly)}</div>
      <div class="card kpi"><h2>이번 분기 부가세 예상</h2>
        <table><tr><td>매출세액</td><td class="num">${fmt(vat.outputVat)}</td></tr>
        <tr><td>매입세액</td><td class="num">${fmt(vat.inputVat)}</td></tr>
        <tr class="total"><td>${vat.payable >= 0 ? '납부 예상' : '환급 예상'}</td><td class="num">${fmt(Math.abs(vat.payable))}</td></tr></table>
        <div class="hint" style="margin-top:10px">${qFrom} ~ ${qTo}</div>
        <button style="margin-top:12px" id="go-vat">부가세 상세 보기</button>
      </div>
    </div>
    <div class="card"><div class="toolbar"><h2 style="margin:0">최근 전표</h2><span class="spacer"></span><button class="primary" id="new-q">+ 수입·지출 입력</button></div>
      ${entriesTable(recent)}</div>`;
  $('#go-vat').onclick = () => go('vat');
  $('#new-q').onclick = () => go('quick');
  if ($('#go-settings')) $('#go-settings').onclick = () => go('settings');
  wireEntryRows();
};

function entriesTable(list) {
  if (!list.length) return '<div class="empty">전표가 없습니다.</div>';
  return `<table><thead><tr><th>일자</th><th>번호</th><th>구분</th><th>적요</th><th>거래처</th><th>차변</th><th>대변</th><th class="num">금액</th><th>증빙</th></tr></thead><tbody>
    ${list.map((e) => `<tr class="click" data-entry="${e.id}"><td>${e.date}</td><td class="muted">${e.id}</td><td><span class="tag ${esc(e.kind)}">${esc(e.kind)}</span></td>
      <td>${esc(e.description)}</td><td>${esc(e.partner_name || '')}</td>
      <td class="lines-mini">${e.lines.filter((l) => l.debit).map((l) => `${esc(l.account_name)} ${fmt(l.debit)}`).join('<br>')}</td>
      <td class="lines-mini">${e.lines.filter((l) => l.credit).map((l) => `${esc(l.account_name)} ${fmt(l.credit)}`).join('<br>')}</td>
      <td class="num">${fmt(e.total)}</td><td class="muted">${esc(e.evidence)}</td></tr>`).join('')}</tbody></table>`;
}
function wireEntryRows(root = main) {
  $$('[data-entry]', root).forEach((tr) => tr.addEventListener('click', () => editEntry(Number(tr.dataset.entry))));
}
async function editEntry(id) {
  const e = await db('getEntry', id);
  if (!e) return toast('전표를 찾을 수 없습니다.', true);
  if (e.vat_code) return go('sales', { entry: e });
  const q = quickFromEntry(e);
  if (q) go('quick', { edit: q, entry: e }); else go('journal', { entry: e });
}
// 간편입력으로 만든 전표를 간편입력 화면에서 수정할 수 있도록 복원
function quickFromEntry(e) {
  if (!['수입', '지출'].includes(e.kind)) return null;
  const L = e.lines;
  if (e.kind === '수입') {
    const d = L.filter((l) => l.debit), c = L.filter((l) => l.credit && l.account_code !== '255');
    if (d.length !== 1 || c.length !== 1 || L.length > 3) return null;
    return { id: e.id, date: e.date, direction: 'income', account_code: c[0].account_code, pay_account: d[0].account_code,
      supply: c[0].credit, vat: e.vat, vat_mode: '직접', vat_type: e.vat_type || '해당없음', evidence: e.evidence, partner_id: e.partner_id, description: e.description };
  }
  const c = L.filter((l) => l.credit), d = L.filter((l) => l.debit && l.account_code !== '135');
  if (d.length !== 1 || c.length !== 1 || L.length > 3) return null;
  const nonDed = e.vat_type === '불공제';
  return { id: e.id, date: e.date, direction: 'expense', account_code: d[0].account_code, pay_account: c[0].account_code,
    supply: nonDed ? e.supply : d[0].debit, vat: e.vat, vat_mode: '직접', vat_type: e.vat_type || '해당없음', evidence: e.evidence, partner_id: e.partner_id, description: e.description };
}

// ================= 수입·지출 간편 입력 =================
const PAY_ACCOUNTS = {
  income: [['103', '보통예금(계좌입금)'], ['101', '현금'], ['108', '외상(외상매출금)'], ['110', '받을어음'], ['120', '미수금'], ['259', '선수금 정리']],
  expense: [['103', '보통예금(계좌이체)'], ['101', '현금'], ['253', '법인카드(미지급금)'], ['251', '외상(외상매입금)'], ['252', '지급어음'], ['131', '선급금 정리']],
};
PAGES.quick = async (params) => {
  const q = params.edit || S.memo.quick || { date: today(), direction: 'expense', vat_mode: '포함', vat_type: '과세', evidence: '신용카드' };
  const dir = q.direction;
  const acctFilter = dir === 'income'
    ? (a) => a.type === 'revenue'
    : (a) => a.type === 'expense' || ['146', '150', '153', '206', '208', '212', '227', '133', '131', '232'].includes(a.code);
  main.innerHTML = `
    <h1>${q.id ? `전표 #${q.id} 수정` : '수입·지출 입력'}</h1>
    <p class="sub">거래 내용만 입력하면 차변·대변 분개와 부가세(부가세예수금·대급금)가 자동으로 만들어집니다.</p>
    <div class="card">
      <div class="toolbar"><div class="seg dir">
        <button data-v="income" class="${dir === 'income' ? 'on' : ''}">수입 (매출·수익)</button>
        <button data-v="expense" class="${dir === 'expense' ? 'on' : ''}">지출 (비용·매입)</button></div></div>
      <div class="form-grid">
        <label class="f">거래일자<input type="date" id="q-date" value="${q.date || today()}"></label>
        <label class="f span2">${dir === 'income' ? '수익 계정' : '비용·자산 계정'}<select id="q-acct">${acctOptions(q.account_code, acctFilter)}</select></label>
        <label class="f">${dir === 'income' ? '받은 방법' : '지급 방법'}<select id="q-pay">${PAY_ACCOUNTS[dir].map(([c, n]) => `<option value="${c}" ${c === q.pay_account ? 'selected' : ''}>${n}</option>`).join('')}
          ${q.pay_account && !PAY_ACCOUNTS[dir].some(([c]) => c === q.pay_account) ? `<option value="${q.pay_account}" selected>${esc(acctName(q.pay_account))}</option>` : ''}</select></label>
        <label class="f">과세 구분<select id="q-vtype">${opt(dir === 'income' ? ['과세', '영세', '면세', '해당없음'] : ['과세', '불공제', '면세', '영세', '해당없음'], q.vat_type)}</select></label>
        <label class="f">금액 입력 방식<select id="q-vmode">
          <option value="포함" ${q.vat_mode === '포함' ? 'selected' : ''}>합계금액 (부가세 포함)</option>
          <option value="별도" ${q.vat_mode === '별도' ? 'selected' : ''}>공급가액 (부가세 별도 10%)</option>
          <option value="직접" ${q.vat_mode === '직접' ? 'selected' : ''}>공급가액·세액 직접 입력</option></select></label>
        <label class="f" id="q-amt-wrap">금액<input class="money" id="q-amt" value="${q.amount ? fmt(q.amount) : ''}" placeholder="0"></label>
        <label class="f" id="q-sup-wrap">공급가액<input class="money" id="q-sup" value="${q.supply != null ? fmt(q.supply) : ''}" placeholder="0"></label>
        <label class="f" id="q-vat-wrap">세액<input class="money" id="q-vat" value="${q.vat != null ? fmt(q.vat) : ''}" placeholder="0"></label>
        <label class="f">증빙<select id="q-evi">${opt(EVIDENCE, q.evidence)}</select></label>
        <label class="f span2">거래처<div class="row"><select id="q-partner" style="flex:1">${partnerOptions(q.partner_id)}</select><button class="small" id="q-newp">+ 새 거래처</button></div></label>
        <label class="f span2">적요 (내용)<input id="q-desc" value="${esc(q.description || '')}" placeholder="예: 사무용품 구입"></label>
      </div>
      <h2 style="margin-top:20px">자동 분개 미리보기</h2>
      <div class="preview" id="q-preview"><span class="muted">금액과 계정을 입력하면 분개가 표시됩니다.</span></div>
      <div class="toolbar" style="margin-top:16px"><span class="spacer"></span>
        ${q.id ? '<button class="danger" id="q-del">삭제</button><button id="q-journal">일반전표로 편집</button><button id="q-cancel">취소</button>' : ''}
        <button class="primary" id="q-save">${q.id ? '수정 저장' : '저장 (Ctrl+Enter)'}</button></div>
    </div>
    ${q.id ? '' : `<div class="card"><h2>오늘 입력한 전표</h2><div id="q-recent"></div></div>`}`;

  const read = () => ({
    id: q.id, direction: dir, date: $('#q-date').value, account_code: $('#q-acct').value, pay_account: $('#q-pay').value,
    vat_type: $('#q-vtype').value, vat_mode: $('#q-vmode').value, amount: parseAmt($('#q-amt').value),
    supply: parseAmt($('#q-sup').value), vat: parseAmt($('#q-vat').value),
    evidence: $('#q-evi').value, partner_id: $('#q-partner').value ? Number($('#q-partner').value) : null, description: $('#q-desc').value.trim(),
  });
  const syncMode = () => {
    const direct = $('#q-vmode').value === '직접';
    $('#q-amt-wrap').style.display = direct ? 'none' : '';
    $('#q-sup-wrap').style.display = direct ? '' : 'none';
    $('#q-vat-wrap').style.display = direct ? '' : 'none';
    $('#q-amt-wrap').firstChild.textContent = $('#q-vmode').value === '포함' ? '합계금액' : '공급가액';
  };
  const preview = async () => {
    const r = read();
    if (!q.id) S.memo.quick = { ...r, id: undefined, amount: undefined, supply: undefined, vat: undefined, description: '' };
    try {
      if (!r.account_code || !(r.amount || r.supply)) throw new Error('');
      const e = await db('buildQuickEntry', r);
      $('#q-preview').innerHTML = `<table><thead><tr><th>계정</th><th class="num">차변</th><th class="num">대변</th></tr></thead><tbody>
        ${e.lines.map((l) => `<tr><td>${l.account_code} ${esc(acctName(l.account_code))}</td><td class="num">${fmt(l.debit || '')}</td><td class="num">${fmt(l.credit || '')}</td></tr>`).join('')}
        </tbody></table><div class="muted" style="margin-top:6px">공급가액 ${fmt(e.supply)}원 · 세액 ${fmt(e.vat)}원 · 합계 ${fmt(e.supply + e.vat)}원${e.vat_type === '불공제' ? ' · 매입세액 불공제(비용 처리)' : ''}</div>`;
    } catch (err) {
      $('#q-preview').innerHTML = `<span class="muted">${esc(err.message || '금액과 계정을 입력하면 분개가 표시됩니다.')}</span>`;
    }
  };
  $$('.seg.dir button').forEach((b) => b.onclick = () => {
    const cur = read(); S.memo.quick = { ...cur, id: undefined, direction: b.dataset.v, account_code: '', pay_account: '', vat_type: '과세', evidence: b.dataset.v === 'income' ? '세금계산서' : '신용카드' };
    go('quick', q.id ? { edit: { ...cur, direction: b.dataset.v, account_code: '', pay_account: '' } } : {});
  });
  $$('input, select', main).forEach((el) => el.addEventListener('input', preview));
  $('#q-vmode').addEventListener('change', () => { syncMode(); preview(); });
  $('#q-newp').onclick = () => partnerForm({}, async (id) => { await loadRefs(); $('#q-partner').innerHTML = partnerOptions(id); });
  const save = () => safe(async () => {
    const r = read();
    await db('saveQuickEntry', r);
    toast(q.id ? '수정했습니다.' : '저장했습니다.');
    if (q.id) return go('entries');
    $('#q-amt').value = ''; $('#q-sup').value = ''; $('#q-vat').value = ''; $('#q-desc').value = '';
    $('#q-amt').focus(); preview(); recent();
  });
  $('#q-save').onclick = save;
  main.onkeydown = (e) => { if (e.ctrlKey && e.key === 'Enter') save(); };
  if (q.id) {
    $('#q-cancel').onclick = () => history.length && go('entries');
    $('#q-del').onclick = () => deleteEntryConfirm(q.id);
    $('#q-journal').onclick = () => go('journal', { entry: params.entry });
  }
  const recent = async () => {
    if (!$('#q-recent')) return;
    const list = await db('listEntries', { from: today(), to: today() });
    $('#q-recent').innerHTML = entriesTable(list); wireEntryRows($('#q-recent'));
  };
  syncMode(); bindMoney(main); preview(); recent();
};
function deleteEntryConfirm(id, after) {
  openModal(`<h2>전표 #${id} 삭제</h2><p>이 전표를 삭제할까요? 삭제하면 되돌릴 수 없습니다.</p>
    <div class="toolbar"><span class="spacer"></span><button id="m-no">취소</button><button class="primary" style="background:var(--bad);border-color:var(--bad)" id="m-yes">삭제</button></div>`);
  $('#m-no').onclick = closeModal;
  $('#m-yes').onclick = () => safe(async () => { await db('deleteEntry', id); closeModal(); toast('삭제했습니다.'); if (after) after(); else go('entries'); });
}

// ================= 코드도움 (F2) =================
function codeHelp(kind, query = '') {
  return new Promise((resolve) => {
    const src = kind === 'account'
      ? S.accounts.filter((a) => a.active).map((a) => ({ code: a.code, name: a.name, sub: TYPE_LABEL[a.type] + ' · ' + a.grp }))
      : S.partners.map((p) => ({ code: p.code, name: p.name, sub: p.biz_no || '', id: p.id }));
    openModal(`<h2>${kind === 'account' ? '계정과목' : '거래처'} 코드도움</h2>
      <input id="h-q" placeholder="코드 또는 이름 일부" value="${esc(query)}" style="width:100%">
      <div class="help-list"><table><tbody id="h-list"></tbody></table></div>
      <div class="keys"><kbd>↑</kbd><kbd>↓</kbd> 이동 · <kbd>Enter</kbd> 선택 · <kbd>Esc</kbd> 닫기${kind === 'partner' ? ' · <button class="link" id="h-new">+ 새 거래처 등록</button>' : ''}</div>`);
    let list = [], idx = 0;
    const render = () => {
      const q = $('#h-q').value.trim();
      list = src.filter((r) => !q || r.code.startsWith(q) || r.name.includes(q)).slice(0, 300);
      idx = Math.min(idx, Math.max(0, list.length - 1));
      $('#h-list').innerHTML = list.map((r, i) => `<tr class="click ${i === idx ? 'on' : ''}" data-i="${i}"><td style="width:80px">${esc(r.code)}</td><td>${esc(r.name)}</td><td class="muted">${esc(r.sub)}</td></tr>`).join('') || '<tr><td class="empty">없음</td></tr>';
      $$('#h-list tr[data-i]').forEach((tr) => tr.onclick = () => done(list[Number(tr.dataset.i)]));
      const on = $('#h-list tr.on'); if (on) on.scrollIntoView({ block: 'nearest' });
    };
    const done = (r) => { closeModal(); document.removeEventListener('keydown', esc2, true); resolve(r || null); };
    const esc2 = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', esc2, true);
    $('#h-q').oninput = () => { idx = 0; render(); };
    $('#h-q').onkeydown = (e) => {
      if (e.key === 'ArrowDown') { idx = Math.min(list.length - 1, idx + 1); render(); e.preventDefault(); }
      if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); render(); e.preventDefault(); }
      if (e.key === 'Enter') { e.preventDefault(); if (list[idx]) done(list[idx]); }
    };
    if ($('#h-new')) $('#h-new').onclick = () => { document.removeEventListener('keydown', esc2, true); partnerForm({ name: $('#h-q').value.trim() }, (id) => { const p = S.partners.find((x) => x.id === id); resolve(p ? { code: p.code, name: p.name, id: p.id } : null); }); };
    render(); $('#h-q').focus();
  });
}
// 코드 입력칸: Enter 시 정확한 코드면 확정, 아니면 코드도움
async function resolveCode(kind, input, nameEl, allowBlank) {
  const v = input.value.trim();
  if (!v && allowBlank) { input.dataset.id = ''; nameEl.textContent = ''; return true; }
  let hit = kind === 'account' ? S.accounts.find((a) => a.code === v && a.active) : S.partners.find((p) => p.code === v || p.code === v.padStart(5, '0'));
  if (!hit) {
    const r = await codeHelp(kind, v);
    if (!r) { input.focus(); return false; }
    hit = kind === 'account' ? S.accounts.find((a) => a.code === r.code) : S.partners.find((p) => p.code === r.code);
  }
  input.value = hit.code;
  input.dataset.id = kind === 'account' ? hit.code : hit.id;
  nameEl.textContent = hit.name;
  return true;
}
function monthBar(id, y, m) {
  const ys = []; const cy = new Date().getFullYear();
  for (let i = cy + 1; i >= cy - 5; i--) ys.push(i);
  return `<div class="row" id="${id}"><select class="y">${ys.map((v) => `<option ${v === y ? 'selected' : ''}>${v}</option>`).join('')}</select>년
    <select class="m">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${pad(i + 1)}</option>`).join('')}</select>월
    <button class="small" data-mv="-1">◀</button><button class="small" data-mv="1">▶</button></div>`;
}
function wireMonth(id, cb) {
  const el = $('#' + id);
  const fire = () => cb(Number($('.y', el).value), Number($('.m', el).value));
  $('.y', el).onchange = fire; $('.m', el).onchange = fire;
  $$('[data-mv]', el).forEach((b) => b.onclick = () => {
    let y = Number($('.y', el).value), m = Number($('.m', el).value) + Number(b.dataset.mv);
    if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
    $('.y', el).value = y; $('.m', el).value = m; fire();
  });
}
// Enter로 다음 칸 이동
function enterChain(fields, onLast) {
  fields.forEach((f, i) => {
    f.el.addEventListener('keydown', async (e) => {
      if (e.key === 'F2' && f.help) { e.preventDefault(); await f.help(); return; }
      if (e.key !== 'Enter' || e.ctrlKey) return;
      e.preventDefault();
      if (f.check && !(await f.check())) return;
      let j = i + 1;
      while (j < fields.length && (fields[j].el.disabled || fields[j].skip?.())) j++;
      if (j >= fields.length) onLast(); else { fields[j].el.focus(); fields[j].el.select?.(); }
    });
  });
}

// ================= 일반전표입력 =================
const GUBUN = { 1: '출금', 2: '입금', 3: '차변', 4: '대변' };
function displayRows(e) {
  // 현금 한 줄 + 상대 한 줄이면 출금/입금 한 행으로 표시
  const L = e.lines;
  if (L.length === 2) {
    const cash = L.find((l) => l.account_code === '101'), other = L.find((l) => l !== cash);
    if (cash && other && other.account_code !== '101') {
      return [{ ...other, gubun: cash.credit ? 1 : 2 }];
    }
  }
  return L.map((l) => ({ ...l, gubun: l.debit ? 3 : 4 }));
}
function numberEntries(list) {
  const cnt = {};
  for (const e of list) { cnt[e.date] = (cnt[e.date] || 0) + 1; e.no = String(cnt[e.date]).padStart(5, '0'); }
}
PAGES.journal = async (params) => {
  const now = new Date();
  const st = S.memo.journal || { y: now.getFullYear(), m: now.getMonth() + 1 };
  if (params.entry) { const [y, m] = params.entry.date.split('-').map(Number); st.y = y; st.m = m; }
  S.memo.journal = st;
  let pending = { id: null, lines: [] };
  let list = [];
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">일반전표입력</h1><span class="spacer"></span>${monthBar('j-month', st.y, st.m)}</div>
    <div class="card" style="padding:12px">
      <div class="grid-wrap" id="j-grid"></div>
      <div class="sumbar" id="j-sum"></div>
      <div id="j-editbar"></div>
      <div class="inrow" style="grid-template-columns:52px 52px 130px 130px 1fr 130px 130px auto">
        <label>일<input id="i-day" maxlength="2"></label>
        <label>구분<input id="i-gb" maxlength="1" placeholder="1~4"></label>
        <label>계정과목 <span class="nm" id="i-acct-nm"></span><input id="i-acct" placeholder="코드 F2"></label>
        <label>거래처 <span class="nm" id="i-pt-nm"></span><input id="i-pt" placeholder="코드 F2"></label>
        <label>적요<input id="i-memo"></label>
        <label>차변<input class="money" id="i-d"></label>
        <label>대변<input class="money" id="i-c"></label>
        <label>&nbsp;<button class="primary" id="i-add">입력</button></label>
      </div>
      <div class="keys">구분 <b>1</b> 출금(대변 현금 자동) · <b>2</b> 입금(차변 현금 자동) · <b>3</b> 차변 · <b>4</b> 대변 &nbsp;|&nbsp;
        <kbd>Enter</kbd> 다음 칸 · <kbd>F2</kbd> 코드도움 · <kbd>F5</kbd> 선택 전표 삭제 · <kbd>Esc</kbd> 선택 취소 · 차변과 대변이 같아지면 자동 저장됩니다.</div>
    </div>`;
  const I = { day: $('#i-day'), gb: $('#i-gb'), acct: $('#i-acct'), pt: $('#i-pt'), memo: $('#i-memo'), d: $('#i-d'), c: $('#i-c') };
  const lastDay2 = () => lastDay(st.y, st.m);
  const sums = (lines) => lines.reduce((a, l) => ({ d: a.d + (l.debit || 0), c: a.c + (l.credit || 0) }), { d: 0, c: 0 });

  const render = () => {
    const rows = [];
    for (const e of list) {
      const sel = pending.id === e.id;
      const dr = sel ? pending.lines.map((l, idx) => ({ ...l, idx, gubun: l.debit ? 3 : 4 })) : displayRows(e);
      // 선택한 전표: 칸마다 바로 고칠 수 있게 입력칸으로 표시
      if (sel) {
        dr.forEach((l, i) => rows.push(`<tr class="sel" data-id="${e.id}" data-idx="${l.idx}">
          <td>${i ? '' : `<input class="je" data-f="day" value="${esc(pending.date.slice(8))}" maxlength="2" style="width:34px">`}</td><td class="muted">${i ? '' : e.no}</td>
          <td><span class="gubun g${l.gubun}" data-g="${l.idx}">${l.gubun} ${GUBUN[l.gubun]}</span></td>
          <td><input class="je" data-f="account_code" data-idx="${l.idx}" value="${esc(l.account_code)}" style="width:58px" title="F2 코드도움"></td><td data-an="${l.idx}">${esc(acctName(l.account_code))}</td>
          <td><input class="je" data-f="partner_code" data-idx="${l.idx}" value="${esc(l.partner_code || '')}" style="width:62px" title="F2 코드도움"></td><td data-pn="${l.idx}">${esc(l.partner_name || '')}</td>
          <td><input class="je" data-f="memo" data-idx="${l.idx}" value="${esc(l.memo || '')}" style="width:100%;min-width:120px"></td>
          <td><input class="je money" data-f="debit" data-idx="${l.idx}" value="${fmt(l.debit || '')}" style="width:110px"></td>
          <td><input class="je money" data-f="credit" data-idx="${l.idx}" value="${fmt(l.credit || '')}" style="width:110px"></td>
          <td><button class="small link" data-rm="${l.idx}" title="줄 삭제">✕</button></td></tr>`));
        continue;
      }
      dr.forEach((l, i) => rows.push(`<tr class="click" data-id="${e.id}">
        <td>${i ? '' : e.date.slice(8)}</td><td class="muted">${i ? '' : e.no}</td><td><span class="gubun g${l.gubun}">${l.gubun} ${GUBUN[l.gubun]}</span></td>
        <td>${l.account_code}</td><td>${esc(acctName(l.account_code))}</td><td class="muted">${esc(l.partner_code || '')}</td><td>${esc(l.partner_name || '')}</td>
        <td class="memo">${esc(l.memo || '')}</td><td class="num">${fmt(l.debit || '')}</td><td class="num">${fmt(l.credit || '')}</td>
        ${sel ? `<td><button class="small link" data-rm="${l.idx}" title="줄 삭제">✕</button></td>` : '<td></td>'}</tr>`));
    }
    if (!pending.id && pending.lines.length) {
      pending.lines.map((l, idx) => ({ ...l, idx, gubun: l.debit ? 3 : 4 })).forEach((l, i) => rows.push(`<tr class="pending"><td>${i ? '' : pad(I.day.value || '')}</td><td class="muted">${i ? '' : '입력중'}</td>
        <td><span class="gubun g${l.gubun}">${l.gubun} ${GUBUN[l.gubun]}</span></td><td>${l.account_code}</td><td>${esc(acctName(l.account_code))}</td>
        <td class="muted">${esc(l.partner_code || '')}</td><td>${esc(l.partner_name || '')}</td><td class="memo">${esc(l.memo || '')}</td>
        <td class="num">${fmt(l.debit || '')}</td><td class="num">${fmt(l.credit || '')}</td><td><button class="small link" data-rm="${l.idx}">✕</button></td></tr>`));
    }
    $('#j-grid').innerHTML = `<table class="vgrid"><thead><tr><th>일</th><th>번호</th><th>구분</th><th>코드</th><th>계정과목</th><th>코드</th><th>거래처</th><th>적요</th><th class="num">차변</th><th class="num">대변</th><th></th></tr></thead>
      <tbody>${rows.join('') || '<tr><td colspan="11" class="empty">이 달의 전표가 없습니다. 아래에서 입력하세요.</td></tr>'}</tbody></table>`;
    $$('#j-grid tr.click[data-id]').forEach((tr) => tr.addEventListener('click', (ev) => { if (!ev.target.closest('[data-rm]')) selectEntry(Number(tr.dataset.id)); }));
    wireCellEdit();
    $$('#j-grid [data-rm]').forEach((b) => b.onclick = (ev) => { ev.stopPropagation(); pending.lines.splice(Number(b.dataset.rm), 1); render(); I.gb.focus(); });
    renderSum();
    $('#j-editbar').innerHTML = pending.id ? `<div class="editbar">전표 ${pending.date} #${(list.find((e) => e.id === pending.id) || {}).no} 수정 중 · 칸을 눌러 일·계정·거래처·적요·금액을 바로 고치고 <b>저장</b>을 누르세요. 줄 추가는 아래 입력칸, 줄 삭제는 ✕.
      <span class="spacer" style="flex:1"></span><button class="small primary" id="e-save">저장</button><button class="small danger" id="e-del">전표 삭제 (F5)</button><button class="small" id="e-cancel">취소 (Esc)</button></div>` : '';
    if (pending.id) { $('#e-save').onclick = savePending; $('#e-del').onclick = delPending; $('#e-cancel').onclick = cancel; }
    const sel = $('#j-grid tr.sel, #j-grid tr.pending'); if (sel) sel.scrollIntoView({ block: 'nearest' });
  };
  const renderSum = () => {
    const t = list.reduce((a, e) => { const s2 = sums(e.lines); return { d: a.d + s2.d, c: a.c + s2.c }; }, { d: 0, c: 0 });
    const p = sums(pending.lines);
    $('#j-sum').innerHTML = `<span>월 합계 차변 <b>${fmt(t.d)}</b></span><span>대변 <b>${fmt(t.c)}</b></span>${pending.lines.length ? `<span class="${p.d === p.c ? 'diff-ok' : 'diff-bad'}">${pending.id ? '수정중' : '입력중'} 차변 ${fmt(p.d)} · 대변 ${fmt(p.c)} · 차액 ${fmt(Math.abs(p.d - p.c))}</span>` : ''}`;
  };
  // 선택한 전표의 칸별 수정
  const wireCellEdit = () => {
    const cells = $$('#j-grid input.je');
    bindMoney($('#j-grid'));
    const next = (el) => { const i = cells.indexOf(el); const n = cells[i + 1]; if (n) { n.focus(); n.select && n.select(); } else $('#e-save') && $('#e-save').focus(); };
    const setAcct = (el, code) => {
      const l = pending.lines[el.dataset.idx];
      const a = S.accounts.find((x) => x.code === code);
      if (!a) { el.value = l.account_code; return false; }
      l.account_code = a.code; el.value = a.code; $(`#j-grid [data-an="${el.dataset.idx}"]`).textContent = a.name; return true;
    };
    const setPartner = (el, p) => {
      const l = pending.lines[el.dataset.idx];
      l.partner_id = p ? p.id : null; l.partner_code = p ? p.code : ''; l.partner_name = p ? p.name : '';
      el.value = l.partner_code; $(`#j-grid [data-pn="${el.dataset.idx}"]`).textContent = l.partner_name;
    };
    for (const el of cells) {
      const f = el.dataset.f;
      el.addEventListener('keydown', async (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); el.dispatchEvent(new Event('change')); setTimeout(() => next(el), 0); }
        if (ev.key === 'F2' && (f === 'account_code' || f === 'partner_code')) {
          ev.preventDefault(); ev.stopPropagation();
          const r = await codeHelp(f === 'account_code' ? 'account' : 'partner', el.value);
          if (r) { if (f === 'account_code') setAcct(el, r.code); else setPartner(el, S.partners.find((x) => x.id === r.id)); }
          el.focus();
        }
      });
      el.addEventListener('change', () => safe(async () => {
        const v = el.value.trim();
        if (f === 'day') {
          const d = Number(v);
          if (!d || d < 1 || d > lastDay2()) { el.value = pending.date.slice(8); throw new Error(`일자는 1~${lastDay2()} 사이로 입력하세요.`); }
          pending.date = `${pending.date.slice(0, 8)}${pad(d)}`; el.value = pad(d); I.day.value = pad(d); return;
        }
        const l = pending.lines[el.dataset.idx];
        if (f === 'account_code') {
          if (!setAcct(el, v)) { const r = await codeHelp('account', v); if (r) setAcct(el, r.code); el.focus(); }
        } else if (f === 'partner_code') {
          if (!v) return setPartner(el, null);
          const p = S.partners.find((x) => x.code === v) || S.partners.find((x) => x.name === v);
          if (p) setPartner(el, p); else { const r = await codeHelp('partner', v); setPartner(el, r ? S.partners.find((x) => x.id === r.id) : S.partners.find((x) => x.id === l.partner_id)); el.focus(); }
        } else if (f === 'memo') l.memo = v;
        else if (f === 'debit' || f === 'credit') {
          const amt = parseAmt(v);
          l[f] = amt;
          // 한 줄은 차변 또는 대변 한쪽만
          if (amt) { const o = f === 'debit' ? 'credit' : 'debit'; l[o] = 0; const oe = $(`#j-grid input.je[data-f="${o}"][data-idx="${el.dataset.idx}"]`); if (oe) oe.value = ''; }
          const g = l.debit ? 3 : 4; const gs = $(`#j-grid [data-g="${el.dataset.idx}"]`); if (gs) { gs.className = `gubun g${g}`; gs.textContent = `${g} ${GUBUN[g]}`; }
          renderSum();
        }
      }));
    }
  };
  const load = async () => {
    const from = `${st.y}-${pad(st.m)}-01`, to = `${st.y}-${pad(st.m)}-${lastDay2()}`;
    list = await db('listEntries', { from, to, asc: true });
    numberEntries(list);
    render();
  };
  const selectEntry = async (id) => {
    const e = await db('getEntry', id);
    if (['매출', '매입'].includes(e.kind) && e.vat_code) return go('sales', { entry: e });
    pending = { id: e.id, date: e.date, kind: e.kind, evidence: e.evidence, lines: e.lines.map((l) => ({ account_code: l.account_code, debit: l.debit, credit: l.credit, memo: l.memo, partner_id: l.partner_id, partner_code: l.partner_code, partner_name: l.partner_name })) };
    I.day.value = e.date.slice(8);
    render(); I.gb.focus();
  };
  const cancel = () => { pending = { id: null, lines: [] }; clearInput(); render(); I.day.focus(); };
  const delPending = () => { if (pending.id) deleteEntryConfirm(pending.id, () => { pending = { id: null, lines: [] }; load(); }); };
  const savePending = () => safe(async () => {
    const s2 = sums(pending.lines);
    if (pending.lines.some((l) => !l.debit && !l.credit)) throw new Error('금액이 0인 줄이 있습니다. 금액을 넣거나 ✕로 지우세요.');
    if (s2.d !== s2.c) throw new Error(`차변(${fmt(s2.d)})과 대변(${fmt(s2.c)})이 일치하지 않습니다.`);
    const day = pad(Number((pending.id ? pending.date.slice(8) : I.day.value) || (pending.date || '').slice(8) || 1));
    const date = pending.id ? `${pending.date.slice(0, 8)}${day}` : `${st.y}-${pad(st.m)}-${day}`;
    const firstP = pending.lines.find((l) => l.partner_id);
    const kind = pending.kind && !['수입', '지출'].includes(pending.kind) ? pending.kind : '일반';
    await db('saveEntry', { id: pending.id || undefined, date, kind, evidence: pending.evidence || '없음', description: (pending.lines.find((l) => l.memo) || {}).memo || '',
      partner_id: firstP ? firstP.partner_id : null, recalc_vat: true, lines: pending.lines });
    toast(pending.id ? '수정했습니다.' : '저장했습니다.');
    pending = { id: null, lines: [] };
    await load(); clearInput(true);
  });
  const clearInput = (keepDay) => {
    if (!keepDay) I.day.value = '';
    for (const k of ['gb', 'acct', 'pt', 'memo', 'd', 'c']) { I[k].value = ''; I[k].dataset.id = ''; }
    $('#i-acct-nm').textContent = ''; $('#i-pt-nm').textContent = '';
    I.d.disabled = false; I.c.disabled = false;
    (keepDay ? I.gb : I.day).focus();
  };
  const commit = () => safe(async () => {
    const gb = Number(I.gb.value);
    if (!GUBUN[gb]) { I.gb.focus(); throw new Error('구분은 1~4 중에서 입력하세요.'); }
    const day = Number(I.day.value);
    if (!pending.id && (!day || day < 1 || day > lastDay2())) { I.day.focus(); throw new Error(`일자는 1~${lastDay2()} 사이로 입력하세요.`); }
    if (!(await resolveCode('account', I.acct, $('#i-acct-nm'), false))) return;
    if (!(await resolveCode('partner', I.pt, $('#i-pt-nm'), true))) return;
    if (I.acct.value === '101' && gb <= 2) throw new Error('출금·입금 전표에는 현금 이외의 계정을 입력하세요.');
    const amt = parseAmt(gb === 1 || gb === 3 ? I.d.value : I.c.value);
    if (!amt) { (gb === 1 || gb === 3 ? I.d : I.c).focus(); throw new Error('금액을 입력하세요.'); }
    const p = I.pt.dataset.id ? S.partners.find((x) => x.id === Number(I.pt.dataset.id)) : null;
    const base = { memo: I.memo.value.trim(), partner_id: p ? p.id : null, partner_code: p ? p.code : '', partner_name: p ? p.name : '' };
    const line = { ...base, account_code: I.acct.value, debit: gb === 1 || gb === 3 ? amt : 0, credit: gb === 2 || gb === 4 ? amt : 0 };
    pending.lines.push(line);
    if (gb === 1) pending.lines.push({ ...base, account_code: '101', debit: 0, credit: amt });
    if (gb === 2) pending.lines.push({ ...base, account_code: '101', debit: amt, credit: 0 });
    const s2 = sums(pending.lines);
    if (s2.d === s2.c && s2.d > 0) return savePending();
    render();
    // 다음 줄: 반대 구분, 차액 자동
    const diff = s2.d - s2.c;
    const keepMemo = I.memo.value;
    clearInput(true);
    I.memo.value = keepMemo;
    I.gb.value = diff > 0 ? '4' : '3';
    gbSync();
    (diff > 0 ? I.c : I.d).value = fmt(Math.abs(diff));
    I.gb.focus(); I.gb.select();
  });
  const gbSync = () => {
    const gb = Number(I.gb.value);
    I.d.disabled = gb === 2 || gb === 4; I.c.disabled = gb === 1 || gb === 3;
    if (I.d.disabled) I.d.value = ''; if (I.c.disabled) I.c.value = '';
  };
  I.gb.addEventListener('input', () => { I.gb.value = I.gb.value.replace(/[^1-4]/g, ''); gbSync(); });
  I.day.addEventListener('input', () => { I.day.value = I.day.value.replace(/\D/g, ''); });
  enterChain([
    { el: I.day, check: async () => { const d = Number(I.day.value); if (!d || d > lastDay2()) { toast(`일자는 1~${lastDay2()}`, true); return false; } return true; } },
    { el: I.gb, check: async () => !!GUBUN[I.gb.value] },
    { el: I.acct, check: () => resolveCode('account', I.acct, $('#i-acct-nm'), false), help: async () => { const r = await codeHelp('account', I.acct.value); if (r) { I.acct.value = r.code; $('#i-acct-nm').textContent = r.name; } I.acct.focus(); } },
    { el: I.pt, check: () => resolveCode('partner', I.pt, $('#i-pt-nm'), true), help: async () => { const r = await codeHelp('partner', I.pt.value); if (r) { I.pt.value = r.code; I.pt.dataset.id = r.id; $('#i-pt-nm').textContent = r.name; } I.pt.focus(); } },
    { el: I.memo },
    { el: I.d },
    { el: I.c },
  ], commit);
  $('#i-add').onclick = commit;
  main.onkeydown = (e) => {
    if (e.key === 'F5') { e.preventDefault(); delPending(); }
    if (e.key === 'Escape' && $('#modal').classList.contains('hidden')) cancel();
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && pending.id) { e.preventDefault(); const a = document.activeElement; if (a && a.classList.contains('je')) a.dispatchEvent(new Event('change')); setTimeout(savePending, 0); }
  };
  wireMonth('j-month', (y, m) => { st.y = y; st.m = m; pending = { id: null, lines: [] }; load(); });
  await load();
  if (params.entry) await selectEntry(params.entry.id);
  else if (params.prefill) {
    // 세금계산서 대조에서 '장부에 입력'으로 넘어온 값 채우기
    const f = params.prefill;
    I.day.value = f.date.slice(8); I.code.value = f.vat_code; I.item.value = f.item || ''; I.sup.value = fmt(f.supply); I.vat.value = fmt(f.vat); I.elec.value = '1'; I.settle.value = '2';
    const p = S.partners.find((x) => x.id === f.partner_id); I.pt.value = p ? p.code : ''; I.pt.dataset.id = p ? p.id : ''; $('#v-pt-nm').textContent = p ? p.name : '';
    I.acct.value = ''; await preview(); I.acct.focus(); I.acct.select();
    toast('홈택스 내용을 채웠습니다. 계정·분개를 확인하고 저장하세요.');
  }
  else { I.day.value = st.y === now.getFullYear() && st.m === now.getMonth() + 1 ? pad(now.getDate()) : ''; I.day.focus(); I.day.select(); }
};

// ================= 매입매출전표입력 =================
PAGES.sales = async (params) => {
  const now = new Date();
  const VC = S.meta.vatCodes;
  const st = S.memo.sales || { y: now.getFullYear(), m: now.getMonth() + 1, acctSale: '401', acctPur: '146' };
  if (params.entry) { const [y, m] = params.entry.date.split('-').map(Number); st.y = y; st.m = m; }
  if (params.prefill) { const [y, m] = params.prefill.date.split('-').map(Number); st.y = y; st.m = m; }
  S.memo.sales = st;
  let list = [], editId = null, mixLines = null;
  main.innerHTML = `
    <div class="toolbar"><h1 style="margin:0">매입매출전표입력</h1><span class="spacer"></span>${monthBar('s-month', st.y, st.m)}</div>
    <div class="card" style="padding:12px">
      <div class="grid-wrap" id="s-grid" style="max-height:calc(100vh - 520px)"></div>
      <div class="sumbar" id="s-sum"></div>
      <div id="s-editbar"></div>
      <div class="inrow" style="grid-template-columns:48px 62px 1.3fr 1fr 70px 100px 120px 110px 46px 50px">
        <label>일<input id="v-day" maxlength="2"></label>
        <label>유형 <span class="nm" id="v-code-nm"></span><input id="v-code" maxlength="2" placeholder="11"></label>
        <label>거래처 <span class="nm" id="v-pt-nm"></span><input id="v-pt" placeholder="코드 F2"></label>
        <label>품목<input id="v-item"></label>
        <label>수량<input class="money" id="v-qty"></label>
        <label>단가<input class="money" id="v-price"></label>
        <label>공급가액<input class="money" id="v-sup"></label>
        <label>부가세<input class="money" id="v-vat"></label>
        <label>전자<input id="v-elec" maxlength="1" placeholder="0/1"></label>
        <label>분개<input id="v-settle" maxlength="1" placeholder="1~4"></label>
      </div>
      <div class="inrow" style="grid-template-columns:150px 1fr auto;background:#fff">
        <label>매출·매입 계정 <span class="nm" id="v-acct-nm"></span><input id="v-acct" placeholder="코드 F2"></label>
        <div id="v-preview" class="lines-mini"></div>
        <label>&nbsp;<button class="primary" id="v-save">저장 (Ctrl+Enter)</button></label>
      </div>
      <div class="keys">유형 매출 <b>11</b>과세 <b>12</b>영세 <b>13</b>면세 <b>14</b>건별 <b>16</b>수출 <b>17</b>카과 <b>22</b>현과 · 매입 <b>51</b>과세 <b>52</b>영세 <b>53</b>면세 <b>54</b>불공 <b>57</b>카과 <b>61</b>현과 &nbsp;|&nbsp;
        분개 <b>1</b>현금 <b>2</b>외상 <b>3</b>혼합 <b>4</b>카드 &nbsp;|&nbsp; <kbd>F2</kbd> 코드도움 · <kbd>F5</kbd> 삭제 · <kbd>Esc</kbd> 취소</div>
    </div>`;
  const I = { day: $('#v-day'), code: $('#v-code'), item: $('#v-item'), qty: $('#v-qty'), price: $('#v-price'), sup: $('#v-sup'), vat: $('#v-vat'), pt: $('#v-pt'), elec: $('#v-elec'), settle: $('#v-settle'), acct: $('#v-acct') };
  const vc = () => VC[I.code.value];
  const read = () => ({
    id: editId || undefined, date: `${st.y}-${pad(st.m)}-${pad(Number(I.day.value) || 1)}`, vat_code: I.code.value, item: I.item.value.trim(),
    qty: parseAmt(I.qty.value) || null, price: parseAmt(I.price.value) || null, supply: parseAmt(I.sup.value), vat: parseAmt(I.vat.value),
    partner_id: I.pt.dataset.id ? Number(I.pt.dataset.id) : null, e_invoice: I.elec.value === '1', settle: I.settle.value, account_code: I.acct.value, lines: mixLines || undefined,
  });
  const render = () => {
    $('#s-grid').innerHTML = `<table class="vgrid"><thead><tr><th style="width:40px">일</th><th style="width:56px">구분</th><th style="width:80px">유형</th><th style="width:64px">코드</th><th>거래처</th><th style="width:22%">품목</th><th class="num">수량</th><th class="num">단가</th><th class="num">공급가액</th><th class="num">부가세</th><th class="num">합계</th><th>전자</th><th>분개</th></tr></thead><tbody>
      ${list.map((e) => `<tr class="click ${e.id === editId ? 'sel' : ''}" data-id="${e.id}"><td>${e.date.slice(8)}</td>
        <td><span class="gubun ${e.vat_side === 'sale' ? 'g2' : 'g1'}">${e.vat_side === 'sale' ? '매출' : '매입'}</span></td>
        <td>${e.vat_code ? `${e.vat_code} ${esc(VC[e.vat_code]?.name || '')}` : `<span class="muted">${esc(e.vat_type || '')}</span>`}</td>
        <td class="muted">${esc(e.partner_code || '')}</td><td>${esc(e.partner_name || '')}</td>
        <td class="memo" style="max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(e.item || e.description)}">${esc(e.item || e.description)}</td><td class="num">${e.qty ? fmt(e.qty) : ''}</td><td class="num">${e.price ? fmt(e.price) : ''}</td>
        <td class="num">${fmt(e.supply)}</td><td class="num">${fmt(e.vat)}</td><td class="num">${fmt(e.supply + e.vat)}</td>
        <td>${e.e_invoice ? '전자' : ''}</td><td>${e.settle ? { 1: '현금', 2: '외상', 3: '혼합', 4: '카드' }[e.settle] : ''}</td></tr>`).join('') || '<tr><td colspan="13" class="empty">이 달의 매입매출 전표가 없습니다.</td></tr>'}</tbody></table>`;
    $$('#s-grid tr[data-id]').forEach((tr) => tr.onclick = () => selectEntry(Number(tr.dataset.id)));
    const t = (side) => list.filter((e) => e.vat_side === side).reduce((a, e) => ({ s: a.s + e.supply, v: a.v + e.vat }), { s: 0, v: 0 });
    const ts = t('sale'), tp = t('purchase');
    $('#s-sum').innerHTML = `<span>매출 공급가 <b>${fmt(ts.s)}</b> 세액 <b>${fmt(ts.v)}</b></span><span>매입 공급가 <b>${fmt(tp.s)}</b> 세액 <b>${fmt(tp.v)}</b></span>`;
    $('#s-editbar').innerHTML = editId ? `<div class="editbar">선택한 전표를 수정하고 있습니다.<span style="flex:1"></span><button class="small danger" id="s-del">삭제 (F5)</button><button class="small" id="s-cancel">취소 (Esc)</button></div>` : '';
    if (editId) { $('#s-del').onclick = del; $('#s-cancel').onclick = cancel; }
    const sel = $('#s-grid tr.sel'); if (sel) sel.scrollIntoView({ block: 'nearest' });
  };
  const load = async () => {
    list = await db('salesBook', `${st.y}-${pad(st.m)}-01`, `${st.y}-${pad(st.m)}-${lastDay(st.y, st.m)}`);
    numberEntries(list); render();
  };
  const preview = async () => {
    const t = vc();
    $('#v-code-nm').textContent = t ? `${t.side === 'sale' ? '매출' : '매입'} ${t.name}` : '';
    if (!I.acct.value && t) { I.acct.value = t.side === 'sale' ? st.acctSale : st.acctPur; }
    $('#v-acct-nm').textContent = acctName(I.acct.value) !== I.acct.value ? acctName(I.acct.value) : '';
    if (I.settle.value === '3') return renderMix();
    try {
      const e = await db('buildSalesEntry', read());
      $('#v-preview').innerHTML = `<table class="vgrid"><thead><tr><th>구분</th><th>계정과목</th><th class="num">차변</th><th class="num">대변</th></tr></thead><tbody>${e.lines.map((l) => `<tr><td>${l.debit ? '차변' : '대변'}</td><td>${l.account_code} ${esc(acctName(l.account_code))}</td><td class="num">${fmt(l.debit || '')}</td><td class="num">${fmt(l.credit || '')}</td></tr>`).join('')}</tbody></table>`;
    } catch (err) { $('#v-preview').innerHTML = `<span class="muted">${esc(err.message)}</span>`; }
  };
  // 혼합: 분개 줄 직접 편집
  const renderMix = async () => {
    if (!mixLines) {
      try { const r = read(); r.settle = '2'; mixLines = (await db('buildSalesEntry', r)).lines.map((l) => ({ account_code: l.account_code, debit: l.debit, credit: l.credit })); } catch { mixLines = [{}, {}]; }
    }
    const s2 = mixLines.reduce((a, l) => ({ d: a.d + parseAmt(l.debit), c: a.c + parseAmt(l.credit) }), { d: 0, c: 0 });
    $('#v-preview').innerHTML = `<table class="vgrid"><thead><tr><th>계정코드</th><th>계정과목</th><th class="num">차변</th><th class="num">대변</th><th></th></tr></thead><tbody>
      ${mixLines.map((l, i) => `<tr><td><input class="mx-a" data-i="${i}" value="${esc(l.account_code || '')}" style="width:80px"></td><td>${esc(l.account_code ? acctName(l.account_code) : '')}</td>
        <td><input class="money mx-d" data-i="${i}" value="${l.debit ? fmt(l.debit) : ''}" style="width:120px"></td><td><input class="money mx-c" data-i="${i}" value="${l.credit ? fmt(l.credit) : ''}" style="width:120px"></td>
        <td><button class="small link mx-rm" data-i="${i}">✕</button></td></tr>`).join('')}
      <tr><td colspan="2"><button class="small" id="mx-add">+ 줄 추가</button></td><td class="num">${fmt(s2.d)}</td><td class="num">${fmt(s2.c)}</td><td class="${s2.d === s2.c ? 'diff-ok' : 'diff-bad'}">${s2.d === s2.c ? '일치' : '차액 ' + fmt(Math.abs(s2.d - s2.c))}</td></tr></tbody></table>`;
    bindMoney($('#v-preview'));
    $$('.mx-a').forEach((inp) => inp.addEventListener('keydown', async (e) => {
      if (e.key === 'F2' || (e.key === 'Enter' && !S.accounts.find((a) => a.code === inp.value.trim()))) {
        e.preventDefault(); const r = await codeHelp('account', inp.value); if (r) { mixLines[inp.dataset.i].account_code = r.code; renderMix(); }
      }
    }));
    $$('.mx-a').forEach((inp) => inp.onchange = () => { mixLines[inp.dataset.i].account_code = inp.value.trim(); renderMix(); });
    $$('.mx-d').forEach((inp) => inp.onchange = () => { mixLines[inp.dataset.i].debit = parseAmt(inp.value); renderMix(); });
    $$('.mx-c').forEach((inp) => inp.onchange = () => { mixLines[inp.dataset.i].credit = parseAmt(inp.value); renderMix(); });
    $$('.mx-rm').forEach((b) => b.onclick = () => { mixLines.splice(Number(b.dataset.i), 1); renderMix(); });
    $('#mx-add').onclick = () => { mixLines.push({}); renderMix(); };
  };
  const autoCalc = (src) => {
    const t = vc();
    if (src !== 'sup' && I.qty.value && I.price.value) I.sup.value = fmt(parseAmt(I.qty.value) * parseAmt(I.price.value));
    if (src !== 'vat') I.vat.value = t && t.taxable && I.sup.value ? fmt(Math.floor(parseAmt(I.sup.value) * 0.1)) : (t && !t.taxable ? '0' : I.vat.value);
    if (!mixLines || src === 'vat' || src === 'sup') mixLines = null;
    preview();
  };
  I.qty.addEventListener('change', () => autoCalc('qty')); I.price.addEventListener('change', () => autoCalc('price'));
  I.sup.addEventListener('change', () => autoCalc('sup')); I.vat.addEventListener('change', () => { mixLines = null; preview(); });
  I.code.addEventListener('input', () => { I.code.value = I.code.value.replace(/\D/g, ''); if (I.code.value.length === 2) { I.acct.value = ''; autoCalc('code'); } });
  I.settle.addEventListener('input', () => { I.settle.value = I.settle.value.replace(/[^1-4]/g, ''); mixLines = null; preview(); });
  I.acct.addEventListener('change', () => { mixLines = null; preview(); });
  const clear = () => {
    editId = null; mixLines = null;
    for (const k of ['code', 'item', 'qty', 'price', 'sup', 'vat', 'pt', 'elec', 'settle', 'acct']) { I[k].value = ''; I[k].dataset.id = ''; }
    $('#v-pt-nm').textContent = ''; $('#v-code-nm').textContent = ''; $('#v-acct-nm').textContent = ''; $('#v-preview').innerHTML = '';
    render(); I.day.focus(); I.day.select();
  };
  const cancel = () => clear();
  const del = () => { if (editId) deleteEntryConfirm(editId, async () => { await load(); clear(); }); };
  const save = () => safe(async () => {
    const d = Number(I.day.value);
    if (!d || d > lastDay(st.y, st.m)) { I.day.focus(); throw new Error('일자를 입력하세요.'); }
    if (!vc()) { I.code.focus(); throw new Error('유형 코드를 입력하세요.'); }
    if (!(await resolveCode('account', I.acct, $('#v-acct-nm'), false))) return;
    const r = read();
    if (r.settle === '3') r.lines = mixLines;
    await db('saveSalesEntry', r);
    if (vc().side === 'sale') st.acctSale = I.acct.value; else st.acctPur = I.acct.value;
    toast(editId ? '수정했습니다.' : '저장했습니다.');
    await load();
    const keepDay = I.day.value; clear(); I.day.value = keepDay; I.code.focus();
  });
  const selectEntry = async (id) => {
    const e = await db('getEntry', id);
    if (!e.vat_code) return go(['수입', '지출'].includes(e.kind) ? 'quick' : 'journal', ['수입', '지출'].includes(e.kind) ? { edit: quickFromEntry(e), entry: e } : { entry: e });
    editId = e.id; mixLines = e.settle === '3' ? e.lines.map((l) => ({ account_code: l.account_code, debit: l.debit, credit: l.credit })) : null;
    I.day.value = e.date.slice(8); I.code.value = e.vat_code; I.item.value = e.item || ''; I.qty.value = e.qty ? fmt(e.qty) : ''; I.price.value = e.price ? fmt(e.price) : '';
    I.sup.value = fmt(e.supply); I.vat.value = fmt(e.vat); I.elec.value = e.e_invoice ? '1' : '0'; I.settle.value = e.settle || '3';
    const p = S.partners.find((x) => x.id === e.partner_id); I.pt.value = p ? p.code : ''; I.pt.dataset.id = p ? p.id : ''; $('#v-pt-nm').textContent = p ? p.name : '';
    const side = VC[e.vat_code].side;
    const al = e.lines.find((l) => !['101', '108', '251', '253', '255', '135'].includes(l.account_code) && (side === 'sale' ? l.credit : l.debit));
    I.acct.value = al ? al.account_code : '';
    render(); preview(); I.code.focus();
  };
  enterChain([
    { el: I.day, check: async () => { const d = Number(I.day.value); return d >= 1 && d <= lastDay(st.y, st.m); } },
    { el: I.code, check: async () => { if (!vc()) { toast('유형 코드를 확인하세요. (11~22, 51~62)', true); return false; } return true; } },
    { el: I.pt, check: () => resolveCode('partner', I.pt, $('#v-pt-nm'), true), help: async () => { const r = await codeHelp('partner', I.pt.value); if (r) { I.pt.value = r.code; I.pt.dataset.id = r.id; $('#v-pt-nm').textContent = r.name; } I.pt.focus(); } },
    { el: I.item }, { el: I.qty }, { el: I.price }, { el: I.sup }, { el: I.vat },
    { el: I.elec },
    { el: I.settle, check: async () => !!I.settle.value },
    { el: I.acct, check: () => resolveCode('account', I.acct, $('#v-acct-nm'), false), help: async () => { const r = await codeHelp('account', I.acct.value); if (r) { I.acct.value = r.code; mixLines = null; preview(); } I.acct.focus(); } },
  ], () => { if (I.settle.value === '3') { const f = $('.mx-a'); if (f) f.focus(); } else save(); });
  $('#v-save').onclick = save;
  main.onkeydown = (e) => {
    if (e.ctrlKey && e.key === 'Enter') save();
    if (e.key === 'F5') { e.preventDefault(); del(); }
    if (e.key === 'Escape' && $('#modal').classList.contains('hidden')) cancel();
  };
  wireMonth('s-month', (y, m) => { st.y = y; st.m = m; load(); clear(); });
  bindMoney(main);
  await load();
  if (params.entry) await selectEntry(params.entry.id);
  else if (params.prefill) {
    // 세금계산서 대조에서 '장부에 입력'으로 넘어온 값 채우기
    const f = params.prefill;
    I.day.value = f.date.slice(8); I.code.value = f.vat_code; I.item.value = f.item || ''; I.sup.value = fmt(f.supply); I.vat.value = fmt(f.vat); I.elec.value = '1'; I.settle.value = '2';
    const p = S.partners.find((x) => x.id === f.partner_id); I.pt.value = p ? p.code : ''; I.pt.dataset.id = p ? p.id : ''; $('#v-pt-nm').textContent = p ? p.name : '';
    I.acct.value = ''; await preview(); I.acct.focus(); I.acct.select();
    toast('홈택스 내용을 채웠습니다. 계정·분개를 확인하고 저장하세요.');
  }
  else { I.day.value = st.y === now.getFullYear() && st.m === now.getMonth() + 1 ? pad(now.getDate()) : ''; I.day.focus(); I.day.select(); }
};

// ================= 엑셀 불러오기 =================
PAGES.import = async () => {
  const IL = window.ImportLogic;
  const st = S.memo.import || (S.memo.import = { bankAcct: '103', vatMode: '', settle: '2', createPartners: true, year: new Date().getFullYear() });
  main.innerHTML = `<h1>엑셀 불러오기</h1>
    <p class="sub">통장 거래내역, 카드 사용내역, 홈택스 세금계산서·계산서 목록 엑셀을 넣으면 전표로 바꿔 줍니다. 저장하기 전에 미리보기에서 계정을 확인하고 고칠 수 있습니다.</p>
    <div class="card"><div class="toolbar"><button class="primary" id="im-open">엑셀 파일 선택</button><span id="im-file" class="muted">.xlsx · .xls · .csv 파일</span></div>
      <div id="im-setup"></div></div>
    <div id="im-preview"></div>`;
  $('#im-open').onclick = () => safe(async () => {
    const r = await window.api.openTable();
    if (r.canceled) return;
    if (r.error) throw new Error(r.error);
    st.file = r.ok.file; st.sheets = r.ok.sheets; st.sheet = Math.max(0, st.sheets.findIndex((s) => s.rows.length > 1));
    autoDetect(); renderSetup(); await refresh();
  });
  const sheet = () => st.sheets[st.sheet];
  const headers = () => (sheet().rows[st.header] || []).map((h) => String(h ?? '').trim());
  const autoDetect = () => {
    const rows = sheet().rows;
    st.header = IL.detectHeader(rows);
    st.type = IL.guessType(headers(), rows[st.header + 1], S.settings.biz_no);
    st.map = IL.autoMap(headers(), st.type);
    st.vatMode = st.map.vat !== undefined ? 'col' : 'none';
  };
  const colName = (i) => { let s = ''; i++; while (i) { s = String.fromCharCode(65 + ((i - 1) % 26)) + s; i = Math.floor((i - 1) / 26); } return s; };
  const renderSetup = () => {
    const hs = headers();
    const fields = IL.TYPE_FIELDS[st.type];
    const opts = (f) => `<option value="">(없음)</option>` + hs.map((h, i) => `<option value="${i}" ${st.map[f] === i ? 'selected' : ''}>${colName(i)} ${esc(h || '')}</option>`).join('');
    $('#im-file').textContent = st.file;
    $('#im-setup').innerHTML = `
      <div class="form-grid" style="margin-top:6px">
        <label class="f">시트<select id="im-sheet">${st.sheets.map((s, i) => `<option value="${i}" ${i === st.sheet ? 'selected' : ''}>${esc(s.name)} (${s.rows.length}행)</option>`).join('')}</select></label>
        <label class="f">머리글 행<input type="number" id="im-header" min="1" value="${st.header + 1}"></label>
        <label class="f span2">자료 종류<select id="im-type">${Object.entries(IL.TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${k === st.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        ${st.type === 'bank' ? `<label class="f">통장(현금) 계정<select id="im-bank">${acctOptions(st.bankAcct, (a) => ['asset', 'liability'].includes(a.type) && Number(a.code) < 300, false)}</select></label>` : ''}
        ${st.type === 'card' ? `<label class="f span2">부가세 처리<select id="im-vat">
            <option value="col" ${st.vatMode === 'col' ? 'selected' : ''}>엑셀의 부가세 열 사용 (있으면 카드과세 57)</option>
            <option value="split" ${st.vatMode === 'split' ? 'selected' : ''}>모두 과세: 금액에서 10% 부가세 분리</option>
            <option value="none" ${st.vatMode === 'none' ? 'selected' : ''}>부가세 없음 (전액 비용, 카드대금은 미지급금)</option></select></label>` : ''}
        ${st.type.startsWith('invoice') ? `<label class="f">결제(분개)<select id="im-settle"><option value="2" ${st.settle === '2' ? 'selected' : ''}>2 외상</option><option value="1" ${st.settle === '1' ? 'selected' : ''}>1 현금</option><option value="4" ${st.settle === '4' ? 'selected' : ''}>4 카드</option></select></label>` : ''}
        ${st.type !== 'card' ? `<label class="f">&nbsp;<span><input type="checkbox" id="im-newp" ${st.createPartners ? 'checked' : ''}> 없는 거래처 자동 등록</span></label>` : ''}
        <label class="f">연도 없는 날짜의 연도<input type="number" id="im-year" value="${st.year}"></label>
      </div>
      <h2 style="margin-top:18px">열 지정 <span class="muted" style="font-size:12px;font-weight:normal">자동으로 찾았어요. 틀린 칸만 바꾸세요.</span></h2>
      <div class="form-grid">${fields.map((f) => `<label class="f">${IL.FIELD_LABEL[f]}<select data-map="${f}">${opts(f)}</select></label>`).join('')}</div>`;
    $('#im-sheet').onchange = () => { st.sheet = Number($('#im-sheet').value); autoDetect(); renderSetup(); refresh(); };
    $('#im-header').onchange = () => { st.header = Math.max(0, Number($('#im-header').value) - 1); st.map = IL.autoMap(headers(), st.type); renderSetup(); refresh(); };
    $('#im-type').onchange = () => { st.type = $('#im-type').value; st.map = IL.autoMap(headers(), st.type); renderSetup(); refresh(); };
    $('#im-year').onchange = () => { st.year = Number($('#im-year').value); refresh(); };
    if ($('#im-bank')) $('#im-bank').onchange = () => { st.bankAcct = $('#im-bank').value; refresh(); };
    if ($('#im-vat')) $('#im-vat').onchange = () => { st.vatMode = $('#im-vat').value; refresh(); };
    if ($('#im-settle')) $('#im-settle').onchange = () => { st.settle = $('#im-settle').value; };
    if ($('#im-newp')) $('#im-newp').onchange = () => { st.createPartners = $('#im-newp').checked; refresh(); };
    $$('[data-map]').forEach((sel) => sel.onchange = () => { const v = sel.value; if (v === '') delete st.map[sel.dataset.map]; else st.map[sel.dataset.map] = Number(v); refresh(); });
  };

  let drafts = [];
  const findPartner = (x) => {
    if (x.bizNo) { const p = S.partners.find((p) => IL.bizDigits(p.biz_no) === x.bizNo); if (p) return p; }
    if (x.partnerName) { const p = S.partners.find((p) => p.name === x.partnerName) || S.partners.find((p) => IL.coreName(p.name) === IL.coreName(x.partnerName)); if (p) return p; }
    if (st.type === 'bank') return IL.matchPartner(x.bankPartner || x.memo, S.partners);
    return null;
  };
  // 없는 거래처: 통장은 상대방 표시에서 이름을 뽑고, 세금계산서는 상호·사업자번호
  const newPartnerOf = (x) => {
    if (!st.createPartners) return null;
    if (st.type.startsWith('invoice')) return x.partnerName || x.bizNo ? { name: x.partnerName, biz_no: x.bizNo } : null;
    if (st.type === 'bank' && x.bankPartner) { const sp = IL.splitBankText(x.bankPartner); return sp.name && !sp.payroll ? { name: sp.name } : null; }
    return null;
  };
  const refresh = async () => {
    if (!st.sheets) return;
    await loadRefs();
    const hints = await db('importHints');
    S.importHints = hints;
    const xs = IL.buildRows(sheet().rows, st.header, st.type, st.map, { year: st.year });
    drafts = xs.map((x) => {
      if (st.type === 'card') {
        if (st.vatMode === 'split') { x.vat = x.amount - Math.round(x.amount / 1.1); x.supply = x.amount - x.vat; }
        if (st.vatMode === 'none') { x.vat = 0; x.supply = x.amount; }
      }
      const partner = findPartner(x);
      const sug = IL.suggestAccount(x, st.type, hints, partner);
      const d = { x, partner, newPartner: partner ? null : newPartnerOf(x), account: sug.code, why: sug.why, checked: true, tags: [] };
      if ((x.amount ?? 0) < 0 || (x.supply ?? 0) < 0) { d.checked = false; d.blocked = true; d.tags.push('취소·마이너스 건 (직접 입력)'); }
      return d;
    });
    const similar = drafts.map((d, i) => {
      const x = d.x;
      if (st.type === 'bank') return { i, date: x.date, account_code: st.bankAcct, debit: x.inAmt, credit: x.outAmt };
      if (st.type === 'card') return { i, date: x.date, account_code: '253', debit: 0, credit: x.amount };
      if (x.vat) return { i, date: x.date, account_code: st.type === 'invoice_sale' ? '255' : '135', debit: st.type === 'invoice_sale' ? 0 : x.vat, credit: st.type === 'invoice_sale' ? x.vat : 0 };
      return null;
    }).filter(Boolean);
    const chk = await db('importCheck', drafts.map((d) => d.x.key), similar);
    const dup = new Set(chk.dup), sim = new Set(chk.sim);
    drafts.forEach((d, i) => {
      if (dup.has(d.x.key)) { d.checked = false; d.tags.push('이미 불러옴'); }
      else if (sim.has(i)) { d.checked = false; d.tags.push('비슷한 전표 있음'); }
    });
    renderPreview();
  };
  const vatCodeOf = (d) => {
    const x = d.x;
    if (st.type === 'card') return x.vat > 0 ? '57' : '';
    if (st.type === 'invoice_sale') return x.vat ? '11' : '13';
    if (st.type === 'invoice_purchase') return x.vat ? '51' : '53';
    return '';
  };
  const renderPreview = () => {
    // 다시 그려도 보던 위치와 입력 중이던 칸을 그대로 유지
    const gw0 = $('#im-preview .grid-wrap');
    const keep = { grid: gw0 ? gw0.scrollTop : 0, main: main.scrollTop };
    const ae = document.activeElement;
    const focusSel = ae && ae.closest && ae.closest('#im-preview') && ae.dataset && ae.dataset.i !== undefined
      ? `.${[...ae.classList].find((c) => c.startsWith('im-'))}[data-i="${ae.dataset.i}"]` : null;
    renderPreview0(isBankNow());
    const gw1 = $('#im-preview .grid-wrap');
    if (gw1) gw1.scrollTop = keep.grid;
    main.scrollTop = keep.main;
    const sel = nextFocus || focusSel; nextFocus = null;
    if (sel) { const el = $(sel); if (el) { el.focus({ preventScroll: true }); if (el.select) el.select(); if (gw1) keepInView(gw1, el); } }
  };
  let nextFocus = null;
  // 다음 칸이 화면 밖이면 조금만 내려서 보이게
  const keepInView = (box, el) => {
    const b = box.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.bottom > b.bottom - 4) box.scrollTop += r.bottom - b.bottom + 40;
    else if (r.top < b.top + 34) box.scrollTop -= b.top + 34 - r.top;
  };
  const isBankNow = () => st.type === 'bank';
  const renderPreview0 = () => {
    const isBank = st.type === 'bank';
    const n = drafts.filter((d) => d.checked).length;
    const noAcct = drafts.filter((d) => d.checked && !d.account).length;
    $('#im-preview').innerHTML = `<div class="card">
      <div class="toolbar"><h2 style="margin:0">미리보기</h2><span class="muted">${drafts.length}건 중 <b>${n}</b>건 선택${noAcct ? ` · <span class="neg">계정 미지정 ${noAcct}건</span>` : ''}</span><span class="spacer"></span>
        <input id="im-bulk" placeholder="계정코드 F2" style="width:110px"><button id="im-bulk-go">선택 행에 계정 적용</button>
        <button class="primary" id="im-save" ${n ? '' : 'disabled'}>${n}건 저장</button></div>
      <div class="grid-wrap" style="max-height:calc(100vh - 300px)"><table class="vgrid"><thead><tr><th><input type="checkbox" id="im-all"></th><th>행</th><th>일자</th><th>내용</th><th>거래처</th>
        ${isBank ? '<th class="num">입금</th><th class="num">출금</th>' : '<th>유형</th><th class="num">공급가액</th><th class="num">세액</th><th class="num">합계</th>'}<th>계정</th><th>상태</th></tr></thead><tbody>
      ${drafts.map((d, i) => `<tr class="${d.checked ? '' : 'alt'}"><td><input type="checkbox" data-ck="${i}" ${d.checked ? 'checked' : ''} ${d.blocked ? 'disabled' : ''}></td><td class="muted">${d.x.row}</td><td>${d.x.date}</td>
        <td class="memo">${esc(d.x.memo || d.x.item)}</td>
        <td style="white-space:nowrap"><input class="im-pt" data-i="${i}" value="${esc(d.partner ? d.partner.name : d.newPartner ? (d.newPartner.name || d.newPartner.biz_no) : '')}" placeholder="-" style="width:120px">${d.newPartner && !d.partner ? ' <span class="tag">새로 등록</span>' : ''}</td>
        ${isBank ? `<td class="num">${fmt(d.x.inAmt || '')}</td><td class="num">${fmt(d.x.outAmt || '')}</td>` : `<td>${vatCodeOf(d) ? `${vatCodeOf(d)} ${esc(S.meta.vatCodes[vatCodeOf(d)].name)}` : '<span class="muted">일반</span>'}</td><td class="num">${fmt(d.x.supply)}</td><td class="num">${fmt(d.x.vat)}</td><td class="num">${fmt(d.x.amount)}</td>`}
        <td><input class="im-acct" data-i="${i}" value="${esc(d.account)}" style="width:62px"> <span class="lines-mini">${d.account ? esc(acctName(d.account)) : '<span class="neg">선택 필요</span>'}</span>${d.why && d.account ? ` <span class="muted" style="font-size:11px">${esc(d.why)}</span>` : ''}</td>
        <td>${d.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}</td></tr>`).join('') || `<tr><td colspan="10" class="empty">불러올 행이 없습니다. 머리글 행과 열 지정을 확인하세요.</td></tr>`}</tbody></table></div>
      <div class="keys">계정 칸에 코드를 입력하거나 <kbd>F2</kbd>로 검색하세요. 거래처 칸은 이름을 고치거나 지우거나 <kbd>F2</kbd>로 기존 거래처를 고를 수 있습니다. 여기서 고른 계정은 기억해 두었다가 다음에 같은 내용이 나오면 자동으로 추천합니다.
        ${isBank ? `입금은 차변 ${esc(acctName(st.bankAcct))} / 대변 선택 계정, 출금은 차변 선택 계정 / 대변 ${esc(acctName(st.bankAcct))}으로 입력됩니다.` : st.type === 'card' ? '부가세가 있으면 매입매출전표(57 카드과세, 카드대금은 미지급금), 없으면 일반전표(차변 계정 / 대변 미지급금)로 입력됩니다.' : '매입매출전표(전자 발행)로 입력됩니다.'}</div></div>`;
    $('#im-all').onchange = () => { drafts.forEach((d) => { if (!d.blocked) d.checked = $('#im-all').checked; }); renderPreview(); };
    $$('[data-ck]').forEach((c) => c.onchange = () => { drafts[c.dataset.ck].checked = c.checked; renderPreview(); });
    $$('.im-acct').forEach((inp) => {
      const set = (code) => { drafts[inp.dataset.i].account = code; drafts[inp.dataset.i].why = '직접 지정'; nextFocus = `.im-acct[data-i="${Number(inp.dataset.i) + 1}"]`; renderPreview(); };
      inp.onchange = () => { const v = inp.value.trim(); if (!v || S.accounts.find((a) => a.code === v)) set(v); else codeHelp('account', v).then((r) => r && set(r.code)); };
      inp.onkeydown = (e) => { if (e.key === 'F2') { e.preventDefault(); codeHelp('account', inp.value).then((r) => r && set(r.code)); } };
    });
    $$('.im-pt').forEach((inp) => {
      const d = drafts[inp.dataset.i];
      const setP = (p, name) => {
        d.partner = p || null; d.newPartner = !p && name ? { name } : null;
        if (p) { const sug = IL.suggestAccount(d.x, st.type, S.importHints || {}, p); if (sug.code && sug.why.startsWith('거래처') && (!d.account || d.why === '키워드' || d.why.startsWith('거래처'))) { d.account = sug.code; d.why = sug.why; } }
        renderPreview();
      };
      inp.onchange = () => {
        const v = inp.value.trim();
        if (!v) return setP(null, '');
        const p = S.partners.find((x) => x.name === v || x.code === v) || S.partners.find((x) => IL.coreName(x.name) === IL.coreName(v));
        setP(p, v);
      };
      inp.onkeydown = (e) => { if (e.key === 'F2') { e.preventDefault(); codeHelp('partner', inp.value).then((r) => r && setP(S.partners.find((x) => x.id === r.id), r.name)); } };
    });
    const bulk = async () => {
      let v = $('#im-bulk').value.trim();
      if (!S.accounts.find((a) => a.code === v)) { const r = await codeHelp('account', v); if (!r) return; v = r.code; }
      drafts.forEach((d) => { if (d.checked) { d.account = v; d.why = '직접 지정'; } }); renderPreview();
    };
    $('#im-bulk-go').onclick = bulk;
    $('#im-bulk').onkeydown = (e) => { if (e.key === 'F2' || e.key === 'Enter') { e.preventDefault(); bulk(); } };
    $('#im-save').onclick = save;
  };
  const save = () => safe(async () => {
    const sel = drafts.filter((d) => d.checked);
    const miss = sel.filter((d) => !d.account);
    if (miss.length) throw new Error(`계정을 고르지 않은 행이 있습니다: ${miss.slice(0, 8).map((d) => d.x.row).join(', ')}행${miss.length > 8 ? ' 등' : ''}`);
    if (st.type === 'bank' && sel.some((d) => d.account === st.bankAcct)) throw new Error('상대 계정이 통장 계정과 같은 행이 있습니다.');
    const items = sel.map((d) => {
      const x = d.x;
      const partner = d.partner ? { id: d.partner.id } : d.newPartner;
      const rule = st.type.startsWith('invoice') ? null : { keyword: IL.ruleKeyword(x), dir: st.type === 'bank' && x.inAmt ? 'in' : 'out', account_code: d.account };
      if (st.type === 'bank') {
        const L2 = x.inAmt ? [{ account_code: st.bankAcct, debit: x.inAmt, credit: 0 }, { account_code: d.account, debit: 0, credit: x.inAmt }]
          : [{ account_code: d.account, debit: x.outAmt, credit: 0 }, { account_code: st.bankAcct, debit: 0, credit: x.outAmt }];
        return { kind: 'entry', row: x.row, partner, rule, data: { date: x.date, description: x.memo, kind: '일반', evidence: '없음', recalc_vat: true, import_key: x.key, lines: L2.map((l) => ({ ...l, memo: x.memo })) } };
      }
      const vc = vatCodeOf(d);
      if (!vc) {
        return { kind: 'entry', row: x.row, partner, rule, data: { date: x.date, description: x.memo, kind: '일반', evidence: '신용카드', recalc_vat: true, import_key: x.key,
          lines: [{ account_code: d.account, debit: x.amount, credit: 0, memo: x.memo }, { account_code: '253', debit: 0, credit: x.amount, memo: x.memo }] } };
      }
      return { kind: 'sales', row: x.row, partner, rule, data: { date: x.date, vat_code: vc, item: x.item || x.memo, description: x.memo, supply: x.supply, vat: x.vat,
        settle: st.type === 'card' ? '4' : st.settle, account_code: d.account, e_invoice: st.type.startsWith('invoice') ? 1 : 0, import_key: x.key } };
    });
    const r = await db('saveImport', items, { createPartners: st.createPartners });
    toast(`${r.saved}건을 전표로 입력했습니다.${r.newPartners ? ` 새 거래처 ${r.newPartners}곳 등록.` : ''}`);
    await refresh();
  });
  if (st.sheets) { renderSetup(); await refresh(); }
};

// ================= 직원등록 =================
function employeeForm(e, onSaved) {
  const n = (k) => (e[k] ? fmt(e[k]) : '');
  openModal(`<h2>${e.id ? '직원 정보 수정' : '직원 등록'}</h2>
    <div class="form-grid" style="grid-template-columns:repeat(3,1fr)">
      <label class="f">이름 *<input id="em-name" value="${esc(e.name || '')}"></label>
      <label class="f">사번<input id="em-code" value="${esc(e.code || '')}"></label>
      <label class="f">구분<select id="em-kind">${opt(['직원', '임원'], e.kind || '직원')}</select></label>
      <label class="f">직위<input id="em-pos" value="${esc(e.position || '')}"></label>
      <label class="f">입사일<input type="date" id="em-hire" value="${esc(e.hire_date || '')}"></label>
      <label class="f">퇴사일<input type="date" id="em-leave" value="${esc(e.leave_date || '')}"></label>
      <label class="f">생년월일 (급여명세서)<input type="date" id="em-birth" value="${esc(e.birth || '')}"></label>
      <label class="f">공제대상 가족 수 (본인 포함)<input type="number" min="1" id="em-fam" value="${e.family || 1}"></label>
      <label class="f">그중 8~20세 자녀 수<input type="number" min="0" id="em-child" value="${e.children || 0}"></label>
      <label class="f">소득세 원천징수 비율<select id="em-rate">${[80, 100, 120].map((r) => `<option value="${r}" ${Number(e.tax_rate || 100) === r ? 'selected' : ''}>${r}%</option>`).join('')}</select></label>
      <label class="f">기본급 (월)<input class="money" id="em-base" value="${n('base')}"></label>
      <label class="f">과세 수당 (월)<input class="money" id="em-allow" value="${n('allowance')}"></label>
      <label class="f">과세 수당 이름 (명세서)<input id="em-aname" value="${esc(e.allowance_name || '')}" placeholder="예: 직책수당 (비우면 과세 수당)"></label>
      <label class="f">식대 (비과세 월 20만원까지)<input class="money" id="em-meal" value="${n('meal')}"></label>
      <label class="f">기타 비과세 (자가운전 등)<input class="money" id="em-nt" value="${n('other_nt')}"></label>
      <label class="f">기타 비과세 이름 (명세서)<input id="em-ntname" value="${esc(e.other_nt_name || '')}" placeholder="예: 운전보조금"></label>
      <label class="f">4대보험 보수월액<input class="money" id="em-ins" value="${n('ins_base')}" placeholder="비우면 과세 급여"></label>
      <label class="f" style="grid-column:span 2">과세 수당 계산 방법 (급여명세서에 표시)<input id="em-anote" value="${esc(e.allowance_note || '')}" placeholder="예: 직책수당 월 20만원 / 연장근로 10시간 × 15,000원"></label>
      <label class="f">재직<select id="em-act"><option value="1">재직</option><option value="0" ${e.active === 0 ? 'selected' : ''}>재직 안 함</option></select></label>
      <label class="f" style="grid-column:span 3">4대보험 적용
        <span><label><input type="checkbox" id="em-np" ${e.np_on === 0 ? '' : 'checked'}> 국민연금</label> &nbsp;
        <label><input type="checkbox" id="em-hi" ${e.hi_on === 0 ? '' : 'checked'}> 건강·장기요양</label> &nbsp;
        <label><input type="checkbox" id="em-ei" ${e.ei_on === 0 ? '' : 'checked'}> 고용보험 (임원은 자동 제외)</label></span></label>
    </div>
    <div class="toolbar" style="margin-top:14px">${e.id ? '<button class="danger" id="em-del">삭제</button>' : ''}<span class="spacer"></span><button id="em-cancel">취소</button><button class="primary" id="em-save">저장</button></div>`);
  $('#modal-box').style.width = '760px';
  $('#em-cancel').onclick = closeModal;
  $('#em-save').onclick = () => safe(async () => {
    await db('saveEmployee', { id: e.id, name: $('#em-name').value.trim(), code: $('#em-code').value.trim(), kind: $('#em-kind').value, position: $('#em-pos').value.trim(),
      hire_date: $('#em-hire').value, leave_date: $('#em-leave').value, family: Number($('#em-fam').value), children: Number($('#em-child').value), tax_rate: Number($('#em-rate').value),
      base: parseAmt($('#em-base').value), allowance: parseAmt($('#em-allow').value), meal: parseAmt($('#em-meal').value), other_nt: parseAmt($('#em-nt').value), ins_base: parseAmt($('#em-ins').value),
      active: Number($('#em-act').value), birth: $('#em-birth').value, allowance_note: $('#em-anote').value.trim(), allowance_name: $('#em-aname').value.trim(), other_nt_name: $('#em-ntname').value.trim(), np_on: $('#em-np').checked ? 1 : 0, hi_on: $('#em-hi').checked ? 1 : 0, ei_on: $('#em-ei').checked ? 1 : 0 });
    closeModal(); $('#modal-box').style.width = ''; toast('저장했습니다.'); onSaved && onSaved();
  });
  if (e.id) $('#em-del').onclick = () => safe(async () => { await db('deleteEmployee', e.id); closeModal(); $('#modal-box').style.width = ''; toast('삭제했습니다.'); onSaved && onSaved(); });
}
PAGES.employees = async () => {
  const list = await db('listEmployees');
  main.innerHTML = `<h1>직원등록</h1><p class="sub">급여대장에 쓸 직원·임원과 매달 받는 급여를 등록합니다.</p>
    <div class="card"><div class="toolbar"><span class="spacer"></span><button class="primary" id="em-new">+ 직원 등록</button></div>
    ${list.length ? `<table><thead><tr><th>사번</th><th>이름</th><th>구분</th><th>직위</th><th>입사일</th><th>퇴사일</th><th class="num">가족</th><th class="num">기본급</th><th class="num">수당</th><th class="num">비과세</th><th>상태</th></tr></thead><tbody>
      ${list.map((e) => `<tr class="click" data-id="${e.id}"><td class="muted">${esc(e.code)}</td><td>${esc(e.name)}</td><td>${esc(e.kind)}</td><td>${esc(e.position)}</td><td>${esc(e.hire_date)}</td><td>${esc(e.leave_date)}</td>
        <td class="num">${e.family}${e.children ? ` (자녀 ${e.children})` : ''}</td><td class="num">${fmt(e.base)}</td><td class="num">${fmt(e.allowance)}</td><td class="num">${fmt(e.meal + e.other_nt)}</td><td>${e.active ? '' : '<span class="tag">재직 안 함</span>'}</td></tr>`).join('')}</tbody></table>`
      : '<div class="empty">등록된 직원이 없습니다.</div>'}</div>`;
  $('#em-new').onclick = () => employeeForm({}, () => go('employees'));
  $$('[data-id]').forEach((tr) => tr.onclick = () => employeeForm(list.find((e) => e.id === Number(tr.dataset.id)), () => go('employees')));
};

// ================= 급여대장 =================
const PAY_COLS = [['base', '기본급'], ['allowance', '과세수당'], ['meal', '식대'], ['other_nt', '기타비과세'], ['gross', '지급합계'], ['np', '국민연금'], ['hi', '건강보험'], ['ltc', '장기요양'], ['ei', '고용보험'], ['income_tax', '소득세'], ['local_tax', '지방소득세'], ['deductions', '공제합계'], ['net', '실지급액']];
PAGES.payroll = async () => {
  const now = new Date();
  const st = S.memo.payroll || (S.memo.payroll = { y: now.getFullYear(), m: now.getMonth() + 1, payAccount: '103', employer: true });
  main.innerHTML = `<div class="toolbar"><h1 style="margin:0">급여대장</h1><span class="spacer"></span>${monthBar('p-month', st.y, st.m)}</div>
    <p class="sub">귀속월 급여를 계산하고 확정하면 급여 전표와 4대보험 회사부담분 전표가 자동으로 만들어집니다.</p><div id="p-body"></div>`;
  let inputs = {};
  const ym = () => `${st.y}-${pad(st.m)}`;
  const table = (rows, editable) => {
    const tot = {}; PAY_COLS.forEach(([k]) => { tot[k] = rows.reduce((s, r) => s + (r[k] || 0), 0); });
    return `<div class="grid-wrap" style="max-height:none"><table class="vgrid"><thead><tr><th>이름</th><th>구분</th>${PAY_COLS.map(([, h]) => `<th class="num">${h}</th>`).join('')}</tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${esc(r.name)}</td><td class="muted">${esc(r.kind)}</td>${PAY_COLS.map(([k]) => editable && ['base', 'allowance', 'meal', 'other_nt', 'income_tax'].includes(k)
        ? `<td><input class="money p-in" data-e="${r.employee_id}" data-k="${k}" value="${fmt(r[k])}" style="width:${k === 'income_tax' ? 80 : 96}px"></td>`
        : `<td class="num ${k === 'net' || k === 'gross' ? '' : 'muted'}" style="${k === 'net' ? 'font-weight:700' : ''}">${fmt(r[k])}</td>`).join('')}</tr>`).join('')}
      <tr class="total"><td colspan="2">합계 ${rows.length}명</td>${PAY_COLS.map(([k]) => `<td class="num">${fmt(tot[k])}</td>`).join('')}</tr></tbody></table></div>`;
  };
  const load = async () => {
    const run = await db('getPayroll', ym());
    if (run) {
      const er = run.lines.reduce((s, l) => s + l.er_np + l.er_hi + l.er_ltc + l.er_ei + l.er_ia, 0);
      $('#p-body').innerHTML = `<div class="card"><div class="toolbar"><span class="tag 수입">확정됨</span><span>지급일 ${run.pay_date} · 급여 전표 #${run.entry_id}${run.employer_entry_id ? ` · 회사부담분 전표 #${run.employer_entry_id} (${fmt(er)}원)` : ''}</span>
        <span class="spacer"></span><button class="primary" id="p-slip">급여명세서</button><button id="p-xls">엑셀 내보내기</button><button class="danger" id="p-undo">확정 취소</button></div>${table(run.lines, false)}</div>`;
      $('#p-slip').onclick = () => {
        openModal(`<h2>${st.y}년 ${st.m}월 급여명세서</h2><p class="muted">근로기준법에 따라 지급 항목, 공제 항목, 계산 방법이 들어간 임금명세서를 만듭니다. 직원별 생년월일과 수당 계산 방법은 직원등록에서 넣을 수 있습니다.</p>
          <div style="max-height:300px;overflow:auto"><table><thead><tr><th><input type="checkbox" id="ps-all" checked></th><th>이름</th><th>사번</th><th class="num">실지급액</th><th>상세 내역 (명세서에 표시)</th></tr></thead><tbody>
          ${run.lines.map((l) => `<tr><td><input type="checkbox" class="ps-ck" value="${l.employee_id}" checked></td><td>${esc(l.name)}</td><td class="muted">${esc(l.code || '')}</td><td class="num">${fmt(l.net)}</td>
            <td><input class="ps-note" data-e="${l.employee_id}" value="${esc(l.note || '')}" placeholder="예: 차량 할부금 공제" style="width:240px"></td></tr>`).join('')}</tbody></table></div>
          <div class="toolbar" style="margin-top:14px"><button id="ps-prev">미리보기</button><button id="ps-print">인쇄</button><span class="spacer"></span><button id="ps-pdfs">직원별 PDF (폴더)</button><button class="primary" id="ps-pdf">PDF 한 파일로 저장</button></div>
          <div class="toolbar"><span class="spacer"></span><button id="ps-close">닫기</button></div>`);
        $('#ps-close').onclick = closeModal;
        $('#modal-box').style.width = '820px';
        $$('.ps-note').forEach((inp) => inp.onchange = () => safe(async () => { await db('setPayslipNote', ym(), Number(inp.dataset.e), inp.value.trim()); const l = run.lines.find((x) => x.employee_id === Number(inp.dataset.e)); if (l) l.note = inp.value.trim(); }));
        $('#ps-all').onchange = () => $$('.ps-ck').forEach((c) => { c.checked = $('#ps-all').checked; });
        const go2 = (mode) => safe(async () => {
          const ids = $$('.ps-ck').filter((c) => c.checked).map((c) => Number(c.value));
          if (!ids.length) throw new Error('직원을 선택하세요.');
          const r = await window.api.payslip({ ym: ym(), ids, mode });
          if (r.error) throw new Error(r.error);
          if (r.ok && (mode === 'pdf' || mode === 'pdfs')) toast(`급여명세서 ${r.ok}명을 저장했습니다.`);
        });
        $('#ps-prev').onclick = () => go2('preview');
        $('#ps-print').onclick = () => go2('print');
        $('#ps-pdf').onclick = () => go2('pdf');
        $('#ps-pdfs').onclick = () => go2('pdfs');
      };
      $('#p-undo').onclick = () => {
        openModal(`<h2>${ym()} 급여 확정 취소</h2><p>급여대장과 함께 만들어진 급여 전표 2건이 삭제됩니다. 다시 계산해서 확정할 수 있습니다.</p>
          <div class="toolbar"><span class="spacer"></span><button id="m-no">닫기</button><button class="primary" style="background:var(--bad);border-color:var(--bad)" id="m-yes">확정 취소</button></div>`);
        $('#m-no').onclick = closeModal;
        $('#m-yes').onclick = () => safe(async () => { await db('deletePayroll', ym()); closeModal(); toast('확정을 취소했습니다.'); load(); });
      };
      $('#p-xls').onclick = () => exportXlsx(`급여대장_${ym()}`, [{ name: '급여대장', title: `${ym()} 급여대장`, subtitle: `지급일 ${run.pay_date}`,
        columns: [T('이름', 'name', 12), T('구분', 'kind', 7), ...PAY_COLS.map(([k, h]) => M(h, k, 12))], rows: run.lines }]);
      return;
    }
    const rows = await db('payrollPreview', ym(), inputs);
    const lastD = `${ym()}-${pad(Math.min(25, lastDay(st.y, st.m)))}`;
    $('#p-body').innerHTML = `<div class="card">
      <div class="toolbar"><span class="tag">계산 중 (아직 확정 전)</span><span class="muted">금액을 고치면 바로 다시 계산됩니다. 소득세 칸을 직접 고치면 그 금액을 씁니다.</span></div>
      ${rows.length ? table(rows, true) : '<div class="empty">이 달에 재직 중인 직원이 없습니다. <button class="link" id="p-goemp">직원등록</button>에서 먼저 등록하세요.</div>'}
      <div class="toolbar" style="margin-top:14px">
        <label class="row">지급일 <input type="date" id="p-date" value="${lastD}"></label>
        <label class="row">지급 계정 <select id="p-pay"><option value="103" ${st.payAccount === '103' ? 'selected' : ''}>103 보통예금 (지급 완료)</option><option value="262" ${st.payAccount === '262' ? 'selected' : ''}>262 미지급비용 (나중에 지급)</option></select></label>
        <label class="row"><input type="checkbox" id="p-er" ${st.employer ? 'checked' : ''}> 4대보험 회사부담분 전표도 만들기</label>
        <span class="spacer"></span><button class="primary" id="p-save" ${rows.length ? '' : 'disabled'}>확정하고 전표 만들기</button></div>
      <div class="keys">소득세는 근로소득 간이세액표 산식으로 계산한 값이라 국세청 조견표와 몇십~몇백 원 다를 수 있습니다. 정확한 금액은 홈택스 간이세액 계산기로 확인해 소득세 칸에 입력하세요.
        4대보험은 2026년 요율(국민연금 4.75%, 건강 3.595%, 장기요양 건강보험료의 13.14%, 고용 0.9%)로 계산합니다.</div></div>`;
    if ($('#p-goemp')) $('#p-goemp').onclick = () => go('employees');
    bindMoney($('#p-body'));
    $$('.p-in').forEach((inp) => inp.addEventListener('change', () => {
      const k = inp.dataset.k === 'income_tax' ? 'income_tax_override' : inp.dataset.k;
      (inputs[inp.dataset.e] ||= {})[k] = parseAmt(inp.value);
      load();
    }));
    $('#p-pay').onchange = () => { st.payAccount = $('#p-pay').value; };
    $('#p-er').onchange = () => { st.employer = $('#p-er').checked; };
    $('#p-save').onclick = () => safe(async () => {
      await db('savePayroll', ym(), $('#p-date').value, inputs, { payAccount: st.payAccount, employerEntry: st.employer });
      inputs = {}; toast('급여를 확정하고 전표를 만들었습니다.'); load();
    });
  };
  wireMonth('p-month', (y, m) => { st.y = y; st.m = m; inputs = {}; load(); });
  await load();
};

// ================= 원천세 집계 =================
PAGES.withholding = async () => {
  const st = S.memo.withholding || (S.memo.withholding = { y: new Date().getFullYear() });
  main.innerHTML = `<div class="toolbar"><h1 style="margin:0">원천세 집계</h1><span class="spacer"></span><select id="w-y">${[0, 1, 2, 3].map((i) => new Date().getFullYear() + 1 - i).map((y) => `<option ${y === st.y ? 'selected' : ''}>${y}</option>`).join('')}</select><button id="w-xls">엑셀 내보내기</button></div>
    <p class="sub">확정한 급여대장을 귀속월별로 모았습니다. 원천징수이행상황신고서 근로소득 간이세액(A01) 작성에 참고하세요. 신고·납부 기한은 지급한 달의 다음 달 10일입니다.</p><div class="card" id="w-body"></div>`;
  let rows;
  const load = async () => {
    st.y = Number($('#w-y').value);
    rows = await db('withholdingSummary', st.y);
    const t = rows.reduce((a, r) => { for (const k of ['cnt', 'gross', 'non_tax', 'taxable', 'income_tax', 'local_tax', 'ins_emp', 'ins_er']) a[k] = (a[k] || 0) + r[k]; return a; }, {});
    const due = (d) => { const [y, m] = d.split('-').map(Number); return m === 12 ? `${y + 1}-01-10` : `${y}-${pad(m + 1)}-10`; };
    $('#w-body').innerHTML = rows.length ? `<table><thead><tr><th>귀속월</th><th>지급일</th><th>신고·납부 기한</th><th class="num">인원</th><th class="num">총지급액</th><th class="num">비과세</th><th class="num">과세 급여</th><th class="num">소득세</th><th class="num">지방소득세</th><th class="num">4대보험 근로자분</th><th class="num">회사부담분</th></tr></thead><tbody>
      ${rows.map((r) => `<tr><td>${r.ym}</td><td>${r.pay_date}</td><td>${due(r.pay_date)}</td><td class="num">${r.cnt}</td><td class="num">${fmt(r.gross)}</td><td class="num">${fmt(r.non_tax)}</td><td class="num">${fmt(r.taxable)}</td><td class="num">${fmt(r.income_tax)}</td><td class="num">${fmt(r.local_tax)}</td><td class="num">${fmt(r.ins_emp)}</td><td class="num">${fmt(r.ins_er)}</td></tr>`).join('')}
      <tr class="total"><td colspan="3">합계</td><td class="num">${t.cnt}</td><td class="num">${fmt(t.gross)}</td><td class="num">${fmt(t.non_tax)}</td><td class="num">${fmt(t.taxable)}</td><td class="num">${fmt(t.income_tax)}</td><td class="num">${fmt(t.local_tax)}</td><td class="num">${fmt(t.ins_emp)}</td><td class="num">${fmt(t.ins_er)}</td></tr></tbody></table>
      <p class="muted">신고서의 "총지급액"에는 비과세 중 제출비과세(식대 등 제외 항목)를 뺀 금액을 적는 등 세부 규칙이 있으니 홈택스 안내를 함께 확인하세요.</p>` : '<div class="empty">확정한 급여가 없습니다.</div>';
  };
  $('#w-y').onchange = load;
  $('#w-xls').onclick = () => exportXlsx(`원천세집계_${st.y}`, [{ name: '원천세 집계', title: `${st.y}년 원천세 집계 (근로소득)`, columns: [T('귀속월', 'ym', 10), T('지급일', 'pay_date', 12), T('인원', 'cnt', 7), M('총지급액', 'gross'), M('비과세', 'non_tax'), M('과세급여', 'taxable'), M('소득세', 'income_tax'), M('지방소득세', 'local_tax'), M('4대보험 근로자분', 'ins_emp'), M('회사부담분', 'ins_er')], rows }]);
  await load();
};

// ================= 법인세 예상 =================
PAGES.corptax = async () => {
  const fy0 = await db('fiscalYearStart', today());
  const st = S.memo.corptax || (S.memo.corptax = { fy: fy0, add: 0, sub: 0, loss: 0, credit: 0 });
  const years = [0, 1, 2].map((i) => `${Number(fy0.slice(0, 4)) - i}${fy0.slice(4)}`);
  main.innerHTML = `<h1>법인세 예상</h1><p class="sub">장부의 법인세비용차감전순이익으로 법인세와 지방소득세를 추산합니다. 세무조정 금액을 넣으면 더 정확해집니다.</p>
    <div class="card"><div class="form-grid">
      <label class="f">사업연도<select id="c-fy">${years.map((y) => `<option value="${y}" ${y === st.fy ? 'selected' : ''}>${y} 시작</option>`).join('')}</select></label>
      <label class="f">익금산입·손금불산입 (+)<input class="money" id="c-add" value="${fmt(st.add)}"></label>
      <label class="f">손금산입·익금불산입 (−)<input class="money" id="c-sub" value="${fmt(st.sub)}"></label>
      <label class="f">이월결손금 공제<input class="money" id="c-loss" value="${fmt(st.loss)}"></label>
      <label class="f">세액공제·감면<input class="money" id="c-credit" value="${fmt(st.credit)}"></label>
    </div></div><div class="card" id="c-body" style="max-width:820px"></div>`;
  const read = () => ({ add: parseAmt($('#c-add').value), sub: parseAmt($('#c-sub').value), loss: parseAmt($('#c-loss').value), credit: parseAmt($('#c-credit').value) });
  const load = async () => {
    st.fy = $('#c-fy').value; Object.assign(st, read());
    const r = await db('corporateTaxEstimate', st.fy, read());
    const row = (k, v, cls = '') => `<tr class="${cls}"><td>${k}</td><td class="num">${fmtS(v)}</td></tr>`;
    $('#c-body').innerHTML = `<div class="muted" style="margin-bottom:8px">${r.fyStart} ~ ${r.fyEnd} · 적용 세율 ${r.newRates ? '2억 이하 10%, 200억 이하 20%, 3천억 이하 22%, 초과 25% (2026년 개시 사업연도부터)' : '2억 이하 9%, 200억 이하 19%, 3천억 이하 21%, 초과 24%'}</div>
      <table class="statement"><tbody>
      ${row('법인세비용차감전순이익 (장부)', r.pretax)}${row('+ 익금산입·손금불산입', r.add)}${row('− 손금산입·익금불산입', -r.sub)}
      ${row('각 사업연도 소득금액', r.income, 'grp')}${row('− 이월결손금', -r.loss)}${row('과세표준', r.base, 'grp')}
      ${row('산출세액', r.tax)}${row('− 세액공제·감면', -r.credit)}${row('법인세', r.taxAfter, 'grp')}${row('+ 지방소득세 (법인세의 10%)', r.local)}
      ${row('법인세 등 합계', r.total, 'big')}${row('− 기납부세액 (선납세금: 중간예납·원천징수)', -r.prepaid)}${row(r.payable >= 0 ? '추가 납부 예상액' : '환급 예상액', Math.abs(r.payable), 'total')}</tbody></table>
      <div class="toolbar" style="margin-top:14px">${r.booked ? `<span class="muted">장부에 법인세비용 ${fmt(r.booked)}원이 이미 있습니다.</span>` : ''}<span class="spacer"></span>
        ${r.entryId ? `<span class="tag">결산분개 완료 (전표 #${r.entryId})</span>` : `<button id="c-entry" ${r.total ? '' : 'disabled'}>법인세 결산분개 만들기</button>`}</div>
      <p class="muted">결산분개: ${r.fyEnd}에 차변 법인세등(998) / 대변 선납세금(136)·미지급세금(261). 장부의 손익에는 이 분개 전 금액을 씁니다.<br>
        최저한세, 중소기업 특별세액감면, 성실신고확인대상 소규모 법인 세율, 기업업무추진비 한도초과액 등은 직접 세무조정 칸에 반영해야 합니다. 신고는 세무대리인이나 홈택스에서 확인하세요.</p>`;
    if ($('#c-entry')) $('#c-entry').onclick = () => safe(async () => { const id = await db('createCorporateTaxEntry', st.fy, read()); toast(`법인세 결산분개 #${id}를 만들었습니다.`); load(); });
  };
  bindMoney(main);
  $('#c-fy').onchange = load;
  ['#c-add', '#c-sub', '#c-loss', '#c-credit'].forEach((s2) => $(s2).addEventListener('change', load));
  await load();
};

// ================= 채권·채무 관리 =================
PAGES.aging = async () => {
  const st = S.memo.aging || (S.memo.aging = { side: 'ar', asOf: today() });
  main.innerHTML = `<h1>채권·채무 관리</h1><p class="sub">거래처별로 받을 돈(외상매출금·받을어음·미수금·선급금)과 줄 돈(외상매입금·지급어음·미지급금·선수금)의 잔액과 경과 기간을 봅니다.</p>
    <div class="card"><div class="toolbar"><div class="seg" id="a-side"><button data-v="ar" class="${st.side === 'ar' ? 'on' : ''}">받을 돈 (미수)</button><button data-v="ap" class="${st.side === 'ap' ? 'on' : ''}">줄 돈 (미지급)</button></div>
      <label class="row">기준일 <input type="date" id="a-asof" value="${st.asOf}"></label><span class="spacer"></span><button id="a-xls">엑셀 내보내기</button></div>
      <div id="a-kpi" class="grid g4"></div><div class="table-wrap" id="a-body"></div>
      <p class="muted">잔액은 최근 거래부터 남아 있다고 보고(선입선출) 경과일을 나눕니다. 결제 기한은 거래처등록에서 거래처마다 정할 수 있고, 정하지 않으면 30일입니다. 거래처 행을 누르면 거래처원장으로 이동합니다.</p></div>`;
  let rows;
  const load = async () => {
    st.asOf = $('#a-asof').value || today();
    rows = await db('aging', st.side, st.asOf);
    const pos = rows.filter((r) => r.balance > 0);
    const sum = (k) => pos.reduce((s, r) => s + r[k], 0);
    const neg = rows.filter((r) => r.balance < 0).reduce((s, r) => s + r.balance, 0);
    $('#a-kpi').innerHTML = `<div class="card kpi"><div class="label">${st.side === 'ar' ? '받을 돈' : '줄 돈'} 합계</div><div class="value">${fmt(sum('balance'))}</div><div class="hint">${pos.length}곳</div></div>
      <div class="card kpi"><div class="label">결제 기한 지남</div><div class="value ${sum('overdue') ? 'neg' : ''}">${fmt(sum('overdue'))}</div><div class="hint">${pos.filter((r) => r.overdue).length}곳</div></div>
      <div class="card kpi"><div class="label">90일 넘음</div><div class="value">${fmt(sum('d180') + sum('over'))}</div></div>
      <div class="card kpi"><div class="label">${st.side === 'ar' ? '미리 받은 돈(선수 상태)' : '미리 준 돈(선급 상태)'}</div><div class="value">${fmt(Math.abs(neg))}</div></div>`;
    $('#a-body').innerHTML = rows.length ? `<table><thead><tr><th>코드</th><th>거래처</th><th>연락처</th><th class="num">잔액</th><th class="num">30일 이내</th><th class="num">31~60일</th><th class="num">61~90일</th><th class="num">91~180일</th><th class="num">180일 초과</th><th class="num">기한 지남</th><th>가장 오래된 미결제</th><th class="num">기한</th></tr></thead><tbody>
      ${rows.map((r) => `<tr class="click" data-pid="${r.pid}" data-acct="${r.accounts.split(',')[0]}"><td class="muted">${esc(r.code)}</td><td>${esc(r.name)}</td><td class="muted">${esc(r.phone)}</td><td class="num"><b>${fmtS(r.balance)}</b></td>
        <td class="num">${fmt(r.d30 || '')}</td><td class="num">${fmt(r.d60 || '')}</td><td class="num">${fmt(r.d90 || '')}</td><td class="num">${fmt(r.d180 || '')}</td><td class="num">${fmt(r.over || '')}</td>
        <td class="num ${r.overdue ? 'neg' : ''}">${fmt(r.overdue || '')}</td><td>${r.oldest ? `${r.oldest} <span class="muted">(${r.days}일)</span>` : '<span class="muted">-</span>'}</td><td class="num muted">${r.terms}일</td></tr>`).join('')}</tbody></table>` : '<div class="empty">잔액이 남은 거래처가 없습니다.</div>';
    $$('[data-pid]', $('#a-body')).forEach((tr) => tr.onclick = () => { S.memo.pledger = { code: tr.dataset.acct, from: `${st.asOf.slice(0, 4)}-01-01`, to: st.asOf }; go('pledger'); });
  };
  $$('#a-side button').forEach((b) => b.onclick = () => { st.side = b.dataset.v; $$('#a-side button').forEach((x) => x.classList.toggle('on', x === b)); load(); });
  $('#a-asof').onchange = load;
  $('#a-xls').onclick = () => exportXlsx(`${st.side === 'ar' ? '채권' : '채무'}연령분석_${st.asOf}`, [{ name: st.side === 'ar' ? '받을 돈' : '줄 돈', title: `${st.side === 'ar' ? '채권(받을 돈)' : '채무(줄 돈)'} 연령 분석`, subtitle: `${st.asOf} 기준`,
    columns: [T('코드', 'code', 9), T('거래처', 'name', 24), M('잔액', 'balance'), M('30일 이내', 'd30'), M('31~60일', 'd60'), M('61~90일', 'd90'), M('91~180일', 'd180'), M('180일 초과', 'over'), M('기한 지남', 'overdue'), T('가장 오래된 미결제', 'oldest', 14), T('경과일', 'days', 8)], rows }]);
  await load();
};

// ================= 회사 전환 =================
async function companySwitcher() {
  const c = await window.api.companies();
  openModal(`<h2>회사 선택</h2><p class="muted">회사마다 장부가 따로 저장됩니다.</p>
    <table><tbody>${c.list.map((x) => `<tr class="${x.id === c.current ? 'sel' : 'click'}" data-cid="${x.id}"><td>${esc(x.name)}</td><td class="muted">${x.id === c.current ? '사용 중' : '전환'}</td>
      <td style="width:60px">${x.id === c.current ? '' : `<button class="small link" data-del="${x.id}">삭제</button>`}</td></tr>`).join('')}</tbody></table>
    <div class="toolbar" style="margin-top:14px"><input id="co-name" placeholder="새 회사 이름 (예: (주)새회사)" style="flex:1"><button class="primary" id="co-add">+ 회사 추가</button></div>
    <div class="toolbar"><span class="spacer"></span><button id="co-close">닫기</button></div>`);
  $('#co-close').onclick = closeModal;
  const after = async () => { closeModal(); S.memo = {}; S.meta = await window.api.meta(); await loadRefs(); go('dashboard'); };
  $$('[data-cid]').forEach((tr) => tr.onclick = (ev) => {
    if (ev.target.closest('[data-del]') || tr.dataset.cid === c.current) return;
    safe(async () => { const r = await window.api.switchCompany(tr.dataset.cid); if (r.error) throw new Error(r.error); await after(); toast('회사를 전환했습니다.'); });
  });
  $$('[data-del]').forEach((b) => b.onclick = () => safe(async () => { const r = await window.api.deleteCompany(b.dataset.del); if (r.error) throw new Error(r.error); if (r.ok) { toast('회사를 목록에서 삭제했습니다.'); companySwitcher(); } }));
  $('#co-add').onclick = () => safe(async () => {
    const r = await window.api.addCompany($('#co-name').value); if (r.error) throw new Error(r.error);
    await after(); toast('새 회사를 만들었습니다. 회사등록에서 사업자번호 등을 입력하세요.');
  });
}
$('.brand').style.cursor = 'pointer';
$('.brand').title = '회사 전환';
$('.brand').addEventListener('click', companySwitcher);

// ================= 현금출납장 =================
PAGES.cashbook = async () => {
  const f = S.memo.cashbook || { from: periodPresets().thisMonth[1], to: periodPresets().thisMonth[2] };
  main.innerHTML = `<h1>현금출납장</h1><p class="sub">현금(101) 계정의 입금·출금과 잔액입니다.</p>
    <div class="card"><div class="toolbar">${periodBar('c-period', f.from, f.to)}<span class="spacer"></span><button id="c-xls">엑셀 내보내기</button></div><div class="table-wrap" id="c-body"></div></div>`;
  let d;
  const load = async (from, to) => {
    f.from = from || f.from; f.to = to || f.to; S.memo.cashbook = f;
    d = await db('ledger', '101', f.from, f.to);
    $('#c-body').innerHTML = `<table><thead><tr><th>일자</th><th>번호</th><th>적요</th><th>상대계정</th><th>거래처</th><th class="num">입금</th><th class="num">출금</th><th class="num">잔액</th></tr></thead><tbody>
      <tr class="grp"><td colspan="7">전일(기간) 이월</td><td class="num">${fmtS(d.opening)}</td></tr>
      ${d.rows.map((r) => `<tr class="click" data-entry="${r.entry_id}"><td>${r.date}</td><td class="muted">${r.entry_id}</td><td>${esc(r.memo || r.description)}</td><td class="lines-mini">${esc(r.counter || '')}</td><td>${esc(r.partner_name || '')}</td><td class="num">${fmt(r.debit || '')}</td><td class="num">${fmt(r.credit || '')}</td><td class="num">${fmtS(r.balance)}</td></tr>`).join('')}
      <tr class="total"><td colspan="5">합계 / 기말잔액</td><td class="num">${fmt(d.totalDebit)}</td><td class="num">${fmt(d.totalCredit)}</td><td class="num">${fmtS(d.closing)}</td></tr></tbody></table>`;
    wireEntryRows($('#c-body'));
  };
  wirePeriod('c-period', load);
  $('#c-xls').onclick = () => exportXlsx(`현금출납장_${f.from}_${f.to}`, [{ name: '현금출납장', title: '현 금 출 납 장', subtitle: `${f.from} ~ ${f.to}`,
    columns: [T('일자', 'date', 12), T('적요', 'desc', 30), T('상대계정', 'counter', 20), T('거래처', 'partner', 18), M('입금', 'debit'), M('출금', 'credit'), M('잔액', 'balance')],
    rows: [{ desc: '이월', balance: d.opening, _bold: true }, ...d.rows.map((r) => ({ date: r.date, desc: r.memo || r.description, counter: r.counter, partner: r.partner_name, debit: r.debit || null, credit: r.credit || null, balance: r.balance })),
      { desc: '합계', debit: d.totalDebit, credit: d.totalCredit, balance: d.closing, _bold: true, _fill: true }] }]);
  await load();
};

// ================= 거래처원장 =================
PAGES.pledger = async () => {
  const f = S.memo.pledger || { code: '108', from: periodPresets().thisYear[1], to: periodPresets().thisYear[2] };
  main.innerHTML = `<h1>거래처원장</h1><p class="sub">채권·채무 계정의 거래처별 잔액입니다. 거래처를 누르면 상세 내역이 나옵니다.</p>
    <div class="card"><div class="toolbar"><select id="pl-acct">${acctOptions(f.code, (a) => ['asset', 'liability'].includes(a.type), false)}</select>${periodBar('pl-period', f.from, f.to)}<span class="spacer"></span><button id="pl-xls">엑셀 내보내기</button></div>
    <div class="table-wrap" id="pl-body" style="max-height:40vh"></div><div id="pl-detail" style="margin-top:16px"></div></div>`;
  let d;
  const detail = async (pid, name) => {
    const r = await db('ledger', f.code, f.from, f.to, pid);
    $('#pl-detail').innerHTML = `<h2>${esc(name)} · ${esc(r.account.name)}</h2><div class="table-wrap" style="max-height:40vh"><table><thead><tr><th>일자</th><th>적요</th><th>상대계정</th><th class="num">차변</th><th class="num">대변</th><th class="num">잔액</th></tr></thead><tbody>
      <tr class="grp"><td colspan="5">이월</td><td class="num">${fmtS(r.opening)}</td></tr>
      ${r.rows.map((x) => `<tr class="click" data-entry="${x.entry_id}"><td>${x.date}</td><td>${esc(x.memo || x.description)}</td><td class="lines-mini">${esc(x.counter || '')}</td><td class="num">${fmt(x.debit || '')}</td><td class="num">${fmt(x.credit || '')}</td><td class="num">${fmtS(x.balance)}</td></tr>`).join('')}</tbody></table></div>`;
    wireEntryRows($('#pl-detail'));
  };
  const load = async (from, to) => {
    f.code = $('#pl-acct').value; f.from = from || $('#pl-period .from').value; f.to = to || $('#pl-period .to').value; S.memo.pledger = f;
    d = await db('partnerBalances', f.code, f.from, f.to);
    const t = d.rows.reduce((a, r) => ({ o: a.o + r.opening, d: a.d + r.d, c: a.c + r.c, z: a.z + r.closing }), { o: 0, d: 0, c: 0, z: 0 });
    $('#pl-body').innerHTML = d.rows.length ? `<table><thead><tr><th>코드</th><th>거래처</th><th>사업자번호</th><th class="num">전기이월</th><th class="num">차변</th><th class="num">대변</th><th class="num">잔액</th></tr></thead><tbody>
      ${d.rows.map((r) => `<tr class="click" data-pid="${r.id}" data-name="${esc(r.name)}"><td class="muted">${esc(r.code)}</td><td>${esc(r.name)}</td><td>${esc(r.biz_no || '')}</td><td class="num">${fmt(r.opening)}</td><td class="num">${fmt(r.d)}</td><td class="num">${fmt(r.c)}</td><td class="num">${fmtS(r.closing)}</td></tr>`).join('')}
      <tr class="total"><td colspan="3">합계</td><td class="num">${fmt(t.o)}</td><td class="num">${fmt(t.d)}</td><td class="num">${fmt(t.c)}</td><td class="num">${fmtS(t.z)}</td></tr></tbody></table>` : '<div class="empty">거래 내역이 없습니다.</div>';
    $$('[data-pid]', $('#pl-body')).forEach((tr) => tr.onclick = () => detail(Number(tr.dataset.pid), tr.dataset.name));
    $('#pl-detail').innerHTML = '';
  };
  $('#pl-acct').onchange = () => load(); wirePeriod('pl-period', load);
  $('#pl-xls').onclick = () => exportXlsx(`거래처원장_${d.account.name}_${f.from}_${f.to}`, [{ name: '거래처원장', title: `거래처원장 - ${d.account.code} ${d.account.name}`, subtitle: `${f.from} ~ ${f.to}`,
    columns: [T('코드', 'code', 9), T('거래처', 'name', 24), T('사업자번호', 'biz_no', 15), M('전기이월', 'opening'), M('차변', 'd'), M('대변', 'c'), M('잔액', 'closing')], rows: d.rows }]);
  await load();
};

// ================= 일계표·월계표 =================
PAGES.daily = async () => {
  const f = S.memo.daily || { from: today(), to: today() };
  main.innerHTML = `<h1>일계표·월계표</h1><p class="sub">계정별 차변·대변을 현금 거래와 대체 거래로 나눠 집계합니다. 하루를 고르면 일계표, 한 달을 고르면 월계표입니다.</p>
    <div class="card"><div class="toolbar"><button class="small" id="d-today">오늘</button>${periodBar('d-period', f.from, f.to)}<span class="spacer"></span><button id="d-xls">엑셀 내보내기</button></div><div id="d-body"></div></div>`;
  let d;
  const load = async (from, to) => {
    f.from = from || f.from; f.to = to || f.to; S.memo.daily = f;
    d = await db('dailySummary', f.from, f.to);
    const t = d.rows.reduce((a, r) => ({ dc: a.dc + r.d_cash, dt: a.dt + r.d_trans, cc: a.cc + r.c_cash, ct: a.ct + r.c_trans }), { dc: 0, dt: 0, cc: 0, ct: 0 });
    $('#d-body').innerHTML = `<table><thead><tr><th class="num">차변 계</th><th class="num">대체</th><th class="num">현금</th><th style="text-align:center">계정과목</th><th class="num">현금</th><th class="num">대체</th><th class="num">대변 계</th></tr></thead><tbody>
      ${d.rows.map((r) => `<tr><td class="num">${fmt(r.d_cash + r.d_trans || '')}</td><td class="num">${fmt(r.d_trans || '')}</td><td class="num">${fmt(r.d_cash || '')}</td><td style="text-align:center">${esc(r.name)}</td><td class="num">${fmt(r.c_cash || '')}</td><td class="num">${fmt(r.c_trans || '')}</td><td class="num">${fmt(r.c_cash + r.c_trans || '')}</td></tr>`).join('')}
      <tr class="total"><td class="num">${fmt(t.dc + t.dt)}</td><td class="num">${fmt(t.dt)}</td><td class="num">${fmt(t.dc)}</td><td style="text-align:center">금 일 소 계</td><td class="num">${fmt(t.cc)}</td><td class="num">${fmt(t.ct)}</td><td class="num">${fmt(t.cc + t.ct)}</td></tr>
      <tr><td colspan="2"></td><td class="num">${fmt(d.closeCash)}</td><td style="text-align:center">금일잔고 / 전일잔고</td><td class="num">${fmt(d.openCash)}</td><td colspan="2"></td></tr>
      <tr class="total"><td colspan="2"></td><td class="num">${fmt(t.dc + d.closeCash)}</td><td style="text-align:center">합 계</td><td class="num">${fmt(t.cc + d.openCash)}</td><td colspan="2"></td></tr></tbody></table>
      <p class="muted">현금 열: 현금(101)이 함께 움직인 거래 · 대체 열: 현금이 없는 거래. 차변 현금 합계 = 출금, 대변 현금 합계 = 입금입니다.</p>`;
  };
  wirePeriod('d-period', load);
  $('#d-today').onclick = () => { $('#d-period .from').value = today(); $('#d-period .to').value = today(); load(today(), today()); };
  $('#d-xls').onclick = () => exportXlsx(`${f.from === f.to ? '일계표' : '월계표'}_${f.from}_${f.to}`, [{ name: f.from === f.to ? '일계표' : '월계표', title: f.from === f.to ? '일 계 표' : '월 계 표', subtitle: `${f.from} ~ ${f.to}`,
    columns: [M('차변계', 'dsum'), M('차변대체', 'd_trans'), M('차변현금', 'd_cash'), T('계정과목', 'name', 20), M('대변현금', 'c_cash'), M('대변대체', 'c_trans'), M('대변계', 'csum')],
    rows: [...d.rows.map((r) => ({ ...r, dsum: r.d_cash + r.d_trans, csum: r.c_cash + r.c_trans })), { name: '전일잔고', c_cash: d.openCash }, { name: '금일잔고', d_cash: d.closeCash, _bold: true, _fill: true }] }]);
  await load();
};

// ================= 매입매출장 =================
PAGES.salesbook = async () => {
  const f = S.memo.salesbook || { from: periodPresets().thisQuarter[1], to: periodPresets().thisQuarter[2], side: '', code: '' };
  const VC = S.meta.vatCodes;
  main.innerHTML = `<h1>매입매출장</h1><p class="sub">매출·매입 거래를 유형별로 조회합니다.</p>
    <div class="card"><div class="toolbar">${periodBar('sb-period', f.from, f.to)}</div>
    <div class="toolbar"><select id="sb-side"><option value="">매출·매입 전체</option><option value="sale" ${f.side === 'sale' ? 'selected' : ''}>매출</option><option value="purchase" ${f.side === 'purchase' ? 'selected' : ''}>매입</option></select>
      <select id="sb-code"><option value="">전체 유형</option>${Object.entries(VC).map(([k, v]) => `<option value="${k}" ${k === f.code ? 'selected' : ''}>${k} ${v.side === 'sale' ? '매출' : '매입'} ${v.name}</option>`).join('')}</select>
      <span class="spacer"></span><button id="sb-xls">엑셀 내보내기</button></div><div class="table-wrap" id="sb-body"></div></div>`;
  let rows;
  const load = async (from, to) => {
    f.from = from || $('#sb-period .from').value; f.to = to || $('#sb-period .to').value; f.side = $('#sb-side').value; f.code = $('#sb-code').value; S.memo.salesbook = f;
    rows = await db('salesBook', f.from, f.to, f.side, f.code);
    const t = rows.reduce((a, e) => ({ n: a.n + 1, s: a.s + e.supply, v: a.v + e.vat }), { n: 0, s: 0, v: 0 });
    $('#sb-body').innerHTML = rows.length ? `<table><thead><tr><th>일자</th><th>유형</th><th>품목·적요</th><th>코드</th><th>거래처</th><th>사업자번호</th><th class="num">공급가액</th><th class="num">부가세</th><th class="num">합계</th><th>전자</th></tr></thead><tbody>
      ${rows.map((e) => `<tr class="click" data-entry="${e.id}"><td>${e.date}</td><td>${e.vat_code ? `${e.vat_code} ${esc(VC[e.vat_code].name)}` : `${e.vat_side === 'sale' ? '매출' : '매입'} ${esc(e.vat_type || '')}`}</td><td>${esc(e.item || e.description)}</td>
        <td class="muted">${esc(e.partner_code || '')}</td><td>${esc(e.partner_name || '')}</td><td>${esc(e.biz_no || '')}</td><td class="num">${fmt(e.supply)}</td><td class="num">${fmt(e.vat)}</td><td class="num">${fmt(e.supply + e.vat)}</td><td>${e.e_invoice ? '전자' : ''}</td></tr>`).join('')}
      <tr class="total"><td colspan="6">합계 ${t.n}건</td><td class="num">${fmt(t.s)}</td><td class="num">${fmt(t.v)}</td><td class="num">${fmt(t.s + t.v)}</td><td></td></tr></tbody></table>` : '<div class="empty">해당 거래가 없습니다.</div>';
    wireEntryRows($('#sb-body'));
  };
  wirePeriod('sb-period', load); $('#sb-side').onchange = () => load(); $('#sb-code').onchange = () => load();
  $('#sb-xls').onclick = () => exportXlsx(`매입매출장_${f.from}_${f.to}`, [{ name: '매입매출장', title: '매 입 매 출 장', subtitle: `${f.from} ~ ${f.to}`,
    columns: [T('일자', 'date', 12), T('유형', 'type', 12), T('품목', 'item', 24), T('거래처코드', 'partner_code', 10), T('거래처', 'partner_name', 22), T('사업자번호', 'biz_no', 15), M('공급가액', 'supply'), M('부가세', 'vat'), M('합계', 'total'), T('전자', 'el', 6)],
    rows: rows.map((e) => ({ ...e, type: e.vat_code ? `${e.vat_code} ${VC[e.vat_code].name}` : `${e.vat_side === 'sale' ? '매출' : '매입'} ${e.vat_type || ''}`, item: e.item || e.description, total: e.supply + e.vat, el: e.e_invoice ? '전자' : '' })) }]);
  await load();
};

// ================= 세금계산서 대조 (홈택스 목록 ↔ 장부) =================
// 화면을 옮기지 않고 확인 체크, 장부 입력, 장부 고치기를 바로 한다
PAGES.taxinv = async () => {
  const TL = window.TaxInvLogic;
  const st = S.memo.taxinv || { filter: '' };
  S.memo.taxinv = st;
  const VC = S.meta.vatCodes;
  main.innerHTML = `<h1>세금계산서 대조</h1><p class="sub">홈택스에서 내려받은 전자(세금)계산서 목록 엑셀을 불러와 장부의 매입매출전표와 맞춰 봅니다.</p>
    <div class="card"><div class="toolbar"><button class="primary" id="tx-open">홈택스 엑셀 불러오기</button>
      <select id="tx-side"><option value="sale">매출 (발급목록)</option><option value="purchase">매입 (수취목록)</option></select>
      <span class="muted" id="tx-file"></span><span class="spacer"></span><button id="tx-xls" disabled>엑셀 내보내기</button></div>
      <p class="muted" style="margin:6px 0 0">홈택스 → 전자(세금)계산서 → 목록조회 → 발급목록(매출) 또는 수취목록(매입) 조회 → 엑셀 내려받기. 계산서(면세) 목록도 됩니다.</p></div>
    <div class="card" id="tx-res"><div class="empty">홈택스 엑셀을 불러오면 결과가 여기에 나옵니다.</div></div>`;
  const bizFmt = (d) => (d && d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : d || '');
  // 확인 체크: 회사 장부에 저장 (승인번호 또는 전표번호 기준)
  const loadChecked = () => { try { return new Set(JSON.parse(S.settings.taxinv_checked || '[]')); } catch { return new Set(); } };
  const checked = loadChecked();
  const ckey = (r) => (r.hx && r.hx.approval ? 'a:' + r.hx.approval : r.book ? 'e:' + r.book.id : `h:${r.hx.date}:${r.hx.supply}:${r.hx.tax}`);
  const saveChecked = async () => { S.settings = await db('saveSettings', { taxinv_checked: JSON.stringify([...checked].slice(-5000)) }); };
  const run = async () => {
    if (!st.hx) return;
    st.side = $('#tx-side').value;
    const per = TL.period(st.hx);
    const book = per ? (await db('salesBook', per.from, per.to, st.side)).filter(TL.isInvoice) : [];
    st.res = TL.reconcile(st.hx, book, st.side); st.per = per;
    show();
  };
  const show = () => {
    const res = st.res || [];
    $('#tx-xls').disabled = !res.length;
    const cnt = (k) => res.filter((r) => r.status === k).length;
    const todo = (r) => r.status !== 'ok' && !checked.has(ckey(r));
    const chips = [['', `전체 ${res.length}`], ['todo', `확인할 것 ${res.filter(todo).length}`],
      ...['ok', 'date', 'amount', 'partner', 'nobook', 'nohometax'].filter((k) => cnt(k)).map((k) => [k, `${TL.STATUS[k]} ${cnt(k)}`])]
      .map(([k, label]) => `<button class="small ${st.filter === k ? 'primary' : ''}" data-fl="${k}">${label}</button>`).join(' ');
    const rows = res.filter((r) => !st.filter || (st.filter === 'todo' ? todo(r) : r.status === st.filter));
    const tot = (f) => res.reduce((a, r) => a + (f(r) || 0), 0);
    const side = st.side === 'sale' ? '매출' : '매입';
    const act = (r, i) => {
      if (r.status === 'nobook') return `<button class="small primary" data-add="${i}">장부에 입력</button>`;
      if (r.status === 'date' || r.status === 'amount') return `<button class="small" data-fix="${i}">홈택스대로 고치기</button>`;
      return '';
    };
    $('#tx-res').innerHTML = `<div class="toolbar"><b>${side} ${st.per ? `${st.per.from} ~ ${st.per.to}` : ''}</b><span class="spacer"></span>${chips}</div>
      <p class="muted">홈택스 ${st.hx.length}건 공급가액 ${fmt(tot((r) => r.hx && r.hx.supply))} · 장부(세금계산서·계산서) ${res.filter((r) => r.book).length}건 공급가액 ${fmt(tot((r) => r.book && r.book.supply))}</p>
      <div class="toolbar" style="background:#f5f7fb;padding:8px 10px;border-radius:8px">체크하면 바로 처리됩니다: <b>장부에 없음</b> → 장부에 입력, <b>날짜·금액 다름</b> → 홈택스대로 고치기, 나머지 → 확인 표시
        <span class="spacer"></span>입력 계정 <select id="tx-acct">${acctOpts()}</select> 결제 <select id="tx-settle">${['2', '1', '4'].map((v) => `<option value="${v}" ${v === dflt().settle ? 'selected' : ''}>${{ 1: '현금', 2: '외상', 4: '카드' }[v]}</option>`).join('')}</select></div>
      <div class="table-wrap"><table><thead><tr style="white-space:nowrap"><th><label title="보이는 줄 전체선택"><input type="checkbox" id="tx-all" ${rows.length && rows.every((r) => r.status === 'ok' || checked.has(ckey(r))) ? 'checked' : ''}> 전체</label></th><th>결과</th><th>작성일자</th><th>거래처</th><th>사업자번호</th><th class="num">공급가액</th><th class="num">세액</th><th>내용</th><th>처리</th><th>장부 전표</th><th>승인번호</th></tr></thead><tbody>
      ${rows.map((r) => {
        const i = res.indexOf(r), h = r.hx, e = r.book, ok = r.status === 'ok', ck = ok || checked.has(ckey(r));
        const nm = h ? (st.side === 'sale' ? h.buyerName : h.supplierName) : e.partner_name;
        const bz = h ? (st.side === 'sale' ? h.buyerBiz : h.supplierBiz) : TL.digits(e.biz_no);
        return `<tr style="white-space:nowrap${ck && !ok ? ';opacity:.55' : ''}"><td><input type="checkbox" data-ck="${i}" ${ck ? 'checked' : ''} ${ok ? 'disabled' : ''} title="확인함"></td>
        <td><span class="${ok ? 'diff-ok' : 'diff-bad'}">${TL.STATUS[r.status]}</span></td><td>${(h || e).date}</td><td>${esc(nm || '')}</td><td>${esc(bizFmt(bz))}</td>
        <td class="num">${fmt((h || e).supply)}</td><td class="num">${fmt(h ? h.tax : e.vat)}</td>
        <td class="memo" style="white-space:normal;min-width:180px">${esc(r.note)}</td><td>${act(r, i)}</td>
        <td>${e ? `<button class="small link" data-entry="${e.id}" title="매입매출전표 화면에서 열기">${e.date.slice(5)} ${e.vat_code ? e.vat_code + ' ' + esc(VC[e.vat_code]?.name || '') : ''}</button>` : ''}</td>
        <td class="muted" style="font-size:12px">${esc(h ? h.approval : '')}</td></tr>`;
      }).join('') || '<tr><td colspan="11" class="empty">해당 건이 없습니다.</td></tr>'}
      </tbody></table></div>
      <p class="muted">체크하면 위 기본값(계정·결제)으로 바로 장부에 입력하거나 고칩니다. 계정을 따로 고르려면 "장부에 입력" 버튼을 누르세요. 확인 표시만 한 건은 체크를 풀 수 있습니다.</p>`;
    $('#tx-acct').onchange = () => safe(async () => { S.settings = await db('saveSettings', { [st.side === 'sale' ? 'taxinv_acct_sale' : 'taxinv_acct_pur']: $('#tx-acct').value }); });
    $('#tx-settle').onchange = () => safe(async () => { S.settings = await db('saveSettings', { taxinv_settle: $('#tx-settle').value }); });
    $('#tx-all').onchange = () => { if ($('#tx-all').checked) processMany(rows.filter((r) => r.status !== 'ok' && !checked.has(ckey(r)))); else safe(async () => { rows.forEach((r) => checked.delete(ckey(r))); await saveChecked(); show(); }); };
    $$('#tx-res [data-fl]').forEach((b) => b.onclick = () => { st.filter = b.dataset.fl; show(); });
    wireEntryRows($('#tx-res'));
    $$('#tx-res [data-ck]').forEach((c) => c.onchange = () => {
      const r = res[Number(c.dataset.ck)];
      if (c.checked) return processMany([r], true);
      safe(async () => { checked.delete(ckey(r)); await saveChecked(); show(); });
    });
    $$('#tx-res [data-add]').forEach((b) => b.onclick = () => addToBook(res[Number(b.dataset.add)]));
    $$('#tx-res [data-fix]').forEach((b) => b.onclick = () => fixBook(res[Number(b.dataset.fix)]));
  };
  const findPartner = async (h, create) => {
    const sale = st.side === 'sale';
    const biz = sale ? h.buyerBiz : h.supplierBiz, name = sale ? h.buyerName : h.supplierName;
    let p = S.partners.find((x) => biz && TL.digits(x.biz_no) === biz) || S.partners.find((x) => name && TL.coName(x.name) === TL.coName(name));
    if (!p && create && name) { const id = await db('savePartner', { name, biz_no: bizFmt(biz) }); await loadRefs(); p = S.partners.find((x) => x.id === id) || null; }
    return p;
  };
  const codeOf = (h) => {
    const sale = st.side === 'sale';
    const exempt = (/계산서/.test(h.kind) && !/세금/.test(h.kind)) || (!h.tax && /면세/.test(h.kind));
    return sale ? (exempt ? '13' : h.tax ? '11' : '12') : (exempt ? '53' : h.tax ? '51' : '52');
  };
  // 체크로 바로 처리할 때 쓰는 기본값 (회사 장부에 기억)
  const dflt = () => ({ acct: st.side === 'sale' ? (S.settings.taxinv_acct_sale || (S.memo.sales || {}).acctSale || '401') : (S.settings.taxinv_acct_pur || (S.memo.sales || {}).acctPur || '146'), settle: S.settings.taxinv_settle || '2' });
  const acctOpts = (sel) => {
    const types = st.side === 'sale' ? ['revenue'] : ['expense', 'asset'];
    const v = sel || dflt().acct;
    return S.accounts.filter((a) => a.active && types.includes(a.type)).map((a) => `<option value="${a.code}" ${a.code === v ? 'selected' : ''}>${a.code} ${esc(a.name)}</option>`).join('');
  };
  const addCore = async (h, acct, settle, item) => {
    if (h.supply < 0) throw new Error('마이너스(수정) 세금계산서는 매입매출전표입력에서 직접 입력하세요.');
    const pp = await findPartner(h, true);
    await db('saveSalesEntry', { date: h.date, vat_code: codeOf(h), item: item ?? h.item, supply: h.supply, vat: h.tax, partner_id: pp ? pp.id : null, e_invoice: true, settle, account_code: acct });
  };
  const fixCore = async (r) => {
    const h = r.hx, e = await db('getEntry', r.book.id);
    if (!e || !e.vat_code) throw new Error('매입매출전표가 아니어서 직접 고쳐야 합니다.');
    if (h.supply < 0) throw new Error('마이너스(수정) 세금계산서는 직접 고치세요.');
    const amtChange = e.supply !== h.supply || e.vat !== h.tax;
    if (amtChange && e.settle === '3') throw new Error('혼합 분개 전표는 금액을 직접 고치세요.');
    const sideOf = VC[e.vat_code].side;
    const al = e.lines.find((l) => !['101', '103', '108', '135', '251', '253', '255'].includes(l.account_code) && (sideOf === 'sale' ? l.credit : l.debit));
    await db('saveSalesEntry', { id: e.id, date: h.date, vat_code: e.vat_code, item: e.item, qty: amtChange ? null : e.qty, price: amtChange ? null : e.price, supply: h.supply, vat: h.tax,
      partner_id: e.partner_id, e_invoice: true, settle: e.settle || '2', account_code: al ? al.account_code : (sideOf === 'sale' ? '401' : '146'),
      lines: e.settle === '3' ? e.lines.map((l) => ({ account_code: l.account_code, debit: l.debit, credit: l.credit, memo: l.memo, partner_id: l.partner_id })) : undefined });
  };
  // 체크(또는 전체선택) → 장부에 없음은 입력, 날짜·금액 다름은 고치기, 나머지는 확인 표시
  const processMany = (list, single) => safe(async () => {
    if (!list.length) return show();
    const acct = $('#tx-acct').value, settle = $('#tx-settle').value;
    const nAdd = list.filter((r) => r.status === 'nobook').length, nFix = list.filter((r) => ['date', 'amount'].includes(r.status)).length;
    if (!single && list.length > 1) {
      const ok = await confirmBox(`선택한 ${list.length}건을 처리할까요?\n\n장부에 입력 ${nAdd}건 (계정 ${acct} ${acctName(acct)}, ${{ 1: '현금', 2: '외상', 4: '카드' }[settle]})\n홈택스대로 고치기 ${nFix}건\n확인 표시 ${list.length - nAdd - nFix}건`, '처리');
      if (!ok) return show();
    }
    const fails = []; let done = 0;
    for (const r of list) {
      try {
        if (r.status === 'nobook') await addCore(r.hx, acct, settle);
        else if (r.status === 'date' || r.status === 'amount') await fixCore(r);
        checked.add(ckey(r)); done++;
      } catch (err) { fails.push(`${(r.hx || r.book).date} ${(r.hx ? (st.side === 'sale' ? r.hx.buyerName : r.hx.supplierName) : r.book.partner_name) || ''}: ${err.message}`); }
    }
    await saveChecked();
    if (fails.length) { openModal(`<h2>${done}건 처리, ${fails.length}건은 못 했습니다</h2><ul>${fails.map((f) => `<li>${esc(f)}</li>`).join('')}</ul><div class="toolbar"><span class="spacer"></span><button class="primary" id="tf-close">닫기</button></div>`); $('#tf-close').onclick = closeModal; }
    else toast(single ? (nAdd ? '장부에 입력했습니다.' : nFix ? '장부를 고쳤습니다.' : '확인 표시했습니다.') : `${done}건 처리했습니다.`);
    await run();
  });
  // 장부에 없음 → 작은 창에서 계정·결제만 고르고 바로 저장
  const addToBook = (r) => safe(async () => {
    const h = r.hx, sale = st.side === 'sale';
    if (h.supply < 0) throw new Error('마이너스(수정) 세금계산서는 매입매출전표입력에서 직접 입력하세요.');
    const p = await findPartner(h, false);
    const code = codeOf(h);
    const opts = acctOpts($('#tx-acct') ? $('#tx-acct').value : '');
    openModal(`<h2>장부에 입력</h2>
      <p class="muted">${h.date} · ${esc(sale ? h.buyerName : h.supplierName)} · 공급가액 ${fmt(h.supply)} · 세액 ${fmt(h.tax)} · 유형 ${code} ${esc(VC[code].name)}</p>
      <div style="display:grid;grid-template-columns:100px 1fr;gap:8px;align-items:center">
        <label>품목</label><input id="ta-item" value="${esc(h.item || '')}">
        <label>${sale ? '매출' : '매입'} 계정</label><select id="ta-acct">${opts}</select>
        <label>결제</label><select id="ta-settle">${['2', '1', '4'].map((v) => `<option value="${v}" ${v === $('#tx-settle').value ? 'selected' : ''}>${{ 1: '현금', 2: `외상 (${sale ? '외상매출금' : '외상매입금'})`, 4: '카드' }[v]}</option>`).join('')}</select>
        <label>거래처</label><div>${p ? esc(p.name) : `${esc(sale ? h.buyerName : h.supplierName)} <span class="muted">(거래처로 새로 등록됩니다)</span>`}</div>
      </div>
      <div class="toolbar" style="margin-top:14px"><span class="spacer"></span><button class="primary" id="ta-save">저장</button><button id="ta-cancel">취소</button></div>`);
    $('#ta-cancel').onclick = closeModal;
    $('#ta-save').onclick = () => safe(async () => {
      const acct = $('#ta-acct').value;
      await addCore(h, acct, $('#ta-settle').value, $('#ta-item').value.trim());
      checked.add(ckey(r)); await saveChecked();
      closeModal(); toast('장부에 입력했습니다.'); await run();
    });
    $('#ta-save').focus();
  });
  const confirmBox = (msg, label = '고치기') => new Promise((resolve) => {
    openModal(`<h2>확인</h2><p style="white-space:pre-line">${esc(msg)}</p><div class="toolbar"><span class="spacer"></span><button class="primary" id="cb-ok">${esc(label)}</button><button id="cb-no">취소</button></div>`);
    $('#cb-ok').onclick = () => { closeModal(); resolve(true); }; $('#cb-no').onclick = () => { closeModal(); resolve(false); }; $('#cb-ok').focus();
  });
  // 날짜·금액 다름 → 장부 전표를 홈택스 값으로 바로 고치기
  const fixBook = (r) => safe(async () => {
    const h = r.hx, e = r.book;
    const what = [e.date !== h.date ? `일자 ${e.date} → ${h.date}` : '', e.supply !== h.supply ? `공급가액 ${fmt(e.supply)} → ${fmt(h.supply)}` : '', e.vat !== h.tax ? `세액 ${fmt(e.vat)} → ${fmt(h.tax)}` : ''].filter(Boolean).join('\n');
    if (!(await confirmBox(`장부 전표를 홈택스 내용대로 고칠까요?\n\n${what}`))) return;
    await fixCore(r); checked.add(ckey(r)); await saveChecked();
    toast('장부를 고쳤습니다.'); await run();
  });
  $('#tx-open').onclick = () => safe(async () => {
    const r = await window.api.openTable();
    if (!r || r.canceled || !r.ok) { if (r && r.error) throw new Error(r.error); return; }
    let hx = null, title = '';
    for (const sh of r.ok.sheets) { hx = TL.parseHometax(sh.rows); if (hx) { title = sh.rows.slice(0, 5).flat().join(' ') + ' ' + r.ok.file; break; } }
    if (!hx) throw new Error('홈택스 전자(세금)계산서 목록 엑셀이 아닙니다. 머리글에 "작성일자", "승인번호", "공급가액"이 있어야 합니다.');
    if (!hx.length) throw new Error('파일에 계산서가 없습니다.');
    st.hx = hx; st.file = r.ok.file; st.filter = '';
    $('#tx-side').value = TL.guessSide(hx, S.settings.biz_no, title);
    $('#tx-file').textContent = `${st.file} · ${hx.length}건`;
    await run();
  });
  $('#tx-side').onchange = run;
  $('#tx-xls').onclick = () => {
    const side = st.side === 'sale' ? '매출' : '매입';
    exportXlsx(`세금계산서대조_${side}_${st.per ? st.per.from.slice(0, 7) : ''}`, [{ name: '대조결과', title: `세금계산서 대조 (${side})`, subtitle: st.per ? `${st.per.from} ~ ${st.per.to}` : '',
      columns: [T('확인', 'ck', 6), T('결과', 'status', 12), T('작성일자', 'date', 12), T('거래처', 'name', 24), T('사업자번호', 'biz', 14), M('홈택스 공급가액', 'hs'), M('홈택스 세액', 'ht'), M('장부 공급가액', 'bs'), M('장부 세액', 'bt'), T('승인번호', 'appr', 28), T('장부일자', 'bd', 12), T('내용', 'note', 50)],
      rows: st.res.map((r) => {
        const h = r.hx, e = r.book;
        return { ck: r.status === 'ok' || checked.has(ckey(r)) ? '✓' : '', status: TL.STATUS[r.status], date: (h || e).date, name: h ? (st.side === 'sale' ? h.buyerName : h.supplierName) : e.partner_name,
          biz: bizFmt(h ? (st.side === 'sale' ? h.buyerBiz : h.supplierBiz) : TL.digits(e.biz_no)),
          hs: h ? h.supply : null, ht: h ? h.tax : null, bs: e ? e.supply : null, bt: e ? e.vat : null, appr: h ? h.approval : '', bd: e ? e.date : '', note: r.note };
      }) }]);
  };
  if (st.side) $('#tx-side').value = st.side;
  if (st.hx) { $('#tx-file').textContent = `${st.file} · ${st.hx.length}건`; await run(); }
};

// ================= 부가세신고서 집계 =================
PAGES.vatreturn = async () => {
  const now = new Date();
  const f = S.memo.vat || { year: now.getFullYear(), idx: Math.floor(now.getMonth() / 3) };
  main.innerHTML = `<h1>부가세신고서 집계</h1><p class="sub">입력한 매입매출 자료를 부가가치세 신고서 주요 항목으로 집계합니다. 신고서 작성 참고용입니다.</p>
    <div class="card"><div class="toolbar"><select id="r-year">${[0, 1, 2, 3].map((i) => now.getFullYear() + 1 - i).map((y) => `<option ${y === f.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <select id="r-per"></select><span class="spacer"></span><button id="r-xls">엑셀 내보내기</button></div><div id="r-body" style="max-width:900px"></div></div>`;
  const fillPer = () => { $('#r-per').innerHTML = vatPeriods(Number($('#r-year').value)).map((p, i) => `<option value="${i}" ${i === f.idx ? 'selected' : ''}>${p[0]}</option>`).join(''); };
  fillPer();
  let r, per, rows;
  const load = async () => {
    f.year = Number($('#r-year').value); f.idx = Number($('#r-per').value); S.memo.vat = f;
    per = vatPeriods(f.year)[f.idx];
    const [ret, acc] = await Promise.all([db('vatReturn', per[1], per[2]), db('vatReport', per[1], per[2])]);
    r = ret;
    const L = (no, name, k, rate) => ({ no, name, s: r[k].supply, rate, v: r[k].vat, cnt: r[k].cnt });
    rows = [
      { h: '과세표준 및 매출세액' },
      L('(1)', '과세 · 세금계산서 발급분', 's_inv', '10/100'),
      L('(3)', '과세 · 신용카드·현금영수증 발행분', 's_card', '10/100'),
      L('(4)', '과세 · 기타(정규영수증 외 매출분)', 's_other', '10/100'),
      L('(5)', '영세율 · 세금계산서 발급분', 's_zero_inv', '0/100'),
      L('(6)', '영세율 · 기타', 's_zero_other', '0/100'),
      { no: '(9)', name: '합계', s: r.salesSupply, v: r.salesVat, total: true },
      { h: '매입세액' },
      L('(10)', '세금계산서 수취분 · 일반매입', 'p_inv'),
      L('(14)', '그 밖의 공제매입세액 (신용카드·현금영수증)', 'p_other'),
      { no: '(15)', name: '합계', s: r.p_inv.supply + r.p_other.supply, v: r.p_inv.vat + r.p_other.vat, total: true },
      L('(16)', '공제받지 못할 매입세액', 'p_nonded'),
      { no: '(17)', name: '차감계 (15)-(16)', s: r.p_inv.supply + r.p_other.supply - r.p_nonded.supply, v: r.purVat, total: true },
      { no: '', name: r.payable >= 0 ? '납부할 세액 (매출세액 - 매입세액)' : '환급받을 세액 (매출세액 - 매입세액)', v: r.payable, big: true },
    ];
    $('#r-body').innerHTML = `<div class="muted" style="margin:6px 0 12px">${per[1]} ~ ${per[2]} · 신고·납부 기한 ${per[3]}</div>
      <table><thead><tr><th style="width:56px"></th><th>구분</th><th class="num">건수</th><th class="num">금액(공급가액)</th><th class="num">세율</th><th class="num">세액</th></tr></thead><tbody>
      ${rows.map((x) => x.h ? `<tr class="grp"><td colspan="6">${x.h}</td></tr>` : `<tr class="${x.big ? 'big' : x.total ? 'total' : ''}"><td class="muted">${x.no}</td><td>${esc(x.name)}</td><td class="num">${x.cnt ?? ''}</td><td class="num">${x.s !== undefined ? fmt(x.s) : ''}</td><td class="num muted">${x.rate || ''}</td><td class="num">${fmtS(x.v)}</td></tr>`).join('')}</tbody></table>
      <div class="grid g2" style="margin-top:16px">
        <div class="info">면세 매출(계산서 등) 공급가액 ${fmt(r.s_exempt.supply)}원 · 면세 매입 ${fmt(r.p_exempt.supply)}원</div>
        <div class="${acc.outputVat === r.salesVat && acc.inputVat === r.purVat ? 'info' : 'note'}">장부 확인: 부가세예수금 ${fmt(acc.outputVat)} / 부가세대급금 ${fmt(acc.inputVat)}
          ${acc.outputVat === r.salesVat && acc.inputVat === r.purVat ? '— 신고서 집계와 일치' : '— 신고서 집계와 다릅니다. 일반전표로 직접 입력한 부가세 계정이 있는지 확인하세요.'}</div></div>
      <p class="muted">예정고지, 신용카드매출전표 발행세액공제, 가산세, 의제매입세액 등은 반영되지 않습니다.</p>`;
  };
  $('#r-year').onchange = () => { fillPer(); load(); }; $('#r-per').onchange = load;
  $('#r-xls').onclick = () => exportXlsx(`부가세신고서집계_${f.year}_${f.idx + 1}`, [{ name: '신고서집계', title: '부가가치세 신고서 주요 항목 집계', subtitle: `${per[0]} ${per[1]} ~ ${per[2]}`,
    columns: [T('번호', 'no', 7), T('구분', 'name', 40), T('건수', 'cnt', 8), M('금액', 's'), T('세율', 'rate', 9), M('세액', 'v')],
    rows: rows.map((x) => x.h ? { name: x.h, _bold: true, _fill: true } : { ...x, s: x.s ?? null, _bold: x.total || x.big }) }]);
  await load();
};

// ================= 전표 조회 =================
PAGES.entries = async () => {
  const f = S.memo.entries || { from: periodPresets().thisYear[1], to: periodPresets().thisYear[2] };
  main.innerHTML = `<h1>전표 조회 (분개장)</h1><p class="sub">행을 누르면 수정할 수 있습니다.</p>
    <div class="card"><div class="toolbar">${periodBar('e-period', f.from, f.to)}</div>
      <div class="toolbar">
        <input id="e-q" placeholder="적요·메모 검색" value="${esc(f.q || '')}">
        <select id="e-acct">${acctOptions(f.account_code, () => true).replace('계정 선택', '전체 계정')}</select>
        <select id="e-partner">${partnerOptions(f.partner_id, '전체 거래처')}</select>
        <select id="e-kind"><option value="">전체 구분</option>${opt(['수입', '지출', '일반', '부가세정리'], f.kind)}</select>
        <span class="spacer"></span><button id="e-xls">엑셀 내보내기</button></div>
      <div id="e-sum" class="muted" style="margin-bottom:8px"></div>
      <div class="table-wrap" id="e-list"></div></div>`;
  let list = [];
  const load = async () => {
    f.from = $('#e-period .from').value; f.to = $('#e-period .to').value; f.q = $('#e-q').value.trim();
    f.account_code = $('#e-acct').value; f.partner_id = $('#e-partner').value ? Number($('#e-partner').value) : ''; f.kind = $('#e-kind').value;
    S.memo.entries = f;
    list = await db('listEntries', f);
    $('#e-list').innerHTML = entriesTable(list); wireEntryRows($('#e-list'));
    $('#e-sum').textContent = `${list.length}건 · 합계 ${fmt(list.reduce((s, e) => s + e.total, 0))}원`;
  };
  wirePeriod('e-period', load);
  let t; $('#e-q').oninput = () => { clearTimeout(t); t = setTimeout(load, 250); };
  ['#e-acct', '#e-partner', '#e-kind'].forEach((s) => $(s).onchange = load);
  $('#e-xls').onclick = () => exportXlsx(`분개장_${f.from}_${f.to}`, [{ name: '분개장', title: '분 개 장', subtitle: `${f.from} ~ ${f.to}`, columns: ENTRY_COLS, rows: entryLineRows(list) }]);
  await load();
};

// ================= 계정별 원장 =================
PAGES.ledger = async (params) => {
  const f = S.memo.ledger || { code: '103', from: periodPresets().thisYear[1], to: periodPresets().thisYear[2] };
  if (params.code) f.code = params.code;
  main.innerHTML = `<h1>계정별 원장</h1><p class="sub">계정 하나의 거래 내역과 잔액 흐름을 봅니다.</p>
    <div class="card"><div class="toolbar"><select id="l-acct">${acctOptions(f.code, () => true, false)}</select>${periodBar('l-period', f.from, f.to)}<span class="spacer"></span><button id="l-xls">엑셀 내보내기</button></div>
    <div class="table-wrap" id="l-body"></div></div>`;
  let data;
  const load = async () => {
    f.code = $('#l-acct').value; f.from = $('#l-period .from').value; f.to = $('#l-period .to').value; S.memo.ledger = f;
    data = await db('ledger', f.code, f.from, f.to);
    $('#l-body').innerHTML = `<table><thead><tr><th>일자</th><th>번호</th><th>적요</th><th>상대계정</th><th>거래처</th><th class="num">차변</th><th class="num">대변</th><th class="num">잔액</th></tr></thead><tbody>
      <tr class="grp"><td colspan="7">전기(기간) 이월</td><td class="num">${fmtS(data.opening)}</td></tr>
      ${data.rows.map((r) => `<tr class="click" data-entry="${r.entry_id}"><td>${r.date}</td><td class="muted">${r.entry_id}</td><td>${esc(r.memo || r.description)}</td><td class="lines-mini">${esc(r.counter || '')}</td><td>${esc(r.partner_name || '')}</td>
        <td class="num">${fmt(r.debit || '')}</td><td class="num">${fmt(r.credit || '')}</td><td class="num">${fmtS(r.balance)}</td></tr>`).join('')}
      <tr class="total"><td colspan="5">합계 / 기말잔액</td><td class="num">${fmt(data.totalDebit)}</td><td class="num">${fmt(data.totalCredit)}</td><td class="num">${fmtS(data.closing)}</td></tr></tbody></table>`;
    wireEntryRows($('#l-body'));
  };
  $('#l-acct').onchange = load; wirePeriod('l-period', load);
  $('#l-xls').onclick = () => exportXlsx(`계정별원장_${data.account.name}_${f.from}_${f.to}`, [{
    name: data.account.name, title: `계정별 원장 - ${data.account.code} ${data.account.name}`, subtitle: `${f.from} ~ ${f.to}`,
    columns: [T('일자', 'date', 12), T('전표번호', 'no', 9), T('적요', 'desc', 30), T('상대계정', 'counter', 20), T('거래처', 'partner', 18), M('차변', 'debit'), M('대변', 'credit'), M('잔액', 'balance')],
    rows: [{ desc: '이월', balance: data.opening, _bold: true },
      ...data.rows.map((r) => ({ date: r.date, no: r.entry_id, desc: r.memo || r.description, counter: r.counter, partner: r.partner_name, debit: r.debit || null, credit: r.credit || null, balance: r.balance })),
      { desc: '합계', debit: data.totalDebit, credit: data.totalCredit, balance: data.closing, _bold: true, _fill: true }],
  }]);
  await load();
};

// ================= 합계잔액시산표 =================
PAGES.trial = async () => {
  const asOf = S.memo.asOf || today();
  main.innerHTML = `<h1>합계잔액시산표</h1><p class="sub">차변 합계와 대변 합계가 일치하는지 확인합니다. 수익·비용은 회계연도 시작일부터 집계합니다.</p>
    <div class="card"><div class="toolbar"><label class="row">기준일 <input type="date" id="t-asof" value="${asOf}"></label><span class="spacer"></span><button id="t-xls">엑셀 내보내기</button></div><div id="t-body"></div></div>`;
  let tb;
  const load = async () => {
    S.memo.asOf = $('#t-asof').value; tb = await db('trialBalance', S.memo.asOf);
    const ok = tb.totals.d === tb.totals.c;
    $('#t-body').innerHTML = `<div class="${ok ? 'info' : 'note'}" style="margin-bottom:10px">${tb.fiscalStart} ~ ${tb.asOf} · ${ok ? '차변·대변 합계가 일치합니다.' : '차변·대변 합계가 일치하지 않습니다.'}</div>
      <table><thead><tr><th class="num">차변 잔액</th><th class="num">차변 합계</th><th style="text-align:center">계정과목</th><th class="num">대변 합계</th><th class="num">대변 잔액</th></tr></thead><tbody>
      ${tb.rows.map((r) => `<tr class="click" data-code="${r.code}"><td class="num">${fmt(r.debitBalance || '')}</td><td class="num">${fmt(r.d || '')}</td><td style="text-align:center">${r.code} ${esc(r.name)}${r.prior_pl ? ' <span class="muted">(전기손익 포함)</span>' : ''}</td><td class="num">${fmt(r.c || '')}</td><td class="num">${fmt(r.creditBalance || '')}</td></tr>`).join('')}
      <tr class="total"><td class="num">${fmt(tb.totals.db)}</td><td class="num">${fmt(tb.totals.d)}</td><td style="text-align:center">합 계</td><td class="num">${fmt(tb.totals.c)}</td><td class="num">${fmt(tb.totals.cb)}</td></tr></tbody></table>`;
    $$('[data-code]', main).forEach((tr) => tr.onclick = () => go('ledger', { code: tr.dataset.code }));
  };
  $('#t-asof').onchange = load;
  $('#t-xls').onclick = () => exportXlsx(`합계잔액시산표_${tb.asOf}`, [{
    name: '합계잔액시산표', title: '합계잔액시산표', subtitle: `${tb.fiscalStart} ~ ${tb.asOf}`,
    columns: [M('차변잔액', 'db'), M('차변합계', 'd'), T('계정코드', 'code', 9), T('계정과목', 'name', 22), M('대변합계', 'c'), M('대변잔액', 'cb')],
    rows: [...tb.rows.map((r) => ({ db: r.debitBalance || null, d: r.d || null, code: r.code, name: r.name, c: r.c || null, cb: r.creditBalance || null })),
      { db: tb.totals.db, d: tb.totals.d, name: '합계', c: tb.totals.c, cb: tb.totals.cb, _bold: true, _fill: true }],
  }]);
  await load();
};

// ================= 손익계산서 =================
function isRows(is) {
  const rows = [];
  const sec = (title, grp, total, roman) => {
    rows.push({ cls: 'grp', name: `${roman}. ${title}`, b: total });
    for (const r of is.groups[grp] || []) rows.push({ cls: 'sub1', name: r.name, code: r.code, a: r.amount });
  };
  sec('매출액', '매출액', is.sales, 'Ⅰ'); sec('매출원가', '매출원가', is.cogs, 'Ⅱ');
  rows.push({ cls: 'big', name: 'Ⅲ. 매출총이익', b: is.gross });
  sec('판매비와관리비', '판매비와관리비', is.sga, 'Ⅳ');
  rows.push({ cls: 'big', name: 'Ⅴ. 영업이익', b: is.op });
  sec('영업외수익', '영업외수익', is.nonOpInc, 'Ⅵ'); sec('영업외비용', '영업외비용', is.nonOpExp, 'Ⅶ');
  rows.push({ cls: 'big', name: 'Ⅷ. 법인세비용차감전순이익', b: is.pretax });
  sec('법인세비용', '법인세비용', is.tax, 'Ⅸ');
  rows.push({ cls: 'big', name: 'Ⅹ. 당기순이익', b: is.net });
  return rows;
}
function statementTable(rows) {
  return `<table class="statement"><thead><tr><th>과목</th><th class="num">금액</th><th class="num">합계</th></tr></thead><tbody>
    ${rows.map((r) => `<tr class="${r.cls || ''} ${r.code ? 'click' : ''}" ${r.code ? `data-code="${r.code}"` : ''}><td>${esc(r.name)}</td><td>${r.a !== undefined ? fmtS(r.a) : ''}</td><td>${r.b !== undefined ? fmtS(r.b) : ''}</td></tr>`).join('')}</tbody></table>`;
}
const stmtCols = [T('과목', 'name', 34), M('금액', 'a', 18), M('합계', 'b', 18)];
const stmtXRows = (rows) => rows.map((r) => ({ name: (r.cls === 'sub1' ? '    ' : '') + r.name, a: r.a ?? null, b: r.b ?? null, _bold: r.cls === 'big' || r.cls === 'total', _fill: r.cls === 'big' }));
PAGES.income = async () => {
  const fyStart = await db('fiscalYearStart', today());
  const f = S.memo.income || { from: fyStart, to: today() };
  main.innerHTML = `<h1>손익계산서</h1><p class="sub">일반기업회계기준 양식 · 계정을 누르면 원장으로 이동합니다.</p>
    <div class="card"><div class="toolbar">${periodBar('i-period', f.from, f.to)}<span class="spacer"></span><button id="i-xls">엑셀 내보내기</button></div><div id="i-body" style="max-width:820px"></div></div>`;
  let rows;
  const load = async (from, to) => {
    f.from = from || f.from; f.to = to || f.to; S.memo.income = f;
    rows = isRows(await db('incomeStatement', f.from, f.to));
    $('#i-body').innerHTML = statementTable(rows);
    $$('[data-code]', $('#i-body')).forEach((tr) => tr.onclick = () => { S.memo.ledger = { code: tr.dataset.code, from: f.from, to: f.to }; go('ledger'); });
  };
  wirePeriod('i-period', load);
  $('#i-xls').onclick = () => exportXlsx(`손익계산서_${f.from}_${f.to}`, [{ name: '손익계산서', title: '손 익 계 산 서', subtitle: `${f.from} ~ ${f.to}`, columns: stmtCols, rows: stmtXRows(rows) }]);
  await load();
};

// ================= 재무상태표 =================
function bsRows(bs) {
  const rows = [];
  const part = (title, data, groups) => {
    rows.push({ cls: 'big', name: title, b: data.total });
    for (const g of groups) {
      const list = data.groups[g] || [];
      const extra = g === '이익잉여금' && data.netIncome !== undefined;
      if (!list.length && !extra) continue;
      const sum = list.reduce((s, r) => s + r.amount, 0) + (extra ? data.netIncome : 0);
      rows.push({ cls: 'grp', name: g, b: sum });
      for (const r of list) rows.push({ cls: 'sub1', name: r.name + (r.prior_pl ? ' (전기까지 손익 포함)' : ''), code: r.code, a: r.amount });
      if (extra) rows.push({ cls: 'sub1', name: '당기순이익', a: data.netIncome });
    }
  };
  part('자산총계', bs.assets, ['유동자산', '비유동자산']);
  part('부채총계', bs.liabilities, ['유동부채', '비유동부채']);
  if (!bs.equity.groups['이익잉여금']) bs.equity.groups['이익잉여금'] = [];
  part('자본총계', bs.equity, ['자본금', '자본잉여금', '자본조정', '이익잉여금']);
  rows.push({ cls: 'total', name: '부채와 자본 총계', b: bs.liabilities.total + bs.equity.total });
  return rows;
}
PAGES.balance = async () => {
  const asOf = S.memo.asOf || today();
  main.innerHTML = `<h1>재무상태표</h1><p class="sub">기준일 현재 자산·부채·자본 · 당기순이익은 이익잉여금에 포함해 표시합니다.</p>
    <div class="card"><div class="toolbar"><label class="row">기준일 <input type="date" id="b-asof" value="${asOf}"></label><span class="spacer"></span><button id="b-xls">엑셀 내보내기</button></div><div id="b-body" style="max-width:820px"></div></div>`;
  let rows, bs;
  const load = async () => {
    S.memo.asOf = $('#b-asof').value; bs = await db('balanceSheet', S.memo.asOf); rows = bsRows(bs);
    $('#b-body').innerHTML = `<div class="${bs.balanced ? 'info' : 'note'}" style="margin-bottom:10px">${bs.balanced ? '자산총계 = 부채 + 자본총계' : '자산과 부채+자본이 일치하지 않습니다. 계정 설정을 확인하세요.'}</div>` + statementTable(rows);
    $$('[data-code]', $('#b-body')).forEach((tr) => tr.onclick = () => go('ledger', { code: tr.dataset.code }));
  };
  $('#b-asof').onchange = load;
  $('#b-xls').onclick = () => exportXlsx(`재무상태표_${bs.asOf}`, [{ name: '재무상태표', title: '재 무 상 태 표', subtitle: `${bs.asOf} 현재`, columns: stmtCols, rows: stmtXRows(rows) }]);
  await load();
};

// ================= 통계 =================
PAGES.stats = async () => {
  const f = S.memo.stats || { from: periodPresets().thisYear[1], to: periodPresets().thisYear[2] };
  main.innerHTML = `<h1>통계</h1><p class="sub">기간별 수익·비용 흐름과 계정과목(카테고리)·거래처별 비중입니다. 막대에 마우스를 올리면 상세가 보입니다.</p>
    <div class="card"><div class="toolbar">${periodBar('s-period', f.from, f.to)}<span class="spacer"></span><button id="s-xls">엑셀 내보내기</button></div></div>
    <div id="s-body"></div>`;
  let d;
  const load = async (from, to) => {
    f.from = from || f.from; f.to = to || f.to; S.memo.stats = f;
    const [monthly, rev, exp, partners] = await Promise.all([db('monthlySummary', f.from, f.to), db('byAccount', 'revenue', f.from, f.to), db('byAccount', 'expense', f.from, f.to), db('byPartner', f.from, f.to)]);
    d = { monthly, rev, exp, partners };
    const tr = rev.reduce((s, r) => s + r.amount, 0), te = exp.reduce((s, r) => s + r.amount, 0);
    $('#s-body').innerHTML = `
      <div class="grid g3"><div class="card kpi"><div class="label">수익 합계</div><div class="value">${fmt(tr)}</div></div>
        <div class="card kpi"><div class="label">비용 합계</div><div class="value">${fmt(te)}</div></div>
        <div class="card kpi"><div class="label">손익</div><div class="value ${tr - te < 0 ? 'neg' : ''}">${fmt(tr - te)}</div><div class="hint">${tr ? `이익률 ${(((tr - te) / tr) * 100).toFixed(1)}%` : ''}</div></div></div>
      <div class="card"><h2>월별 수익·비용</h2>${monthlyChart(monthly)}
        <table style="margin-top:12px"><thead><tr><th>월</th><th class="num">수익</th><th class="num">비용</th><th class="num">손익</th></tr></thead><tbody>
        ${monthly.map((m) => `<tr><td>${m.month}</td><td class="num">${fmt(m.revenue)}</td><td class="num">${fmt(m.expense)}</td><td class="num">${fmtS(m.revenue - m.expense)}</td></tr>`).join('')}</tbody></table></div>
      <div class="grid g2">
        <div class="card"><h2>비용 계정별</h2>${hbars(exp, 'var(--exp)')}</div>
        <div class="card"><h2>수익 계정별</h2>${hbars(rev, 'var(--rev)')}</div></div>
      <div class="card"><h2>거래처별</h2>${partners.length ? `<table><thead><tr><th>거래처</th><th class="num">수익(매출)</th><th class="num">비용(매입)</th></tr></thead><tbody>
        ${partners.map((p) => `<tr><td>${esc(p.name)}</td><td class="num">${fmt(p.revenue)}</td><td class="num">${fmt(p.expense)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">거래처가 지정된 전표가 없습니다.</div>'}</div>`;
  };
  wirePeriod('s-period', load);
  $('#s-xls').onclick = () => exportXlsx(`통계_${f.from}_${f.to}`, [
    { name: '월별', title: '월별 수익·비용', subtitle: `${f.from} ~ ${f.to}`, columns: [T('월', 'month', 10), M('수익', 'revenue'), M('비용', 'expense'), M('손익', 'net')], rows: d.monthly.map((m) => ({ ...m, net: m.revenue - m.expense })) },
    { name: '비용계정별', title: '비용 계정별', subtitle: `${f.from} ~ ${f.to}`, columns: [T('코드', 'code', 8), T('계정과목', 'name', 20), T('구분', 'grp', 16), T('건수', 'cnt', 8), M('금액', 'amount')], rows: d.exp },
    { name: '수익계정별', title: '수익 계정별', subtitle: `${f.from} ~ ${f.to}`, columns: [T('코드', 'code', 8), T('계정과목', 'name', 20), T('구분', 'grp', 16), T('건수', 'cnt', 8), M('금액', 'amount')], rows: d.rev },
    { name: '거래처별', title: '거래처별', subtitle: `${f.from} ~ ${f.to}`, columns: [T('거래처', 'name', 26), M('수익(매출)', 'revenue'), M('비용(매입)', 'expense')], rows: d.partners },
  ]);
  await load();
};

// ================= 부가세 =================
function vatPeriods(y) {
  return [
    ['1기 예정 (1~3월)', `${y}-01-01`, `${y}-03-31`, `${y}-04-25`], ['1기 확정 (4~6월)', `${y}-04-01`, `${y}-06-30`, `${y}-07-25`],
    ['2기 예정 (7~9월)', `${y}-07-01`, `${y}-09-30`, `${y}-10-25`], ['2기 확정 (10~12월)', `${y}-10-01`, `${y}-12-31`, `${y + 1}-01-25`],
    ['1기 전체 (1~6월)', `${y}-01-01`, `${y}-06-30`, `${y}-07-25`], ['2기 전체 (7~12월)', `${y}-07-01`, `${y}-12-31`, `${y + 1}-01-25`],
  ];
}
PAGES.vat = async () => {
  const now = new Date();
  const f = S.memo.vat || { year: now.getFullYear(), idx: Math.floor(now.getMonth() / 3) };
  main.innerHTML = `<h1>세금계산서합계표·부가세 정리</h1><p class="sub">과세유형·증빙별 집계와 거래처별 세금계산서 합계, 부가세 정리분개를 다룹니다. 신고서 작성 참고용이며, 실제 신고는 홈택스에서 하세요.</p>
    <div class="card"><div class="toolbar">
      <select id="v-year">${[0, 1, 2, 3].map((i) => now.getFullYear() + 1 - i).map((y) => `<option ${y === f.year ? 'selected' : ''}>${y}</option>`).join('')}</select>
      <select id="v-per"></select><span class="spacer"></span><button id="v-settle">부가세 정리분개 생성</button><button id="v-xls">엑셀 내보내기</button></div>
      <div id="v-body"></div></div>`;
  const fillPer = () => { $('#v-per').innerHTML = vatPeriods(Number($('#v-year').value)).map((p, i) => `<option value="${i}" ${i === f.idx ? 'selected' : ''}>${p[0]}</option>`).join(''); };
  fillPer();
  let r, per;
  const sideTable = (list, title) => {
    const tot = list.reduce((a, x) => ({ cnt: a.cnt + x.cnt, supply: a.supply + x.supply, vat: a.vat + x.vat }), { cnt: 0, supply: 0, vat: 0 });
    return `<h2>${title}</h2>${list.length ? `<table><thead><tr><th>과세구분</th><th>증빙</th><th class="num">건수</th><th class="num">공급가액</th><th class="num">세액</th></tr></thead><tbody>
      ${list.map((x) => `<tr><td>${esc(x.vat_type)}</td><td>${esc(x.evidence)}</td><td class="num">${x.cnt}</td><td class="num">${fmt(x.supply)}</td><td class="num">${fmt(x.vat)}</td></tr>`).join('')}
      <tr class="total"><td colspan="2">합계</td><td class="num">${tot.cnt}</td><td class="num">${fmt(tot.supply)}</td><td class="num">${fmt(tot.vat)}</td></tr></tbody></table>` : '<div class="empty">해당 거래가 없습니다.</div>'}`;
  };
  const invTable = (list, title) => `<h2>${title}</h2>${list.length ? `<table><thead><tr><th>거래처</th><th>사업자번호</th><th class="num">매수</th><th class="num">공급가액</th><th class="num">세액</th></tr></thead><tbody>
    ${list.map((x) => `<tr><td>${esc(x.name)}</td><td>${esc(x.biz_no || '')}</td><td class="num">${x.cnt}</td><td class="num">${fmt(x.supply)}</td><td class="num">${fmt(x.vat)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">세금계산서 거래가 없습니다.</div>'}`;
  const load = async () => {
    f.year = Number($('#v-year').value); f.idx = Number($('#v-per').value); S.memo.vat = f;
    per = vatPeriods(f.year)[f.idx];
    r = await db('vatReport', per[1], per[2]);
    $('#v-body').innerHTML = `
      <div class="muted" style="margin:6px 0 14px">${per[1]} ~ ${per[2]} · 신고·납부 기한 ${per[3]}${r.settledEntryId ? ` · <b>정리분개 완료 (전표 #${r.settledEntryId})</b>` : ''}</div>
      <div class="grid g3">
        <div class="card kpi"><div class="label">매출세액 (부가세예수금)</div><div class="value">${fmt(r.outputVat)}</div></div>
        <div class="card kpi"><div class="label">매입세액 (부가세대급금)</div><div class="value">${fmt(r.inputVat)}</div></div>
        <div class="card kpi"><div class="label">${r.payable >= 0 ? '납부할 세액' : '환급받을 세액'}</div><div class="value ${r.payable < 0 ? 'pos' : ''}">${fmt(Math.abs(r.payable))}</div><div class="hint">가산세·공제(신용카드 발행세액공제 등) 반영 전</div></div></div>
      <div class="grid g2"><div>${sideTable(r.sales, '매출')}</div><div>${sideTable(r.purchases, '매입')}</div></div>
      <div class="grid g2" style="margin-top:18px"><div>${invTable(r.salesInvoices, '매출처별 세금계산서 합계')}</div><div>${invTable(r.purchaseInvoices, '매입처별 세금계산서 합계')}</div></div>
      <div class="note" style="margin-top:16px">불공제 매입(기업업무추진비, 비영업용 승용차 등)은 매입세액에 포함되지 않고 비용으로 처리됩니다. 정리분개를 생성하면 기간 말일에 부가세예수금·대급금을 상계하고 차액을 미지급세금(또는 환급 시 미수금)으로 대체합니다.</div>`;
  };
  $('#v-year').onchange = () => { fillPer(); load(); };
  $('#v-per').onchange = load;
  $('#v-settle').onclick = () => safe(async () => { const id = await db('createVatSettlement', per[1], per[2]); toast(`정리분개 전표 #${id}를 만들었습니다.`); load(); });
  $('#v-xls').onclick = () => {
    const sc = [T('과세구분', 'vat_type', 10), T('증빙', 'evidence', 12), T('건수', 'cnt', 8), M('공급가액', 'supply'), M('세액', 'vat')];
    const ic = [T('거래처', 'name', 26), T('사업자번호', 'biz_no', 16), T('매수', 'cnt', 8), M('공급가액', 'supply'), M('세액', 'vat')];
    const sub = `${per[0]} ${per[1]} ~ ${per[2]}`;
    exportXlsx(`부가세_${f.year}_${per[0].split(' ')[0]}${per[0].split(' ')[1]}`, [
      { name: '요약', title: '부가가치세 집계', subtitle: sub, columns: [T('구분', 'k', 26), M('금액', 'v', 18)], rows: [{ k: '매출세액', v: r.outputVat }, { k: '매입세액', v: r.inputVat }, { k: r.payable >= 0 ? '납부할 세액' : '환급받을 세액', v: Math.abs(r.payable), _bold: true }] },
      { name: '매출', title: '매출 집계', subtitle: sub, columns: sc, rows: r.sales }, { name: '매입', title: '매입 집계', subtitle: sub, columns: sc, rows: r.purchases },
      { name: '매출처별 세금계산서', title: '매출처별 세금계산서 합계표', subtitle: sub, columns: ic, rows: r.salesInvoices },
      { name: '매입처별 세금계산서', title: '매입처별 세금계산서 합계표', subtitle: sub, columns: ic, rows: r.purchaseInvoices },
    ]);
  };
  await load();
};

// ================= 거래처 =================
function partnerForm(p, onSaved) {
  openModal(`<h2>${p.id ? '거래처 수정' : '새 거래처'}</h2>
    <div class="form-grid" style="grid-template-columns:1fr 1fr">
      <label class="f">거래처명 *<input id="p-name" value="${esc(p.name || '')}"></label>
      <label class="f">거래처 코드<input id="p-code" value="${esc(p.code || '')}" placeholder="비워두면 자동 부여"></label>
      <label class="f">사업자등록번호<input id="p-biz" value="${esc(p.biz_no || '')}" placeholder="000-00-00000"></label>
      <label class="f">대표자<input id="p-ceo" value="${esc(p.ceo || '')}"></label>
      <label class="f">구분<select id="p-kind">${opt(['공통', '매출처', '매입처'], p.kind || '공통')}</select></label>
      <label class="f">연락처<input id="p-phone" value="${esc(p.phone || '')}"></label>
      <label class="f">이메일<input id="p-email" value="${esc(p.email || '')}"></label>
      <label class="f">결제 기한(일)<input id="p-terms" type="number" min="0" value="${p.terms_days ?? ''}" placeholder="비우면 30일"></label>
      <label class="f span2" style="grid-column:span 2">주소<input id="p-addr" value="${esc(p.address || '')}"></label>
      <label class="f span2" style="grid-column:span 2">메모<input id="p-memo" value="${esc(p.memo || '')}"></label></div>
    <div class="toolbar" style="margin-top:16px">${p.id ? '<button class="danger" id="p-del">삭제</button>' : ''}<span class="spacer"></span><button id="p-cancel">취소</button><button class="primary" id="p-save">저장</button></div>`);
  $('#p-name').focus();
  $('#p-biz').onblur = () => { const d = $('#p-biz').value.replace(/\D/g, ''); if (d.length === 10) $('#p-biz').value = `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`; };
  $('#p-cancel').onclick = closeModal;
  $('#p-save').onclick = () => safe(async () => {
    const biz = $('#p-biz').value.trim();
    if (biz && !validBizNo(biz)) throw new Error('사업자등록번호가 올바르지 않습니다. (검증번호 불일치)');
    const id = await db('savePartner', { id: p.id, code: $('#p-code').value.trim(), name: $('#p-name').value.trim(), biz_no: biz, ceo: $('#p-ceo').value.trim(), kind: $('#p-kind').value,
      phone: $('#p-phone').value.trim(), email: $('#p-email').value.trim(), address: $('#p-addr').value.trim(), memo: $('#p-memo').value.trim(), terms_days: $('#p-terms').value.trim() });
    closeModal(); toast('저장했습니다.'); await loadRefs(); onSaved && onSaved(id);
  });
  if (p.id) $('#p-del').onclick = () => safe(async () => { await db('deletePartner', p.id); closeModal(); toast('삭제했습니다.'); await loadRefs(); onSaved && onSaved(); });
}
function validBizNo(s) {
  const d = s.replace(/\D/g, '');
  if (d.length !== 10) return false;
  const k = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(d[i]) * k[i];
  sum += Math.floor((Number(d[8]) * 5) / 10);
  return (10 - (sum % 10)) % 10 === Number(d[9]);
}
PAGES.partners = async () => {
  await loadRefs();
  main.innerHTML = `<h1>거래처 관리</h1><p class="sub">매출처·매입처 정보를 관리합니다. 전표에 거래처를 지정하면 거래처별 통계와 세금계산서 합계표에 반영됩니다.</p>
    <div class="card"><div class="toolbar"><input id="p-q" placeholder="거래처명·사업자번호 검색"><span class="spacer"></span><button id="p-xls">엑셀 내보내기</button><button class="primary" id="p-new">+ 새 거래처</button></div>
    <div class="table-wrap" id="p-list"></div></div>`;
  const render = () => {
    const q = $('#p-q').value.trim();
    const list = S.partners.filter((p) => !q || p.name.includes(q) || (p.biz_no || '').includes(q) || (p.code || '').includes(q));
    $('#p-list').innerHTML = list.length ? `<table><thead><tr><th>코드</th><th>거래처명</th><th>사업자번호</th><th>대표자</th><th>구분</th><th>연락처</th><th>이메일</th><th class="num">전표</th></tr></thead><tbody>
      ${list.map((p) => `<tr class="click" data-id="${p.id}"><td class="muted">${esc(p.code)}</td><td>${esc(p.name)}</td><td>${esc(p.biz_no)}</td><td>${esc(p.ceo)}</td><td>${esc(p.kind)}</td><td>${esc(p.phone)}</td><td>${esc(p.email)}</td><td class="num">${p.used}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">등록된 거래처가 없습니다.</div>';
    $$('[data-id]', $('#p-list')).forEach((tr) => tr.onclick = () => partnerForm(S.partners.find((p) => p.id === Number(tr.dataset.id)), () => go('partners')));
  };
  $('#p-q').oninput = render;
  $('#p-new').onclick = () => partnerForm({}, () => go('partners'));
  $('#p-xls').onclick = () => exportXlsx('거래처목록', [{ name: '거래처', title: '거래처 목록', columns: [T('코드', 'code', 9), T('거래처명', 'name', 24), T('사업자번호', 'biz_no', 16), T('대표자', 'ceo', 12), T('구분', 'kind', 9), T('연락처', 'phone', 16), T('이메일', 'email', 24), T('주소', 'address', 36), T('메모', 'memo', 24)], rows: S.partners }]);
  render();
};

// ================= 계정과목 =================
PAGES.accounts = async () => {
  await loadRefs();
  main.innerHTML = `<h1>계정과목</h1><p class="sub">일반기업회계기준(K-GAAP) 기본 계정이 등록되어 있습니다. 필요한 계정을 추가하거나 이름을 바꿀 수 있습니다.</p>
    <div class="card"><div class="toolbar"><select id="a-type"><option value="">전체</option>${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
      <span class="spacer"></span><button class="primary" id="a-new">+ 계정 추가</button></div><div class="table-wrap" id="a-list"></div></div>`;
  const render = () => {
    const t = $('#a-type').value;
    const list = S.accounts.filter((a) => !t || a.type === t);
    $('#a-list').innerHTML = `<table><thead><tr><th>코드</th><th>계정명</th><th>구분</th><th>그룹</th><th>정상잔액</th><th class="num">사용</th><th>상태</th></tr></thead><tbody>
      ${list.map((a) => `<tr class="click" data-code="${a.code}"><td>${a.code}</td><td>${esc(a.name)}</td><td>${TYPE_LABEL[a.type]}</td><td>${esc(a.grp)}</td><td>${a.normal === 'D' ? '차변' : '대변'}</td><td class="num">${a.used}</td><td>${a.active ? '' : '<span class="tag">사용 안 함</span>'}</td></tr>`).join('')}</tbody></table>`;
    $$('[data-code]', $('#a-list')).forEach((tr) => tr.onclick = () => accountForm(S.accounts.find((a) => a.code === tr.dataset.code)));
  };
  $('#a-type').onchange = render;
  $('#a-new').onclick = () => accountForm({});
  render();
};
async function accountForm(a) {
  const meta = S.meta;
  const isNew = !a.code;
  openModal(`<h2>${isNew ? '계정 추가' : '계정 수정'}</h2>
    <div class="form-grid" style="grid-template-columns:1fr 1fr">
      <label class="f">계정코드<input id="a-code" value="${esc(a.code || '')}" ${isNew ? '' : 'disabled'} placeholder="예: 849"></label>
      <label class="f">계정명<input id="a-name" value="${esc(a.name || '')}"></label>
      <label class="f">구분<select id="a-t" ${a.is_system ? 'disabled' : ''}>${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${k === a.type ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
      <label class="f">그룹<select id="a-g"></select></label>
      <label class="f">정상잔액<select id="a-n" ${a.is_system ? 'disabled' : ''}><option value="">자동</option><option value="D" ${a.normal === 'D' ? 'selected' : ''}>차변</option><option value="C" ${a.normal === 'C' ? 'selected' : ''}>대변 (차감계정 등)</option></select></label>
      <label class="f">상태<select id="a-act"><option value="1">사용</option><option value="0" ${a.active === 0 ? 'selected' : ''}>사용 안 함</option></select></label></div>
    <p class="muted">코드 체계: 1xx 자산, 2xx 부채, 3xx 자본, 4xx 매출, 5xx~8xx 원가·판관비, 9xx 영업외손익.</p>
    <div class="toolbar">${!isNew && !a.is_system && !a.used ? '<button class="danger" id="a-del">삭제</button>' : ''}<span class="spacer"></span><button id="a-cancel">취소</button><button class="primary" id="a-save">저장</button></div>`);
  const fillG = () => { $('#a-g').innerHTML = (meta.groups[$('#a-t').value] || []).map((g) => `<option ${g === a.grp ? 'selected' : ''}>${g}</option>`).join(''); };
  fillG(); $('#a-t').onchange = fillG;
  $('#a-cancel').onclick = closeModal;
  $('#a-save').onclick = () => safe(async () => {
    await db('saveAccount', { code: $('#a-code').value.trim(), name: $('#a-name').value.trim(), type: $('#a-t').value, grp: $('#a-g').value, normal: $('#a-n').value || undefined, active: Number($('#a-act').value) });
    closeModal(); toast('저장했습니다.'); go('accounts');
  });
  if ($('#a-del')) $('#a-del').onclick = () => safe(async () => { await db('deleteAccount', a.code); closeModal(); toast('삭제했습니다.'); go('accounts'); });
}

// ================= 설정 =================
PAGES.settings = async () => {
  const s = S.settings;
  main.innerHTML = `<h1>회사정보·백업</h1><p class="sub">회사정보는 엑셀 보고서 머리글에 표시됩니다.</p>
    <div class="card"><h2>회사정보</h2><div class="form-grid">
      <label class="f span2">법인명<input id="s-name" value="${esc(s.company_name)}" placeholder="(주)○○○"></label>
      <label class="f">사업자등록번호<input id="s-biz" value="${esc(s.biz_no)}"></label>
      <label class="f">대표자<input id="s-ceo" value="${esc(s.ceo)}"></label>
      <label class="f span2">주소<input id="s-addr" value="${esc(s.address)}"></label>
      <label class="f">회계연도 시작 월<select id="s-fy">${Array.from({ length: 12 }, (_, i) => `<option value="${i + 1}" ${String(i + 1) === String(s.fiscal_start_month) ? 'selected' : ''}>${i + 1}월</option>`).join('')}</select></label>
      </div>
      <div class="toolbar" style="margin-top:14px;align-items:center"><div id="s-seal-box" style="width:72px;height:72px;border:1px dashed #cfd4dc;border-radius:8px;display:flex;align-items:center;justify-content:center;color:#999;font-size:11px;background:#fff"></div>
        <div><b>회사 도장</b><div class="muted" style="font-size:12px">급여명세서의 "(인)" 자리에 찍힙니다. 흰 배경은 자동으로 투명하게 바뀝니다.</div>
        <div class="toolbar" style="margin:6px 0 0"><button id="s-seal">도장 이미지 등록</button><button id="s-seal-del">삭제</button><label><input type="checkbox" id="s-seal-on"> 급여명세서에 찍기</label></div></div>
        <span class="spacer"></span><button class="primary" id="s-save">저장</button></div></div>
    <div class="card"><h2>여러 회사 관리</h2><p>회사마다 장부 파일이 따로 저장됩니다. 왼쪽 위 회사 이름을 눌러도 회사를 바꿀 수 있습니다.</p>
      <div class="toolbar"><button class="primary" id="s-company">회사 전환·추가</button></div></div>
    <div class="card"><h2>장부 저장 위치 (여러 PC에서 함께 쓰기)</h2>
      <p>여러 PC에서 같은 장부를 쓰려면, 늘 켜져 있는 PC의 공유 폴더(예: <code>\\사무실PC\장부</code>)나 NAS 폴더를 지정하세요. 처음 지정하는 PC의 장부가 그 폴더로 복사되고, 다른 PC에서 같은 폴더를 지정하면 그 장부를 함께 씁니다.</p>
      <div class="toolbar"><input id="loc-path" placeholder="\\PC이름\장부" style="flex:1"><button id="loc-browse">찾아보기</button><button class="primary" id="loc-apply">이 폴더 사용</button></div>
      <p class="muted" id="loc-now"></p>
      <div class="toolbar"><button id="loc-local" style="display:none">이 PC 기본 위치로 되돌리기</button></div></div>
    <div class="card"><h2>자동 백업 폴더</h2>
      <p>USB·외장 하드·NAS나 OneDrive·구글 드라이브·네이버 MYBOX 폴더를 지정하면, 모든 회사의 장부를 그 폴더에 자동으로 저장합니다. PC가 고장 나도 장부를 살릴 수 있습니다.</p>
      <div class="toolbar"><input id="bk-folder" readonly placeholder="지정된 폴더 없음" style="flex:1"><button class="primary" id="bk-choose">폴더 지정</button></div>
      <div class="toolbar"><label><input type="checkbox" id="bk-daily"> 켤 때 하루 한 번</label><label><input type="checkbox" id="bk-exit"> 끌 때마다</label>
        <label class="row">회사마다 최근 <input type="number" id="bk-keep" min="1" max="365" style="width:70px"> 개 보관</label>
        <span class="spacer"></span><button id="bk-now">지금 백업</button><button id="bk-open">백업 폴더 열기</button></div>
      <p id="bk-last" class="muted"></p></div>
    <div class="card"><h2>백업·복원</h2>
      <p>지정 폴더와 별개로, 프로그램을 켤 때마다 하루 한 번 이 PC의 데이터 폴더(backups)에도 자동 백업이 만들어지고 최근 30개가 보관됩니다. 백업 파일을 원하는 곳에 따로 저장하거나, 백업 파일로 되돌릴 수 있습니다.</p>
      <div class="toolbar"><button class="primary" id="s-backup">지금 백업 파일 저장</button><button id="s-restore">백업에서 복원</button><button id="s-folder">데이터 폴더 열기</button></div>
      <p class="muted">데이터 파일: ${esc(S.meta.dbPath)}</p></div>
    <div class="card"><h2>프로그램 업데이트</h2><p>현재 버전 ${esc(S.meta.version)}. 프로그램을 켤 때마다 새 버전을 확인하고 자동으로 받아 둡니다.</p>
      <div class="toolbar"><button id="s-upd">지금 업데이트 확인</button><button class="primary" id="s-upd-go" style="display:none">재시작하고 업데이트</button><span id="s-upd-msg" class="muted"></span></div></div>
    <div class="card"><h2>전체 장부 엑셀 내보내기</h2><p>올해 분개장, 시산표, 손익계산서, 재무상태표, 거래처를 한 파일로 저장합니다.</p><button id="s-all">전체 내보내기</button></div>`;
  $('#s-save').onclick = () => safe(async () => {
    const biz = $('#s-biz').value.trim();
    if (biz && !validBizNo(biz)) throw new Error('사업자등록번호가 올바르지 않습니다.');
    S.settings = await db('saveSettings', { company_name: $('#s-name').value.trim(), biz_no: biz, ceo: $('#s-ceo').value.trim(), address: $('#s-addr').value.trim(), fiscal_start_month: $('#s-fy').value });
    $('#company-label').textContent = S.settings.company_name || '복식부기'; toast('저장했습니다.');
  });
  $('#s-backup').onclick = async () => { const r = await window.api.backup(); if (r.ok) toast('백업했습니다: ' + r.ok); };
  $('#s-restore').onclick = async () => { const r = await window.api.restore(); if (r.error) toast(r.error, true); else if (r.ok) { await loadRefs(); toast('복원했습니다.'); go('dashboard'); } };
  $('#s-folder').onclick = async () => { const r = await window.api.openDataFolder(); if (r && r.error) toast(r.error, true); };
  $('#s-company').onclick = companySwitcher;
  const sealShow = () => {
    const img = S.settings.seal_image;
    $('#s-seal-box').innerHTML = img ? `<img src="${esc(img)}" style="max-width:66px;max-height:66px">` : '없음';
    $('#s-seal-del').disabled = !img; $('#s-seal-on').disabled = !img;
    $('#s-seal-on').checked = !!img && S.settings.seal_on_payslip !== '0';
  };
  sealShow();
  $('#s-seal').onclick = () => safe(async () => { const r = await window.api.chooseSeal(); if (r.canceled) return; if (r.error) throw new Error(r.error); S.settings = r.ok; sealShow(); toast('도장을 등록했습니다.'); });
  $('#s-seal-del').onclick = () => safe(async () => { const r = await window.api.clearSeal(); S.settings = r.ok; sealShow(); toast('도장을 삭제했습니다.'); });
  $('#s-seal-on').onchange = () => safe(async () => { S.settings = await db('saveSettings', { seal_on_payslip: $('#s-seal-on').checked ? '1' : '0' }); });
  const locShow = async () => {
    const l = await window.api.location();
    $('#loc-now').innerHTML = l.shared ? `지금 장부 폴더: <b>${esc(l.dataDir)}</b> (공유 폴더). 다른 PC에서 저장한 내용은 화면을 옮기거나 저장할 때 자동으로 반영됩니다. 이 폴더가 있는 PC가 꺼져 있으면 장부를 열 수 없습니다.`
      : `지금 장부 폴더: ${esc(l.dataDir)} (이 PC 기본 위치)`;
    $('#loc-local').style.display = l.shared ? '' : 'none';
  };
  locShow();
  const locApply = (dir) => safe(async () => {
    const r = await window.api.setLocation(dir);
    if (r.canceled) return;
    if (r.error) throw new Error(r.error);
    S.memo = {}; S.meta = await window.api.meta(); await loadRefs();
    toast('장부 폴더를 바꿨습니다.'); go('settings');
  });
  $('#loc-browse').onclick = async () => { const r = await window.api.browseLocation(); if (r.ok) $('#loc-path').value = r.ok; };
  $('#loc-apply').onclick = () => { const v = $('#loc-path').value.trim(); if (!v) return toast('폴더를 입력하거나 찾아보기로 고르세요.', true); locApply(v); };
  $('#loc-local').onclick = () => locApply('');
  const bkShow = (c) => {
    $('#bk-folder').value = c.folder || ''; $('#bk-daily').checked = !!c.daily; $('#bk-exit').checked = !!c.onExit; $('#bk-keep').value = c.keep || 30;
    $('#bk-now').disabled = !c.folder;
    const l = c.last;
    $('#bk-last').innerHTML = !c.folder ? '폴더를 지정하면 바로 첫 백업을 합니다.' : !l ? '아직 백업하지 않았습니다.'
      : `마지막 백업: ${esc(new Date(l.time).toLocaleString('ko-KR'))} (${esc(l.reason || '')}) · ${l.ok ? esc(l.message) : `<span class="neg">실패: ${esc(l.message)}</span>`}`;
  };
  const bkReload = async () => bkShow(await window.api.backupConfig());
  bkReload();
  const bkSet = (patch) => safe(async () => { bkShow(await window.api.setBackupConfig(patch)); });
  $('#bk-daily').onchange = () => bkSet({ daily: $('#bk-daily').checked });
  $('#bk-exit').onchange = () => bkSet({ onExit: $('#bk-exit').checked });
  $('#bk-keep').onchange = () => bkSet({ keep: Number($('#bk-keep').value) });
  $('#bk-choose').onclick = () => safe(async () => {
    const r = await window.api.chooseBackupFolder(); if (r.canceled) return;
    await bkReload(); const l = (await window.api.backupConfig()).last;
    if (l && l.ok) toast('폴더를 지정하고 첫 백업을 했습니다.'); else toast('백업에 실패했습니다: ' + (l ? l.message : ''), true);
  });
  $('#bk-now').onclick = () => safe(async () => { const r = await window.api.runBackupNow(); await bkReload(); if (r.error) throw new Error(r.error); toast('백업했습니다.'); });
  $('#bk-open').onclick = async () => { const r = await window.api.openBackupFolder(); if (r && r.error) toast(r.error, true); };
  const showUpd = (st) => { if (!$('#s-upd-msg')) return; $('#s-upd-msg').textContent = st.message || ''; $('#s-upd-go').style.display = st.status === 'ready' ? '' : 'none'; };
  window.api.updateStatus().then(showUpd);
  $('#s-upd').onclick = async () => showUpd(await window.api.checkUpdate());
  $('#s-upd-go').onclick = () => window.api.installUpdate();
  S.onUpdate = showUpd;
  $('#s-all').onclick = () => safe(async () => {
    const fy = await db('fiscalYearStart', today()), to = today();
    const [entries, tb, is, bs] = await Promise.all([db('listEntries', { from: fy, to }), db('trialBalance', to), db('incomeStatement', fy, to), db('balanceSheet', to)]);
    await exportXlsx(`법인장부_${fy}_${to}`, [
      { name: '분개장', title: '분 개 장', subtitle: `${fy} ~ ${to}`, columns: ENTRY_COLS, rows: entryLineRows(entries) },
      { name: '합계잔액시산표', title: '합계잔액시산표', subtitle: `${fy} ~ ${to}`, columns: [M('차변잔액', 'db'), M('차변합계', 'd'), T('계정코드', 'code', 9), T('계정과목', 'name', 22), M('대변합계', 'c'), M('대변잔액', 'cb')],
        rows: [...tb.rows.map((r) => ({ db: r.debitBalance || null, d: r.d || null, code: r.code, name: r.name, c: r.c || null, cb: r.creditBalance || null })), { db: tb.totals.db, d: tb.totals.d, name: '합계', c: tb.totals.c, cb: tb.totals.cb, _bold: true, _fill: true }] },
      { name: '손익계산서', title: '손 익 계 산 서', subtitle: `${fy} ~ ${to}`, columns: stmtCols, rows: stmtXRows(isRows(is)) },
      { name: '재무상태표', title: '재 무 상 태 표', subtitle: `${to} 현재`, columns: stmtCols, rows: stmtXRows(bsRows(bs)) },
      { name: '거래처', title: '거래처 목록', columns: [T('거래처명', 'name', 24), T('사업자번호', 'biz_no', 16), T('대표자', 'ceo', 12), T('구분', 'kind', 9), T('연락처', 'phone', 16)], rows: S.partners },
    ]);
  });
};

// ---------------- 시작 ----------------
window.api.onBackupFailed((m) => toast('자동 백업 실패: ' + m, true));
// 다른 PC에서 장부가 바뀌었을 때: 조회 화면은 바로 새로 그리고, 입력 중인 화면은 알림만
const EDIT_PAGES = ['journal', 'sales', 'quick', 'import', 'payroll', 'employees', 'settings', 'partners', 'accounts'];
async function refreshPage() {
  const y = main.scrollTop;
  await loadRefs();
  await go(S.page, S.params);
  main.scrollTop = y;
  const b = document.getElementById('chg-bar'); if (b) b.style.display = 'none';
}
window.api.onDataChanged(async () => {
  const typing = document.activeElement && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
  const modalOpen = !$('#modal').classList.contains('hidden');
  if (!EDIT_PAGES.includes(S.page) && !typing && !modalOpen) { await refreshPage(); return; }
  await loadRefs();
  let b = document.getElementById('chg-bar');
  if (!b) {
    b = document.createElement('div'); b.id = 'chg-bar';
    b.style.cssText = 'position:fixed;top:10px;right:16px;padding:9px 14px;border-radius:8px;background:#0f766e;color:#fff;font-size:13px;cursor:pointer;z-index:60;box-shadow:0 2px 8px rgba(0,0,0,.2)';
    b.onclick = () => refreshPage();
    document.body.appendChild(b);
  }
  b.textContent = '다른 PC에서 장부가 바뀌었습니다 · 눌러서 새로고침';
  b.style.display = '';
});
window.api.onUpdateStatus((st) => {
  if (S.onUpdate) S.onUpdate(st);
  // 사이드바 아래에 업데이트 진행 상황 표시
  let bar = document.getElementById('upd-bar');
  if (!bar) { bar = document.createElement('div'); bar.id = 'upd-bar'; bar.style.cssText = 'position:fixed;left:0;bottom:0;width:195px;padding:8px 12px;font-size:12px;background:#1d4ed8;color:#fff;cursor:pointer;display:none;z-index:50'; bar.onclick = () => go('settings'); document.body.appendChild(bar); }
  const show = st.status === 'downloading' || st.status === 'ready';
  bar.style.display = show ? '' : 'none';
  bar.textContent = st.status === 'ready' ? `새 버전 ${st.version || ''} 준비됨 · 눌러서 재시작` : `업데이트 받는 중${st.percent !== undefined ? ` ${Math.round(st.percent)}%` : '…'}`;
  if (st.status === 'ready') bar.onclick = () => window.api.installUpdate();
});
(async () => {
  S.meta = await window.api.meta();
  await loadRefs();
  go('dashboard');
})();
