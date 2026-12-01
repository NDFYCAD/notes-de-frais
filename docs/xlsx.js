/* Notes de frais - Cartesyane Conseil
   Fabrication d'un fichier Excel (.xlsx) d'une feuille, sans bibliothèque : XML de la feuille dans un zip non compressé.
   Xlsx.fichier(lignes, nomFeuille) -> Blob. Les nombres restent des nombres, le reste du texte. */
(function (global) {
  'use strict';
  const enc = new TextEncoder();
  const xml = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const col = i => { let s = ''; i++; while (i) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };

  /* CRC-32 (exigé par le format zip) */
  const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

  /* Zip « stocké » (sans compression) */
  function zip(fichiers) {
    const parts = [], centre = []; let offset = 0;
    const u16 = v => [v & 255, (v >>> 8) & 255], u32 = v => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
    fichiers.forEach(f => {
      const nom = enc.encode(f.nom), data = enc.encode(f.contenu), crc = crc32(data);
      const commun = [...u16(20), ...u16(0x0800), ...u16(0), ...u16(0), ...u16(0x21), ...u32(crc), ...u32(data.length), ...u32(data.length), ...u16(nom.length), ...u16(0)];
      const local = new Uint8Array([...u32(0x04034b50), ...commun]);
      parts.push(local, nom, data);
      centre.push(new Uint8Array([...u32(0x02014b50), ...u16(20), ...commun, ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(offset)]), nom);
      offset += local.length + nom.length + data.length;
    });
    const tailleCentre = centre.reduce((s, b) => s + b.length, 0);
    const fin = new Uint8Array([...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(fichiers.length), ...u16(fichiers.length), ...u32(tailleCentre), ...u32(offset), ...u16(0)]);
    return new Blob([...parts, ...centre, fin], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  function fichier(lignes, nomFeuille) {
    const rows = lignes.map((l, r) => '<row r="' + (r + 1) + '">' + l.map((v, c) => {
      const ref = col(c) + (r + 1);
      if (v === '' || v == null) return '';
      if (typeof v === 'number' && isFinite(v)) return '<c r="' + ref + '"' + (r === 0 ? ' s="1"' : '') + '><v>' + v + '</v></c>';
      return '<c r="' + ref + '" t="inlineStr"' + (r === 0 ? ' s="1"' : '') + '><is><t xml:space="preserve">' + xml(v) + '</t></is></c>';
    }).join('') + '</row>').join('');
    const nb = Math.max(...lignes.map(l => l.length));
    const largeurs = '<cols>' + Array.from({ length: nb }, (_, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + (i === 4 ? 42 : 14) + '" customWidth="1"/>').join('') + '</cols>';
    const H = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    return zip([
      { nom: '[Content_Types].xml', contenu: H + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>' },
      { nom: '_rels/.rels', contenu: H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>' },
      { nom: 'xl/workbook.xml', contenu: H + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets><sheet name="' + xml(nomFeuille || 'Feuil1').slice(0, 31) + '" sheetId="1" r:id="rId1"/></sheets></workbook>' },
      { nom: 'xl/_rels/workbook.xml.rels', contenu: H + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>' },
      { nom: 'xl/styles.xml', contenu: H + '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
        '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
        '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
        '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
        '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
        '<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>' +
        '</styleSheet>' },
      { nom: 'xl/worksheets/sheet1.xml', contenu: H + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' + largeurs + '<sheetData>' + rows + '</sheetData></worksheet>' }
    ]);
  }

  global.Xlsx = { fichier, zip, crc32 };
})(typeof window !== 'undefined' ? window : globalThis);
