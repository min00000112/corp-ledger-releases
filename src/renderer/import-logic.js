/* 엑셀 불러오기: 머리글 인식, 열 자동 지정, 행 정리, 계정 추천 (화면·테스트 공용) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ImportLogic = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const norm = (s) => String(s ?? '').replace(/\s+/g, '').toLowerCase();

  // 열 종류별 머리글 키워드 (앞쪽일수록 우선)
  const FIELDS = {
    date: ['거래일자', '거래일시', '거래일', '작성일자', '승인일자', '승인일시', '이용일자', '이용일', '사용일자', '사용일', '매출일자', '발행일자', '발급일자', '일자', '날짜', '일시'],
    memo: ['적요', '거래내용', '기재내용', '내용', '받는분', '보낸분', '의뢰인', '가맹점명', '이용가맹점', '가맹점', '사용처', '이용처', '품목명', '품목', '비고', '메모'],
    in: ['맡기신금액', '입금금액', '입금액', '입금', '받은금액'],
    out: ['찾으신금액', '출금금액', '출금액', '출금', '지급액'],
    amount: ['합계금액', '이용금액', '승인금액', '사용금액', '결제금액', '매출금액', '거래금액', '금액', '합계'],
    supply: ['공급가액', '공급가'],
    vat: ['세액', '부가세', '부가가치세'],
    bizno: ['사업자등록번호', '사업자번호', '등록번호'],
    partner: ['상호', '거래처', '가맹점명', '업체명', '법인명'],
    balance: ['거래후잔액', '잔액'],
    approval: ['승인번호'],
    item: ['품목명', '품목'],
  };
  FIELDS.memo2 = FIELDS.memo;
  const TYPE_FIELDS = {
    bank: ['date', 'memo', 'memo2', 'in', 'out', 'amount', 'balance'],
    card: ['date', 'memo', 'amount', 'supply', 'vat', 'bizno', 'approval'],
    invoice_sale: ['date', 'item', 'supply', 'vat', 'amount', 'bizno', 'partner', 'approval'],
    invoice_purchase: ['date', 'item', 'supply', 'vat', 'amount', 'bizno', 'partner', 'approval'],
  };
  const FIELD_LABEL = { date: '일자', memo: '적요·내용', memo2: '내용2(추가)', in: '입금액', out: '출금액', amount: '금액(합계)', supply: '공급가액', vat: '세액', bizno: '사업자번호', partner: '거래처 상호', balance: '잔액', approval: '승인번호', item: '품목' };
  const TYPE_LABEL = { bank: '통장 거래내역 (자유 양식 포함)', card: '카드 사용내역', invoice_sale: '세금계산서·계산서 (매출)', invoice_purchase: '세금계산서·계산서 (매입)' };

  function matchField(h) {
    const n = norm(h);
    if (!n) return [];
    const out = [];
    for (const [f, keys] of Object.entries(FIELDS)) {
      const idx = keys.findIndex((k) => n.includes(k));
      if (idx >= 0) out.push({ f, score: 100 - idx - (n.length - keys[idx].length) });
    }
    return out;
  }

  function detectHeader(rows) {
    let best = 0, bestScore = -1;
    for (let i = 0; i < Math.min(rows.length, 40); i++) {
      const r = rows[i] || [];
      const textCells = r.filter((v) => typeof v === 'string' && v.trim() && !/^[\d,.\-\s:/]+$/.test(v)).length;
      const hits = new Set();
      r.forEach((v) => matchField(v).forEach((m) => hits.add(m.f)));
      const score = hits.size * 3 + Math.min(textCells, 6) * 0.3 + (hits.has('date') ? 2 : 0);
      if (hits.size >= 2 && score > bestScore) { best = i; bestScore = score; }
    }
    return best;
  }

  function guessType(headers, firstRow, ownBizNo) {
    const hs = headers.map(norm);
    const has = (k) => hs.some((h) => h.includes(k));
    if (has('공급가액') && (has('세액') || has('부가세')) && (has('공급자') || has('공급받는자') || has('승인번호') || has('사업자'))) {
      const own = String(ownBizNo || '').replace(/\D/g, '');
      if (own) {
        const iSup = hs.findIndex((h) => h.includes('공급자') && h.includes('등록번호') && !h.includes('공급받는자'));
        if (iSup >= 0 && String(firstRow?.[iSup] || '').replace(/\D/g, '') === own) return 'invoice_sale';
        const iBuy = hs.findIndex((h) => h.includes('공급받는자') && h.includes('등록번호'));
        if (iBuy >= 0 && String(firstRow?.[iBuy] || '').replace(/\D/g, '') === own) return 'invoice_purchase';
      }
      return 'invoice_purchase';
    }
    if (has('입금') || has('출금') || has('맡기신') || has('찾으신')) return 'bank';
    if (has('가맹점') || has('승인') || has('이용금액') || has('카드')) return 'card';
    return 'bank';
  }

  function autoMap(headers, type) {
    const fields = TYPE_FIELDS[type];
    const map = {};
    const used = new Set();
    const hs = headers.map(norm);
    // 세금계산서: 거래 상대방(매출=공급받는자, 매입=공급자)의 사업자번호·상호
    if (type === 'invoice_sale' || type === 'invoice_purchase') {
      const who = type === 'invoice_sale' ? '공급받는자' : '공급자';
      const iBiz = hs.findIndex((h) => h.includes(who) && h.includes('등록번호') && (who === '공급받는자' || !h.includes('공급받는자')));
      if (iBiz >= 0) {
        map.bizno = iBiz; used.add(iBiz);
        let iName = hs.findIndex((h, i) => i > iBiz && h.includes('상호') && (h.includes(who) || !h.includes('공급')));
        if (iName < 0) iName = hs.findIndex((h) => h.includes(who) && h.includes('상호'));
        if (iName >= 0) { map.partner = iName; used.add(iName); }
      }
    }
    for (const f of fields) {
      if (map[f] !== undefined) continue;
      let best = -1, bs = -1e9;
      headers.forEach((h, i) => {
        if (used.has(i)) return;
        const m = matchField(h).find((x) => x.f === f);
        if (m && m.score > bs) { bs = m.score; best = i; }
      });
      if (best >= 0) { map[f] = best; used.add(best); }
    }
    if (type === 'bank' && map.in !== undefined && map.out !== undefined) delete map.amount;
    if (type === 'card' && map.memo === undefined && map.partner !== undefined) map.memo = map.partner;
    return map;
  }

  const pad = (n) => String(n).padStart(2, '0');
  function parseDate(v, year) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') {
      if (v > 19000101 && v < 21001231) { const s = String(Math.floor(v)); return valid(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`); }
      if (v > 20000 && v < 80000) { // 엑셀 날짜 일련번호
        const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000);
        return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
      }
      return null;
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})[-./년\s]+(\d{1,2})[-./월\s]+(\d{1,2})/);
    if (m) return valid(`${m[1]}-${pad(m[2])}-${pad(m[3])}`);
    m = s.match(/^(\d{4})(\d{2})(\d{2})/);
    if (m) return valid(`${m[1]}-${m[2]}-${m[3]}`);
    m = s.match(/^(\d{2})[-./](\d{1,2})[-./](\d{1,2})(?!\d)/);
    if (m) return valid(`20${m[1]}-${pad(m[2])}-${pad(m[3])}`);
    m = s.match(/^(\d{1,2})[-./월\s]+(\d{1,2})/);
    if (m && year) return valid(`${year}-${pad(m[1])}-${pad(m[2])}`);
    return null;
  }
  function valid(s) {
    const [y, m, d] = s.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d ? s : null;
  }
  function parseAmount(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return Math.round(v);
    let s = String(v).trim();
    const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /-$/.test(s);
    s = s.replace(/[^\d.]/g, '');
    if (!s) return 0;
    const n = Math.round(Number(s));
    return Number.isFinite(n) ? (neg ? -n : n) : 0;
  }
  const bizDigits = (v) => String(v ?? '').replace(/\D/g, '');
  const cell = (r, i) => (i === undefined || i === null || i === '' ? '' : r[Number(i)]);

  // 행 정리 → 공통 형식
  function buildRows(rows, headerIdx, type, map, opts = {}) {
    const out = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (r.every((v) => v === '' || v === null || v === undefined)) continue;
      const date = parseDate(cell(r, map.date), opts.year);
      const x = {
        row: i + 1, date, memo: [String(cell(r, map.memo2) ?? '').trim(), String(cell(r, map.memo) ?? '').trim()].filter(Boolean).join(' · '), item: String(cell(r, map.item) ?? '').trim(),
        partnerName: String(cell(r, map.partner) ?? '').trim(), bizNo: bizDigits(cell(r, map.bizno)),
        approval: String(cell(r, map.approval) ?? '').trim(), balance: map.balance !== undefined ? parseAmount(cell(r, map.balance)) : null,
      };
      if (!date) {
        // 합계·소계 행 등은 건너뜀
        continue;
      }
      if (type === 'bank') {
        let inA = parseAmount(cell(r, map.in)), outA = parseAmount(cell(r, map.out));
        if (map.in === undefined && map.out === undefined) { const a = parseAmount(cell(r, map.amount)); if (a >= 0) inA = a; else outA = -a; }
        if (inA < 0) { outA += -inA; inA = 0; }
        if (outA < 0) { inA += -outA; outA = 0; }
        if (!inA && !outA) continue;
        x.inAmt = inA; x.outAmt = outA; x.amount = inA || outA;
      } else {
        let supply = parseAmount(cell(r, map.supply)), vat = parseAmount(cell(r, map.vat)), amount = parseAmount(cell(r, map.amount));
        if (!amount) amount = supply + vat;
        if (map.supply === undefined) { supply = amount - vat; }
        if (!amount && !supply) continue;
        x.amount = amount; x.supply = supply; x.vat = vat;
        if (type === 'card' && !x.memo) x.memo = x.partnerName;
        if (type !== 'card' && !x.memo) x.memo = x.item || x.partnerName;
      }
      out.push(x);
    }
    // 중복 방지 키 (같은 날·같은 금액·같은 내용이 여러 건이면 순번을 붙임)
    const seen = {};
    for (const x of out) {
      const base = [type.startsWith('invoice') ? 'inv' : type, x.date, x.approval || '', x.inAmt ?? '', x.outAmt ?? '', x.amount, x.supply ?? '', norm(x.memo), x.bizNo, x.balance ?? ''].join('|');
      seen[base] = (seen[base] || 0) + 1;
      x.key = base + '#' + seen[base];
    }
    return out;
  }

  // 기본 키워드 → 계정 (입금/출금 방향별)
  const BUILTIN = [
    [/급여|월급|상여/, null, '802'], [/이자/, '901', '951'], [/수수료|이체료|송금수수료/, '930', '831'],
    [/통신|kt|skt|sk텔레콤|lg유플러스|유플러스|인터넷요금/, null, '814'], [/전기|한전|한국전력|가스|도시가스|수도/, null, '815'],
    [/보험|화재/, null, '821'], [/주유|에너지|칼텍스|s-oil|에쓰오일|오일뱅크|주차|하이패스|도로공사/, null, '822'],
    [/택시|카카오t|코레일|ktx|srt|버스|항공|여비/, null, '812'], [/국세|세무서|지방세|부가세|원천세|구청|시청|과태료/, null, '817'],
    [/국민연금|건강보험|고용보험|산재|4대보험|사회보험/, null, '811'], [/임대료|월세|관리비/, null, '819'],
    [/택배|퀵|운송|cj대한통운|우체국/, null, '824'], [/광고|네이버광고|구글|페이스북|메타/, null, '833'],
    [/식당|음식|커피|카페|스타벅스|배달|편의점|마트|김밥|치킨|베이커리/, null, '811'], [/문구|오피스|다이소|쿠팡|소모품/, null, '830'],
    [/교육|강의|세미나/, null, '825'], [/도서|서점|교보|yes24|알라딘/, null, '826'], [/수리|수선|정비/, null, '820'],
    [/세무|회계|법무|노무/, null, '831'], [/차입|대출/, '260', '260'],
  ];
  // hints: {rules:[{keyword, account_code, dir}], partnerAccounts:{partnerId: {in, out}}}
  function suggestAccount(x, type, hints, partner) {
    const dir = type === 'invoice_sale' || (type === 'bank' && x.inAmt) ? 'in' : 'out';
    const memo = norm(x.memo || x.item);
    for (const r of hints.rules || []) {
      if ((r.dir || dir) === dir && r.keyword && memo && (memo === r.keyword || memo.includes(r.keyword))) return { code: r.account_code, why: '이전 입력' };
    }
    if (type !== 'bank' && partner && hints.partnerAccounts && hints.partnerAccounts[partner.id] && hints.partnerAccounts[partner.id][dir]) return { code: hints.partnerAccounts[partner.id][dir], why: '거래처 이전 입력' };
    for (const [re, inC, outC] of BUILTIN) {
      if (re.test(memo)) { const c = dir === 'in' ? inC : outC; if (c) return { code: c, why: '키워드' }; }
    }
    if (type === 'invoice_sale') return { code: hints.defaultSale || '401', why: '기본' };
    if (type === 'invoice_purchase') return { code: hints.defaultPurchase || '146', why: '기본' };
    if (type === 'bank' && partner) return { code: dir === 'in' ? '108' : '251', why: '거래처 외상' };
    return { code: '', why: '' };
  }

  return { FIELDS, TYPE_FIELDS, FIELD_LABEL, TYPE_LABEL, detectHeader, guessType, autoMap, parseDate, parseAmount, buildRows, suggestAccount, norm, bizDigits };
});
