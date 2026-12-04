'use strict';
// 엑셀/CSV 파일을 표(2차원 배열)로 읽기. 날짜는 'YYYY-MM-DD HH:MM:SS' 문자열로 변환.
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');

const pad = (n) => String(n).padStart(2, '0');
function dateStr(d, utc) {
  if (utc) return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
function trimRows(rows) {
  // 뒤쪽 빈 행·빈 열 정리
  const out = rows.map((r) => r.map((v) => (v === undefined || v === null ? '' : v)));
  while (out.length && out[out.length - 1].every((v) => v === '')) out.pop();
  return out.slice(0, 20000);
}

async function readXlsx(file) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(file);
  return wb.worksheets.map((ws) => {
    const rows = [];
    ws.eachRow({ includeEmpty: true }, (row, rn) => {
      const arr = [];
      row.eachCell({ includeEmpty: true }, (cell, cn) => {
        let v = cell.value;
        if (v && typeof v === 'object') {
          if (v instanceof Date) v = dateStr(v, true);
          else if (v.richText) v = v.richText.map((t) => t.text).join('');
          else if ('result' in v) v = v.result instanceof Date ? dateStr(v.result, true) : v.result;
          else if (v.text) v = v.text;
          else v = String(v);
        }
        arr[cn - 1] = v;
      });
      rows[rn - 1] = arr;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
    return { name: ws.name, rows: trimRows(rows) };
  });
}

function readXls(file) {
  // 구형 .xls (은행·홈택스 내려받기 파일)
  const XLSX = require('xlsx');
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: true });
  return wb.SheetNames.map((n) => {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' })
      .map((r) => r.map((v) => (v instanceof Date ? dateStr(v, false) : v)));
    return { name: n, rows: trimRows(rows) };
  });
}

function decodeText(buf) {
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return buf.slice(3).toString('utf8');
  const u = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (!u.includes('�')) return u;
  return new TextDecoder('euc-kr').decode(buf); // 국내 은행 CSV는 대개 EUC-KR(CP949)
}
function parseCsv(text) {
  const delim = (text.split('\n')[0].match(/\t/g) || []).length > (text.split('\n')[0].match(/,/g) || []).length ? '\t' : ',';
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur.replace(/\r$/, '')); rows.push(row); row = []; cur = ''; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

async function readTable(file) {
  const ext = path.extname(file).toLowerCase();
  const buf = fs.readFileSync(file);
  // 일부 은행은 .xls 확장자로 HTML 표를 내려줌 → SheetJS가 처리
  if (ext === '.csv' || ext === '.txt') return [{ name: path.basename(file), rows: trimRows(parseCsv(decodeText(buf))) }];
  if (ext === '.xlsx' || ext === '.xlsm') {
    try { return await readXlsx(file); } catch { return readXls(file); }
  }
  return readXls(file);
}

module.exports = { readTable, parseCsv, decodeText };
