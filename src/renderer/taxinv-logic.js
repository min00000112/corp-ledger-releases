/* 세금계산서 대조: 홈택스 전자(세금)계산서 목록 엑셀과 장부(매입매출전표)를 맞춰 보기 (화면·테스트 공용) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TaxInvLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const pad = (n) => String(n).padStart(2, '0');
  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();
  const digits = (s) => String(s ?? '').replace(/\D/g, '');
  // 상호 비교용: (주), 주식회사 등을 떼고 비교
  const coName = (s) => norm(s).replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(합\)|\(사\)|[()·.,\-]/g, '');

  function toDate(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') {
      if (v > 19000101 && v < 21001231) { const s = String(Math.floor(v)); return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`; }
      if (v > 20000 && v < 80000) { const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000); return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`; }
      return null;
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/);
    if (m) return `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    m = s.match(/^(\d{4})(\d{2})(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return null;
  }
  function toAmt(v) {
    if (typeof v === 'number') return Math.round(v);
    const s = String(v ?? '').trim();
    if (!s) return 0;
    const neg = /^-|^\(.*\)$|^△|^▲/.test(s);
    const n = Number(s.replace(/[^\d.]/g, '')) || 0;
    return Math.round(neg ? -n : n);
  }

  // 머리글 행 찾기: 승인번호·공급가액이 있는 행
  function findHeader(rows) {
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const r = (rows[i] || []).map(norm);
      if (r.some((c) => c.includes('승인번호')) && r.some((c) => c === '공급가액' || c.includes('공급가액'))) return i;
    }
    return -1;
  }

  // 홈택스 목록 엑셀 → [{date, approval, issueDate, supplierBiz, supplierName, buyerBiz, buyerName, supply, tax, total, kind, item}]
  function parseHometax(rows) {
    const h = findHeader(rows);
    if (h < 0) return null;
    const H = rows[h].map(norm);
    const idx = (pred, from = 0) => { for (let i = from; i < H.length; i++) if (pred(H[i])) return i; return -1; };
    const cDate = idx((c) => c === '작성일자' || c === '작성일');
    const cAppr = idx((c) => c.includes('승인번호'));
    const cIssue = idx((c) => c === '발급일자' || c === '발행일자');
    const cSBiz = idx((c) => c.includes('공급자') && c.includes('등록번호') && !c.includes('받는'));
    const cBBiz = idx((c) => c.includes('공급받는자') && c.includes('등록번호'));
    const cSName = cSBiz >= 0 ? idx((c) => c === '상호' || c.includes('공급자상호'), cSBiz + 1) : idx((c) => c.includes('공급자상호'));
    const cBName = cBBiz >= 0 ? idx((c) => c === '상호' || c.includes('공급받는자상호'), cBBiz + 1) : idx((c) => c.includes('공급받는자상호'));
    const cSup = idx((c) => c === '공급가액' || (c.includes('공급가액') && !c.includes('품목')));
    const cTax = idx((c) => c === '세액' || (c.includes('세액') && !c.includes('품목')));
    const cTot = idx((c) => c === '합계금액' || c === '합계');
    const cKind = idx((c) => c.includes('분류') || c.includes('종류'));
    const cItem = idx((c) => c === '품목명' || c.includes('품목명'));
    if (cDate < 0 || cSup < 0) return null;
    const out = [];
    for (let i = h + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      const date = toDate(r[cDate]);
      if (!date) continue; // 합계 행·빈 행
      const supply = toAmt(r[cSup]);
      const tax = cTax >= 0 ? toAmt(r[cTax]) : 0;
      if (!supply && !tax) continue;
      out.push({
        row: i + 1, date, approval: cAppr >= 0 ? String(r[cAppr] ?? '').trim() : '', issueDate: cIssue >= 0 ? toDate(r[cIssue]) : null,
        supplierBiz: cSBiz >= 0 ? digits(r[cSBiz]) : '', supplierName: cSName >= 0 ? String(r[cSName] ?? '').trim() : '',
        buyerBiz: cBBiz >= 0 ? digits(r[cBBiz]) : '', buyerName: cBName >= 0 ? String(r[cBName] ?? '').trim() : '',
        supply, tax, total: cTot >= 0 ? toAmt(r[cTot]) : supply + tax,
        kind: cKind >= 0 ? String(r[cKind] ?? '').trim() : '', item: cItem >= 0 ? String(r[cItem] ?? '').trim() : '',
      });
    }
    return out;
  }

  // 매출(우리가 공급자)인지 매입인지: 우리 사업자번호로 판단, 없으면 공급자 번호가 모두 같으면 매출
  function guessSide(list, myBiz, title) {
    const me = digits(myBiz);
    if (me) {
      const s = list.filter((x) => x.supplierBiz === me).length, b = list.filter((x) => x.buyerBiz === me).length;
      if (s || b) return s >= b ? 'sale' : 'purchase';
    }
    const t = norm(title);
    if (t.includes('매출') || t.includes('발급')) return 'sale';
    if (t.includes('매입') || t.includes('수취')) return 'purchase';
    const sup = new Set(list.map((x) => x.supplierBiz)), buy = new Set(list.map((x) => x.buyerBiz));
    if (sup.size === 1 && buy.size > 1) return 'sale';
    if (buy.size === 1 && sup.size > 1) return 'purchase';
    return 'sale';
  }

  // 대조. hx: parseHometax 결과, book: 장부 전표 [{id,date,biz_no,partner_name,supply,vat,...}], side: sale|purchase
  // 결과: [{status: ok|date|amount|nobook|nohometax, hx, book, note}]
  function reconcile(hx, book, side) {
    const H = hx.map((x) => ({ ...x, biz: side === 'sale' ? x.buyerBiz : x.supplierBiz, name: side === 'sale' ? x.buyerName : x.supplierName, used: false }));
    const B = book.map((e) => ({ e, biz: digits(e.biz_no), name: coName(e.partner_name), used: false }));
    const out = [];
    const ym = (d) => String(d || '').slice(0, 7);
    const samePartner = (h, b) => (h.biz && b.biz ? h.biz === b.biz : !!b.name && coName(h.name) === b.name);
    const sameAmt = (h, b) => h.supply === b.e.supply && h.tax === b.e.vat;
    const pass = (test, status, note) => {
      for (const h of H) {
        if (h.used) continue;
        const b = B.find((x) => !x.used && test(h, x));
        if (b) { h.used = b.used = true; out.push({ status, hx: h, book: b.e, note: typeof note === 'function' ? note(h, b.e) : note }); }
      }
    };
    pass((h, b) => samePartner(h, b) && sameAmt(h, b) && h.date === b.e.date, 'ok', '');
    pass((h, b) => samePartner(h, b) && sameAmt(h, b) && ym(h.date) === ym(b.e.date), 'date', (h, e) => `작성일자 다름 (홈택스 ${h.date} / 장부 ${e.date})`);
    pass((h, b) => samePartner(h, b) && h.date === b.e.date, 'amount', (h, e) => amtNote(h, e));
    pass((h, b) => samePartner(h, b) && ym(h.date) === ym(b.e.date) && h.supply + h.tax === b.e.supply + b.e.vat, 'amount', (h, e) => amtNote(h, e));
    pass((h, b) => samePartner(h, b) && ym(h.date) === ym(b.e.date), 'amount', (h, e) => amtNote(h, e));
    // 거래처가 장부에 없거나 사업자번호가 달라도 같은 날 같은 금액이면 짝지음(확인 필요)
    pass((h, b) => sameAmt(h, b) && h.date === b.e.date, 'partner', (h, e) => `거래처 다름 (홈택스 ${h.name || h.biz} / 장부 ${e.partner_name || '없음'})`);
    for (const h of H) if (!h.used) out.push({ status: 'nobook', hx: h, book: null, note: '장부에 입력되지 않음' });
    for (const b of B) if (!b.used) out.push({ status: 'nohometax', hx: null, book: b.e, note: '홈택스 목록에 없음 (미발행이거나 종이·다른 기간 발행)' });
    const key = (r) => (r.hx ? r.hx.date : r.book.date);
    out.sort((a, b) => key(a).localeCompare(key(b)));
    return out;
  }
  function amtNote(h, e) {
    const parts = [];
    if (h.supply !== e.supply) parts.push(`공급가액 홈택스 ${h.supply.toLocaleString()} / 장부 ${e.supply.toLocaleString()}`);
    if (h.tax !== e.vat) parts.push(`세액 홈택스 ${h.tax.toLocaleString()} / 장부 ${e.vat.toLocaleString()}`);
    if (h.date !== e.date) parts.push(`작성일자 ${h.date} / ${e.date}`);
    return parts.join(' · ');
  }
  // 장부 쪽 대조 대상: 세금계산서·계산서 증빙인 매출(매입) 전표
  const isInvoice = (e) => ['세금계산서', '계산서'].includes(e.evidence);
  function period(hx) {
    const ds = hx.map((x) => x.date).sort();
    if (!ds.length) return null;
    const [y, m] = ds[ds.length - 1].split('-').map(Number);
    const last = new Date(y, m, 0).getDate();
    return { from: ds[0].slice(0, 8) + '01', to: `${y}-${pad(m)}-${pad(last)}` };
  }
  const STATUS = {
    ok: '일치', date: '날짜 다름', amount: '금액 다름', partner: '거래처 다름', nobook: '장부에 없음', nohometax: '홈택스에 없음',
  };
  return { parseHometax, findHeader, guessSide, reconcile, isInvoice, period, STATUS, digits, coName };
});
