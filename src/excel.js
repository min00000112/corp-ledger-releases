'use strict';
const ExcelJS = require('exceljs');

// sheets: [{name, title?, subtitle?, columns:[{header,key,width,type:'money'|'text'|'date'}], rows:[{...}], totalRowKeys?:[]}]
async function exportWorkbook(filePath, sheets, company) {
  const wb = new ExcelJS.Workbook();
  wb.creator = '법인장부';
  wb.created = new Date();
  for (const s of sheets) {
    const ws = wb.addWorksheet(s.name.slice(0, 31).replace(/[\\/*?:[\]]/g, '_'), { views: [{ state: 'frozen', ySplit: 0 }] });
    let r = 1;
    const ncol = s.columns.length;
    if (s.title) {
      ws.mergeCells(r, 1, r, ncol);
      const c = ws.getCell(r, 1);
      c.value = s.title; c.font = { bold: true, size: 14 }; c.alignment = { horizontal: 'center' };
      r++;
      const sub = [company, s.subtitle].filter(Boolean).join('   ');
      if (sub) {
        ws.mergeCells(r, 1, r, ncol);
        ws.getCell(r, 1).value = sub; ws.getCell(r, 1).alignment = { horizontal: 'center' };
        ws.getCell(r, 1).font = { color: { argb: 'FF666666' } };
        r++;
      }
      r++;
    }
    const headerRow = ws.getRow(r);
    s.columns.forEach((col, i) => {
      const c = headerRow.getCell(i + 1);
      c.value = col.header;
      c.font = { bold: true };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF7' } };
      c.alignment = { horizontal: 'center', vertical: 'middle' };
      c.border = { bottom: { style: 'thin', color: { argb: 'FF8899AA' } } };
      ws.getColumn(i + 1).width = col.width || (col.type === 'money' ? 16 : 14);
    });
    ws.views = [{ state: 'frozen', ySplit: r }];
    r++;
    for (const row of s.rows) {
      const xr = ws.getRow(r);
      s.columns.forEach((col, i) => {
        const c = xr.getCell(i + 1);
        let v = row[col.key];
        if (col.type === 'money') {
          v = v === '' || v === null || v === undefined ? null : Number(v);
          c.numFmt = '#,##0;[Red]-#,##0';
        }
        c.value = v ?? null;
      });
      if (row._bold) xr.font = { bold: true };
      if (row._fill) xr.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F5F8' } }; });
      r++;
    }
  }
  await wb.xlsx.writeFile(filePath);
}
module.exports = { exportWorkbook };
