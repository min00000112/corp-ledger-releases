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
    memo: ['적요', '거래내용', '기재내용', '거래기록사항', '내용', '받는분', '보낸분', '의뢰인', '가맹점명', '이용가맹점', '가맹점', '사용처', '이용처', '품목명', '품목', '이체메모', '거래메모', '비고', '메모'],
    in: ['맡기신금액', '입금금액', '입금액', '입금', '받은금액'],
    out: ['찾으신금액', '출금금액', '출금액', '출금', '지급금액', '지급액', '지급(원)', '지급'],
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
  FIELDS.memo3 = FIELDS.memo;
  // 통장: 상대방 이름이 들어 있는 열 (거래기록사항·기재내용·받는분 등)
  FIELDS.bankpartner = ['거래기록사항', '기재내용', '받는분', '보낸분', '입금자명', '입금자', '의뢰인', '상대방', '예금주', '거래처', '상호'];
  const TYPE_FIELDS = {
    bank: ['date', 'bankpartner', 'memo', 'memo2', 'memo3', 'in', 'out', 'amount', 'balance'],
    card: ['date', 'memo', 'amount', 'supply', 'vat', 'bizno', 'approval'],
    invoice_sale: ['date', 'item', 'supply', 'vat', 'amount', 'bizno', 'partner', 'approval'],
    invoice_purchase: ['date', 'item', 'supply', 'vat', 'amount', 'bizno', 'partner', 'approval'],
  };
  const FIELD_LABEL = { date: '일자', memo: '적요·내용', memo2: '내용2(추가)', memo3: '내용3(메모)', bankpartner: '거래처(받는분·보낸분)', in: '입금액', out: '출금액', amount: '금액(합계)', supply: '공급가액', vat: '세액', bizno: '사업자번호', partner: '거래처 상호', balance: '잔액', approval: '승인번호', item: '품목' };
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
    if (has('입금') || has('출금') || has('맡기신') || has('찾으신') || has('거래기록사항') || has('이체메모')) return 'bank';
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

  // 여러 내용 열을 겹치지 않게 이어 붙임
  function joinMemo(vals) {
    const out = [];
    for (const v of vals) {
      const t = String(v ?? '').trim();
      if (t && !out.some((o) => norm(o).includes(norm(t)))) out.push(t);
    }
    return out.join(' · ');
  }
  // 거래처 이름 비교용: (주)·주식회사·공백·기호 제거
  const coreName = (s) => norm(s).replace(/\(주\)|㈜|주식회사|\(유\)|유한회사|\(사\)|^주\)|^유\)|[()\[\]·.,\-_]/g, '');
  // 통장의 상대방 표시로 기존 거래처 찾기 (은행명이 앞에 붙거나 이름이 잘려 나오기도 함)
  function matchPartner(text, partners) {
    const t = coreName(text);
    if (t.length < 2) return null;
    let best = null, bs = 0;
    for (const p of partners) {
      const c = coreName(p.name);
      if (c.length < 2) continue;
      let sc = 0;
      if (c === t) sc = 1000;
      else if (t.includes(c)) sc = 500 + c.length;
      else if (t.length >= 4 && c.startsWith(t)) sc = 300 + t.length;
      if (sc > bs) { bs = sc; best = p; }
    }
    return best;
  }
  // 통장 표시 앞에 붙는 상대 은행 이름
  const BANK_PREFIX = ['카카오', '카카', '토뱅', '토스', '케이', 'K뱅', '신한', '국민', '기업', '농협', '우리', '하나', '광주', '새마을', '신협', '금고', '수협', '우체국', '씨티', '부산', '대구', '경남', '전북', '제주', '산업', 'SC', 'KB', 'NH', 'IBK'];
  // 이름 뒤에 붙는 거래 설명
  const DESC_SUFFIX = ['기사운송료', '운송료일부', '운송료잔금', '운송료', '운임료', '용차료', '급여잔금', '급여건', '급여', '임금차액', '임금', '상여금', '상여', '식대', '회차비', '차비', '대출금', '할부금', '할부', '빌린금액', '대여금', '송금', '건'];
  // 거래처로 등록하지 않을 표시 (이자·수수료·카드대금·세금·보험·통행료 등)
  const NOT_PARTNER = /차량|자동차|고속도로|이자|수수료|결산|카드대금|카드결제|결제대금|atm|현금|자동화기기|국세|지방세|소득세|세무서|원천세|부가세|국민연금|국민건강|건강보험|고용보험|산재|급여|월급|상여|대출|원리금|할부|일괄송금|본인|자기앞|예금|적금|통행|하이패스|hipass|유류|주유|수리비|보험료|과태료|식비|식대|회식|임대료|요소수|대여금|빌린|운임료|운송료|실비|누락|차액|기타/i;
  function partnerNameOk(text) {
    const t = String(text || '').trim();
    if (coreName(t).length < 2) return false;
    if (/\d/.test(t)) return false;
    return !NOT_PARTNER.test(t);
  }
  // 통장 표시 → {name: 거래처로 쓸 이름(없으면 ''), desc: 설명 부분}
  function splitBankText(text) {
    let t = String(text ?? '').replace(/\s+/g, ' ').trim();
    if (!t) return { name: '', desc: '' };
    for (const b of BANK_PREFIX) {
      if (t.toUpperCase().startsWith(b.toUpperCase()) && t.slice(b.length).trim().length >= 2) { t = t.slice(b.length).trim(); break; }
    }
    let name = t, desc = '';
    const sp = t.indexOf(' ');
    if (sp > 0) { name = t.slice(0, sp); desc = t.slice(sp + 1).trim(); }
    else {
      for (const d of DESC_SUFFIX) {
        if (t.endsWith(d) && t.length - d.length >= 2) { name = t.slice(0, -d.length); desc = d; break; }
      }
    }
    // 설명이 비용 항목이면 앞부분은 거래처가 아니라 지역·차량 등인 경우가 많음 (예: 세종회차비, 차량할부금)
    const costDesc = /할부|통행|회차비|차비|보험|수리|과태료|유류|주유/.test(desc);
    if (costDesc || !partnerNameOk(name) || BANK_PREFIX.some((b) => b.toUpperCase() === name.toUpperCase())) return { name: '', desc: desc || t };
    return { name, desc, payroll: /급여|임금|상여/.test(desc) };
  }
  // 계정 학습용 키워드: 설명 부분이 있으면 설명(예: 운송료), 없으면 이름 전체
  function ruleKeyword(x) {
    if (x.bankPartner) {
      const { name, desc } = splitBankText(x.bankPartner);
      if (desc && norm(desc).length >= 2 && desc !== '건') return norm(desc);
      return norm(name || x.bankPartner);
    }
    return norm(x.memo);
  }

  // 행 정리 → 공통 형식
  function buildRows(rows, headerIdx, type, map, opts = {}) {
    const out = [];
    for (let i = headerIdx + 1; i < rows.length; i++) {
      const r = rows[i] || [];
      if (r.every((v) => v === '' || v === null || v === undefined)) continue;
      const date = parseDate(cell(r, map.date), opts.year);
      const x = {
        row: i + 1, date, memo: joinMemo([cell(r, map.bankpartner), cell(r, map.memo2), cell(r, map.memo), cell(r, map.memo3)]), item: String(cell(r, map.item) ?? '').trim(),
        partnerName: String(cell(r, map.partner) ?? '').trim(), bankPartner: String(cell(r, map.bankpartner) ?? '').trim(), bizNo: bizDigits(cell(r, map.bizno)),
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
    [/카드결제|카드대금|결제대금/, null, '253'], [/국민연금|국민건강|건강보험|고용보험|산재보험|4대보험|사회보험/, null, '811'], [/보험|화재/, null, '821'], [/주유|유류|요소수|에너지|칼텍스|s-oil|에쓰오일|오일뱅크|주차|하이패스|hipass|통행료|도로공사/, null, '822'],
    [/택시|카카오t|코레일|ktx|srt|버스|항공|여비/, null, '812'], [/국세|세무서|지방세|소득세|부가세|원천세|구청|시청|과태료/, null, '817'],
    [/국민연금|건강보험|고용보험|산재|4대보험|사회보험/, null, '811'], [/임대료|(^|[^\d])월세|관리비/, null, '819'],
    [/택배|퀵|운송|운임|cj대한통운|우체국/, null, '824'], [/광고|네이버광고|구글|페이스북|메타/, null, '833'],
    [/식대|식비|회식|식당|음식|커피|카페|스타벅스|배달|편의점|마트|김밥|치킨|베이커리/, null, '811'], [/문구|오피스|다이소|쿠팡|소모품/, null, '830'],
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
    if (type === 'bank' && partner) {
      // 외상 거래가 있던 거래처면 외상 회수·지급, 아니면 그 거래처에 지난번 쓴 계정
      if (dir === 'in' && hints.arPartners && hints.arPartners.includes(partner.id)) return { code: '108', why: '거래처 외상 회수' };
      if (dir === 'out' && hints.apPartners && hints.apPartners.includes(partner.id)) return { code: '251', why: '거래처 외상 지급' };
      const pa = hints.partnerAccounts && hints.partnerAccounts[partner.id];
      if (pa && pa[dir]) return { code: pa[dir], why: '거래처 이전 입력' };
    }
    if (type !== 'bank' && partner && hints.partnerAccounts && hints.partnerAccounts[partner.id] && hints.partnerAccounts[partner.id][dir]) return { code: hints.partnerAccounts[partner.id][dir], why: '거래처 이전 입력' };
    for (const [re, inC, outC] of BUILTIN) {
      if (re.test(memo)) { const c = dir === 'in' ? inC : outC; if (c) return { code: c, why: '키워드' }; }
    }
    if (type === 'invoice_sale') return { code: hints.defaultSale || '401', why: '기본' };
    if (type === 'invoice_purchase') return { code: hints.defaultPurchase || '146', why: '기본' };
    if (type === 'bank' && partner && partner.id) return { code: dir === 'in' ? '108' : '251', why: '거래처 외상' };
    return { code: '', why: '' };
  }

  return { FIELDS, TYPE_FIELDS, FIELD_LABEL, TYPE_LABEL, detectHeader, guessType, autoMap, parseDate, parseAmount, buildRows, suggestAccount, norm, bizDigits, coreName, matchPartner, partnerNameOk, joinMemo, splitBankText, ruleKeyword };
});
