// 급여명세서(임금명세서) HTML: 근로기준법 제48조·시행령 제27조의2 기재사항
// 성명·생년월일(또는 사번), 지급일, 임금 총액, 항목별 금액, 항목별 계산방법, 공제 항목별 금액과 총액
'use strict';
const { RATES, npLimits, calcPay } = require('./payroll');

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const won = (n) => (Number(n) || 0).toLocaleString('ko-KR');
const pct = (r) => `${+(r * 100).toFixed(4)}%`;

// 급여대장 한 줄 → 지급·공제 항목 [{name, amount, basis}]
function payslipItems(l, ym) {
  const insBase = l.ins_base > 0 ? l.ins_base : l.taxable;
  const lim = npLimits(ym);
  const npBase = Math.min(lim.max, Math.max(lim.min, Math.floor(insBase / 1000) * 1000));
  const pay = [
    { name: '기본급', amount: l.base, basis: '월 기본급' },
    { name: l.allowance_name || '과세 수당', amount: l.allowance, basis: l.allowance_note || '월 정액 수당' },
    { name: '식대', amount: l.meal, basis: l.meal > 200000 ? `월 20만원까지 비과세, 초과분 ${won(l.meal - 200000)}원 과세` : '비과세 (월 20만원 한도)' },
    { name: l.other_nt_name || '기타 비과세', amount: l.other_nt, basis: `비과세${l.other_nt_name ? '' : ' (자가운전보조금 등)'}` },
  ].filter((x) => x.amount);
  // 소득세: 계산값과 다르면 직접 입력한 금액
  const emp = { ins_base: l.ins_base, family: l.family, children: l.children, tax_rate: l.tax_rate, kind: l.kind, np_on: l.np ? 1 : 0, hi_on: l.hi ? 1 : 0, ei_on: l.ei ? 1 : 0 };
  const calc = calcPay(emp, { base: l.base, allowance: l.allowance, meal: l.meal, other_nt: l.other_nt }, ym);
  const taxBasis = calc.income_tax === l.income_tax
    ? `근로소득 간이세액표 (과세 급여 ${won(l.taxable)}원, 공제대상 가족 ${l.family || 1}명, 8~20세 자녀 ${l.children || 0}명${Number(l.tax_rate || 100) !== 100 ? `, ${l.tax_rate}% 선택` : ''})`
    : `근로소득 간이세액표 기준 (과세 급여 ${won(l.taxable)}원, 공제대상 가족 ${l.family || 1}명)`;
  const ded = [
    { name: '국민연금', amount: l.np, basis: `기준소득월액 ${won(npBase)}원 × ${pct(RATES.np)}` },
    { name: '건강보험', amount: l.hi, basis: `보수월액 ${won(insBase)}원 × ${pct(RATES.hi)}` },
    { name: '장기요양보험료', amount: l.ltc, basis: `건강보험료 ${won(l.hi)}원 × ${pct(RATES.ltcOfHi).replace(/(\.\d{2})\d+%/, '$1%')}` },
    { name: '고용보험', amount: l.ei, basis: `보수월액 ${won(insBase)}원 × ${pct(RATES.ei)}` },
    { name: '소득세', amount: l.income_tax, basis: taxBasis },
    { name: '지방소득세', amount: l.local_tax, basis: `소득세 ${won(l.income_tax)}원 × 10%` },
  ].filter((x) => x.amount);
  return { pay, ded };
}

// 도장: 회사등록에 등록한 이미지 (data:image/png 만 허용)
const seal = (c) => (c.seal_image && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(c.seal_image) && c.seal_on_payslip !== '0' ? `<img class="seal" src="${c.seal_image}" alt="">` : '');

// 회사명 글자 사이 띄우기: "(주)재정물류" → "㈜ 재 정 물 류"
const spaced = (name) => {
  const n = String(name || '').trim().replace(/^\(주\)\s*|^주식회사\s*/, '㈜ ').replace(/^\(유\)\s*|^유한회사\s*/, '(유) ');
  const m = n.match(/^(㈜|\(유\))\s*(.*)$/);
  return m ? `${m[1]} ${[...m[2].replace(/\s+/g, '')].join(' ')}` : [...n.replace(/\s+/g, '')].join(' ');
};
const korDate = (d) => { const [y, m, dd] = String(d || '').split('-'); return y ? `${y}년 ${m}월 ${dd}일` : ''; };

function slip(l, run, company) {
  const [y, m] = run.ym.split('-');
  const { pay, ded } = payslipItems(l, run.ym);
  const rows = Math.max(pay.length, ded.length, 5);
  const cell = (it) => (it ? `<td>${esc(it.name)}</td><td class="n">${won(it.amount)}</td>` : '<td></td><td></td>');
  return `<section class="page">
  <h1>${y}년 ${m}월 급여 명세서</h1>
  <table class="info">
    <tr><th>사 원 명</th><td>${esc(l.name)}</td><th>직 급</th><td>${esc(l.position || l.kind || '')}</td></tr>
    <tr><th>입 사 일</th><td>${esc(l.hire_date || '')}</td><th>지 급 일</th><td>${esc(run.pay_date)}</td></tr>
    <tr><th>생년월일</th><td>${esc(l.birth || '')}</td><th>사 번</th><td>${esc(l.code || '')}</td></tr>
  </table>
  <table class="items">
    <thead><tr><th>지급내역</th><th>지급액</th><th>공제내역</th><th>공제액</th></tr></thead>
    <tbody>${Array.from({ length: rows }, (_, i) => `<tr>${cell(pay[i])}${cell(ded[i])}</tr>`).join('')}
      <tr class="sum"><td></td><td></td><td>공제액계</td><td class="n">${won(l.deductions)}</td></tr>
      <tr class="sum"><td>지급액계</td><td class="n">${won(l.gross)}</td><td>차인지급액</td><td class="n net">${won(l.net)}</td></tr></tbody>
  </table>
  <table class="detail"><thead><tr><th>상 세 내 역</th></tr></thead><tbody><tr><td>${l.note ? esc(l.note).replace(/\n/g, '<br>') : '&nbsp;'}</td></tr></tbody></table>
  <table class="basis"><thead><tr><th style="width:20%">항목</th><th>계산 방법</th><th style="width:16%">금액</th></tr></thead>
    <tbody>${[...pay, ...ded].map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.basis)}</td><td class="n">${won(it.amount)}</td></tr>`).join('')}</tbody></table>
  <p class="thanks">노고에 대단히 감사드립니다.</p>
  <p class="date">${korDate(run.pay_date)}</p>
  <div class="sign"><span class="co">${esc(spaced(company.company_name))}${seal(company)}</span>${company.ceo ? `<div class="ceo">대표 ${esc(company.ceo)}</div>` : ''}</div>
  <p class="foot">※ 근로기준법 제48조 제2항에 따라 교부하는 임금명세서입니다. 4대보험은 ${y}년 요율을 적용했습니다.</p>
</section>`;
}

function payslipHtml(run, lines, company) {
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(run.ym)} 급여명세서</title><style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Malgun Gothic", "맑은 고딕", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; color: #111; margin: 0; font-size: 12.5px; }
  .page { page-break-after: always; padding: 6px 10px; }
  .page:last-child { page-break-after: auto; }
  h1 { text-align: center; font-size: 24px; letter-spacing: 3px; margin: 6px 0 20px; padding-bottom: 10px; border-bottom: 3px double #111; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #777; padding: 7px 9px; }
  th { background: #eef1f5; font-weight: 600; }
  .info th { width: 16%; } .info td { width: 34%; }
  .items th { text-align: center; } .items td { height: 29px; } .items td:nth-child(odd) { width: 27%; }
  .n { text-align: right; white-space: nowrap; }
  .sum td { background: #f7f8fa; font-weight: 700; }
  .net { font-size: 15px; }
  .detail td { height: 54px; vertical-align: top; }
  .basis th, .basis td { font-size: 10.5px; padding: 4px 7px; color: #333; }
  .thanks { text-align: center; font-size: 14px; margin: 22px 0 6px; }
  .date { text-align: center; font-size: 14px; letter-spacing: 1px; margin: 6px 0 16px; }
  .sign { text-align: center; }
  .sign .co { position: relative; display: inline-block; font-size: 20px; font-weight: 700; letter-spacing: 2px; padding: 0 30px; }
  .sign .seal { position: absolute; width: 70px; height: 70px; right: -42px; top: 50%; transform: translateY(-50%); object-fit: contain; opacity: .92; }
  .sign .ceo { font-size: 12px; color: #444; margin-top: 4px; }
  .foot { margin-top: 18px; color: #666; font-size: 10px; text-align: center; }
  @media screen { body { background: #e9ecef; } .page { background: #fff; width: 210mm; min-height: 270mm; margin: 12px auto; padding: 14mm; box-shadow: 0 1px 4px rgba(0,0,0,.15); } }
</style></head><body>${lines.map((l) => slip(l, run, company)).join('\n')}</body></html>`;
}

module.exports = { payslipHtml, payslipItems };
