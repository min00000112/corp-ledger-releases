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
    { name: '과세 수당', amount: l.allowance, basis: l.allowance_note || '월 정액 수당' },
    { name: '식대', amount: l.meal, basis: l.meal > 200000 ? `월 20만원까지 비과세, 초과분 ${won(l.meal - 200000)}원 과세` : '비과세 (월 20만원 한도)' },
    { name: '기타 비과세', amount: l.other_nt, basis: '비과세 (자가운전보조금 등)' },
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
    { name: '장기요양보험', amount: l.ltc, basis: `건강보험료 ${won(l.hi)}원 × ${pct(RATES.ltcOfHi).replace(/(\.\d{2})\d+%/, '$1%')}` },
    { name: '고용보험', amount: l.ei, basis: `보수월액 ${won(insBase)}원 × ${pct(RATES.ei)}` },
    { name: '소득세', amount: l.income_tax, basis: taxBasis },
    { name: '지방소득세', amount: l.local_tax, basis: `소득세 ${won(l.income_tax)}원 × 10%` },
  ].filter((x) => x.amount);
  return { pay, ded };
}

// 도장: 회사등록에 등록한 이미지 (data:image/png 만 허용)
const seal = (c) => (c.seal_image && /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(c.seal_image) && c.seal_on_payslip !== '0' ? `<img class="seal" src="${c.seal_image}" alt="">` : '');

function slip(l, run, company) {
  const [y, m] = run.ym.split('-');
  const { pay, ded } = payslipItems(l, run.ym);
  const rows = Math.max(pay.length, ded.length, 4);
  const cell = (it) => (it ? `<td>${esc(it.name)}</td><td class="n">${won(it.amount)}</td>` : '<td></td><td></td>');
  return `<section class="page">
  <h1>${y}년 ${Number(m)}월 급여명세서</h1>
  <div class="co">${esc(company.company_name || '')}${company.biz_no ? ` <span>(${esc(company.biz_no)})</span>` : ''}</div>
  <table class="info">
    <tr><th>성명</th><td>${esc(l.name)}</td><th>사번</th><td>${esc(l.code || '-')}</td><th>생년월일</th><td>${esc(l.birth || '-')}</td></tr>
    <tr><th>직위</th><td>${esc(l.position || l.kind || '-')}</td><th>입사일</th><td>${esc(l.hire_date || '-')}</td><th>지급일</th><td>${esc(run.pay_date)}</td></tr>
  </table>
  <table class="items">
    <thead><tr><th colspan="2">지급 항목</th><th colspan="2">공제 항목</th></tr></thead>
    <tbody>${Array.from({ length: rows }, (_, i) => `<tr>${cell(pay[i])}${cell(ded[i])}</tr>`).join('')}
      <tr class="sum"><td>지급액 계</td><td class="n">${won(l.gross)}</td><td>공제액 계</td><td class="n">${won(l.deductions)}</td></tr></tbody>
  </table>
  <div class="net"><span>실지급액</span><b>${won(l.net)}원</b></div>
  <h2>계산 방법</h2>
  <table class="basis"><thead><tr><th style="width:22%">항목</th><th>산출 근거</th><th style="width:18%">금액</th></tr></thead>
    <tbody>${[...pay, ...ded].map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.basis)}</td><td class="n">${won(it.amount)}</td></tr>`).join('')}</tbody></table>
  <div class="sign">${esc(company.company_name || '')} &nbsp; 대표 ${esc(company.ceo || '')} <span class="in">(인)${seal(company)}</span></div>
  <p class="foot">※ 근로기준법 제48조 제2항에 따라 교부하는 임금명세서입니다.<br>※ 4대보험은 ${y}년 요율을 적용했습니다. 문의 사항은 담당자에게 연락하세요.</p>
</section>`;
}

function payslipHtml(run, lines, company) {
  return `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>${esc(run.ym)} 급여명세서</title><style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body { font-family: "Malgun Gothic", "맑은 고딕", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif; color: #111; margin: 0; font-size: 12px; }
  .page { page-break-after: always; padding: 4px 2px; }
  .page:last-child { page-break-after: auto; }
  h1 { text-align: center; font-size: 22px; letter-spacing: 2px; margin: 4px 0 6px; }
  h2 { font-size: 13px; margin: 18px 0 6px; }
  .co { text-align: center; font-size: 13px; margin-bottom: 14px; } .co span { color: #555; font-size: 11px; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border: 1px solid #888; padding: 6px 8px; }
  th { background: #f0f2f5; font-weight: 600; }
  .info th { width: 11%; } .info td { width: 22%; }
  .items { margin-top: 12px; } .items td { height: 28px; } .items td:nth-child(odd) { width: 25%; }
  .n { text-align: right; white-space: nowrap; }
  .sum td { background: #f7f8fa; font-weight: 700; }
  .net { display: flex; justify-content: space-between; align-items: center; border: 2px solid #111; border-top: none; padding: 10px 12px; font-size: 15px; }
  .net b { font-size: 18px; }
  .basis td { font-size: 11px; }
  .sign { margin-top: 26px; text-align: right; font-size: 14px; padding-right: 46px; }
  .sign .in { position: relative; display: inline-block; margin-left: 6px; color: #666; }
  .sign .seal { position: absolute; width: 64px; height: 64px; left: 50%; top: 50%; transform: translate(-50%, -50%); object-fit: contain; opacity: .92; }
  .foot { margin-top: 14px; color: #444; font-size: 11px; line-height: 1.6; }
  @media screen { body { background: #e9ecef; } .page { background: #fff; width: 210mm; min-height: 270mm; margin: 12px auto; padding: 14mm; box-shadow: 0 1px 4px rgba(0,0,0,.15); } }
</style></head><body>${lines.map((l) => slip(l, run, company)).join('\n')}</body></html>`;
}

module.exports = { payslipHtml, payslipItems };
