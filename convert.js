// Bank CSV -> QIF / OFX / simple CSV. Pure functions, no network.
(function (g) {
  'use strict';
  function decode(buf) {
    const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf);
    if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) { return new TextDecoder('windows-1252').decode(buf); }
  }
  function parseCSV(text, d) {
    const rows = []; let row = [], f = '', q = false;
    text = text.replace(/^﻿/, '');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; }
        else f += c;
      } else if (c === '"' && f.trim() === '') { q = true; f = ''; }
      else if (c === d) { row.push(f); f = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(f); rows.push(row); row = []; f = '';
      } else f += c;
    }
    if (q) throw new Error('A quoted field is never closed; the file looks damaged.');
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    return rows.map(r => r.map(x => x.trim())).filter(r => r.some(x => x !== ''));
  }
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter(Boolean).slice(0, 30);
    let best = ',', score = 0;
    for (const d of [',', ';', '\t', '|']) {
      const counts = lines.map(l => l.replace(/"[^"]*"/g, '').split(d).length - 1);
      const s = counts.filter(n => n > 0).length * 1000 + counts.reduce((a, b) => a + b, 0);
      if (s > score) { best = d; score = s; }
    }
    return best;
  }
  // Lower case without accents, so "Débit" matches "debit".
  const fold = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  function detectHeaderRow(rows) {
    for (let i = 0; i < Math.min(rows.length, 25); i++) {
      const j = fold(rows[i].join('|'));
      if (/date|datum|fecha|buchungstag|bokforingsdag|(^|\|)data(\||\b)/.test(j) && /amount|debit|credit|money|paid|betrag|importe|importo|montant|valor|value|bedrag|belopp|cargo.*abono|soll.*haben|dare.*avere|addebit|gross.*fee.*net/.test(j)) return i;
    }
    return 0;
  }
  function guessColumns(header) {
    const h = header.map(fold);
    const ind = /debit.?\/.?credit|credit.?\/.?debit|dr.?\/.?cr|cr.?\/.?dr|indicator/;
    const find = (...res) => {
      for (const re of res) { const i = h.findIndex(x => re.test(x)); if (i >= 0) return i; }
      return -1;
    };
    let amount = find(/^amount/, /amount|betrag|importe|importo|montant|bedrag|^belopp/, /^valor( ?\(.*)?$/);
    // PayPal-style Gross / Fee / Net: Net is what moved the balance.
    if (amount < 0 && find(/^gross$/) >= 0 && find(/^fee$/) >= 0) amount = find(/^net$/);
    const payee = find(/payee|merchant|counterparty|empfanger|beguenstigter|begunstigter|^naam|^name$|^mottagare/, /description|narrative|details|libelle|concepto|descrizione|descricao|verwendungszweck|^rubrik/, /name|reference/);
    // With a separate payee column, the description is still worth keeping.
    let memo = find(/memo|notes|mededelingen/);
    if (memo < 0) memo = h.findIndex((x, i) => i !== payee && /^(description|narrative|details|libelle|concepto|descrizione|descricao|verwendungszweck)$/.test(x));
    if (memo < 0) memo = find(/^reference/);
    return {
      date: find(/transaction date/, /^date/, /date|datum|fecha|buchungstag|bokforingsdag/, /^data( |$)/),
      amount: amount,
      debit: amount >= 0 ? -1 : find(/debit|money out|paid out|withdrawal|^dare\b|^addebit|^cargos?\b|^soll$/),
      credit: amount >= 0 ? -1 : find(/credit|money in|paid in|deposit|^avere\b|^accredit|^abonos?\b|^haben$/),
      direction: amount >= 0 ? find(/debit.?\/.?credit|credit.?\/.?debit|dr.?\/.?cr|cr.?\/.?dr|indicator|^af.?bij$|^soll ?\/ ?haben|^s ?\/ ?h$/) : -1,
      payee, memo
    };
  }
  const MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  // order: 'DMY' | 'MDY' | 'YMD'. Returns 'YYYY-MM-DD' or null.
  function parseDate(s, order) {
    s = String(s).trim().replace(/(?:,\s*|\s+|T)\d{1,2}:\d{2}.*$/, '');
    let y, m, d, x;
    if ((x = s.match(/^(\d{4})(\d{2})(\d{2})$/))) [, y, m, d] = x;
    else if ((x = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) [, y, m, d] = x;
    else if ((x = s.match(/^(\d{1,2})[ \-]([A-Za-z]{3,9})[ ,\-]+(\d{2}|\d{4})$/))) { d = x[1]; m = MONTHS.indexOf(x[2].slice(0, 3).toLowerCase()) + 1; y = x[3]; }
    else if ((x = s.match(/^([A-Za-z]{3,9}) (\d{1,2}),? (\d{4})$/))) { m = MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()) + 1; d = x[2]; y = x[3]; }
    else if ((x = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/))) {
      if (order === 'DMY') [, d, m, y] = x; else if (order === 'MDY') [, m, d, y] = x; else return null;
    } else return null;
    y = Number(y); m = Number(m); d = Number(d);
    if (y < 100) y += 2000;
    const t = new Date(Date.UTC(y, m - 1, d));
    if (m < 1 || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  }
  // Returns 'DMY', 'MDY', or '' when the data cannot settle it.
  function detectDateOrder(values) {
    const v = values.filter(Boolean);
    const numeric = v.filter(s => /^\d{1,2}[-\/.]\d{1,2}[-\/.](\d{2}|\d{4})/.test(s));
    if (!numeric.length) return 'DMY'; // order is irrelevant for ISO / month-name dates
    let a = false, b = false;
    for (const s of numeric) {
      const [p, q] = s.split(/[-\/.]/).map(Number);
      if (p > 12) a = true;
      if (q > 12) b = true;
    }
    return a === b ? '' : (a ? 'DMY' : 'MDY');
  }
  // Returns '.', ',', or '' when ambiguous.
  function detectDecimal(values) {
    let dot = false, comma = false, unclear = false;
    for (const raw of values) {
      const s = String(raw).replace(/[^\d.,]/g, '');
      const both = s.match(/([.,])\d*$/);
      if (!both) continue;
      const sep = both[1], tail = s.length - s.lastIndexOf(sep) - 1;
      const other = sep === '.' ? ',' : '.';
      if (s.includes(other) || tail !== 3) {
        if (s.split(sep).length > 2) { if (sep === '.') comma = true; else dot = true; }
        else if (sep === '.') dot = true; else comma = true;
      } else if (s.split(sep).length > 2) { if (sep === '.') comma = true; else dot = true; }
      else unclear = true;
    }
    if (dot && comma) return '';
    if (dot) return '.';
    if (comma) return ',';
    return unclear ? '' : '.';
  }
  // Returns integer cents, or null.
  function parseAmount(raw, dec) {
    let s = String(raw).trim().replace(/−/g, '-');
    let sign = 1;
    if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1); }
    if (/\bDR$/i.test(s)) sign = -1;
    s = s.replace(/\s*(CR|DR)$/i, '').replace(/^([+-]?)(?:[A-Z]{3}(?![A-Za-z])|(?:R|A|C|S|NZ|HK|US)(?=\$))|(?<![A-Za-z])[A-Z]{3}$/g, '$1').replace(/[$£€¥₹\s'’]/g, '');
    if (/^-|-$/.test(s)) sign = -1;
    s = s.replace(/^[+-]|-$/g, '');
    const th = dec === ',' ? '\\.' : ',', dp = dec === ',' ? ',' : '\\.';
    const re = new RegExp(`^(\\d{1,3}(${th}\\d{2,3})+|\\d*)(${dp}(\\d{2}00+|\\d{0,2}))?$`);
    if (!re.test(s) || !/\d/.test(s)) return null;
    const [i, f = ''] = s.split(dec === ',' ? ',' : '.').map((p, n) => n === 0 ? p.replace(/[.,]/g, '') : p);
    return sign * (Number(i || 0) * 100 + Number((f + '00').slice(0, 2)));
  }
  function money(c) {
    const a = Math.abs(c);
    return (c < 0 ? '-' : '') + Math.floor(a / 100) + '.' + String(a % 100).padStart(2, '0');
  }
  // rows: data rows only. opts: {cols, dateOrder, decimal, flip}
  function toTransactions(rows, opts) {
    const c = opts.cols, tx = [], errors = [];
    rows.forEach((r, n) => {
      const get = i => (i >= 0 && r[i] !== undefined ? r[i] : '');
      const date = parseDate(get(c.date), opts.dateOrder);
      let cents = null;
      if (c.amount >= 0) cents = parseAmount(get(c.amount), opts.decimal);
      else {
        const d = get(c.debit), k = get(c.credit);
        const dv = d ? parseAmount(d, opts.decimal) : 0, kv = k ? parseAmount(k, opts.decimal) : 0;
        if ((d || k) && dv !== null && kv !== null && !(dv && kv)) cents = Math.abs(kv) - Math.abs(dv);
      }
      let why = '';
      if (c.direction >= 0 && cents !== null) {
        const w = get(c.direction).toLowerCase().replace(/\./g, '');
        if (/^(d|dr|db|dbit|debit|af|s|soll)$/.test(w)) cents = -Math.abs(cents);
        else if (/^(c|cr|crdt|credit|bij|h|haben)$/.test(w)) cents = Math.abs(cents);
        else { cents = null; why = 'unrecognised debit/credit mark'; }
      }
      if (!date || cents === null) {
        errors.push({ row: n + 1, why: !date ? 'unreadable date' : why || 'unreadable amount', text: r.join(' | ') });
        return;
      }
      if (opts.flip) cents = -cents;
      tx.push({ date, cents: cents || 0, payee: get(c.payee), memo: get(c.memo) });
    });
    return { tx, errors };
  }
  const line = s => String(s).replace(/[\r\n\t]+/g, ' ');
  function toQIF(tx, type) {
    return '!Type:' + (type === 'CREDITCARD' ? 'CCard' : 'Bank') + '\r\n' + tx.map(t => {
      const [y, m, d] = t.date.split('-');
      return [`D${m}/${d}/${y}`, `T${money(t.cents)}`, `P${line(t.payee)}`]
        .concat(t.memo ? [`M${line(t.memo)}`] : [], ['^']).join('\r\n');
    }).join('\r\n') + '\r\n';
  }
  function hash(s) { // two FNV-1a passes; only needs to be stable across re-imports
    let a = 0x811c9dc5, b = 0x01000193;
    for (let i = 0; i < s.length; i++) {
      a = Math.imul(a ^ s.charCodeAt(i), 0x01000193);
      b = Math.imul(b ^ s.charCodeAt(i), 0x85ebca6b);
    }
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
  const esc = s => line(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  // meta: {type, currency, account, bank, balance (cents)}
  function toOFX(tx, meta) {
    const dates = tx.map(t => t.date.replace(/-/g, '') + '120000').sort();
    const first = dates[0], last = dates[dates.length - 1];
    const seen = {};
    const body = tx.map(t => {
      const key = [t.date, t.cents, t.payee, t.memo].join('|');
      seen[key] = (seen[key] || 0) + 1;
      const name = t.payee || t.memo || 'Unknown';
      // NAME holds 32 characters. Repeat text in MEMO only if NAME had to cut it: some programs show both.
      const extra = (name.length > 32 ? [t.payee, t.memo] : [t.payee ? t.memo : '']).filter(Boolean).join(' - ');
      return `<STMTTRN>\n<TRNTYPE>${t.cents < 0 ? 'DEBIT' : 'CREDIT'}\n<DTPOSTED>${t.date.replace(/-/g, '')}120000\n` +
        `<TRNAMT>${money(t.cents)}\n<FITID>${hash(key)}-${seen[key]}\n<NAME>${esc(name.slice(0, 32))}\n` +
        (extra ? `<MEMO>${esc(extra.slice(0, 255))}\n` : '') + '</STMTTRN>\n';
    }).join('');
    const cc = meta.type === 'CREDITCARD';
    const acct = esc(meta.account || '000000');
    const from = cc ? `<CCACCTFROM>\n<ACCTID>${acct}\n</CCACCTFROM>`
      : `<BANKACCTFROM>\n<BANKID>${esc(meta.bank || '000000')}\n<ACCTID>${acct}\n<ACCTTYPE>${meta.type || 'CHECKING'}\n</BANKACCTFROM>`;
    const status = '<STATUS>\n<CODE>0\n<SEVERITY>INFO\n</STATUS>\n';
    return 'OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nSECURITY:NONE\nENCODING:UTF-8\nCHARSET:NONE\n' +
      'COMPRESSION:NONE\nOLDFILEUID:NONE\nNEWFILEUID:NONE\n\n<OFX>\n<SIGNONMSGSRSV1>\n<SONRS>\n' + status +
      `<DTSERVER>${last}\n<LANGUAGE>ENG\n</SONRS>\n</SIGNONMSGSRSV1>\n` +
      `<${cc ? 'CREDITCARD' : 'BANK'}MSGSRSV1>\n<${cc ? 'CC' : ''}STMTTRNRS>\n<TRNUID>1\n` + status +
      `<${cc ? 'CC' : ''}STMTRS>\n<CURDEF>${esc(meta.currency || 'USD')}\n${from}\n<BANKTRANLIST>\n<DTSTART>${first}\n<DTEND>${last}\n` +
      body + `</BANKTRANLIST>\n<LEDGERBAL>\n<BALAMT>${money(meta.balance || 0)}\n<DTASOF>${last}\n</LEDGERBAL>\n` +
      `</${cc ? 'CC' : ''}STMTRS>\n</${cc ? 'CC' : ''}STMTTRNRS>\n</${cc ? 'CREDITCARD' : 'BANK'}MSGSRSV1>\n</OFX>\n`;
  }
  // MT940 only allows a small character set.
  function swift(s) {
    const map = { 'ä': 'ae', 'ö': 'oe', 'ü': 'ue', 'Ä': 'Ae', 'Ö': 'Oe', 'Ü': 'Ue', 'ß': 'ss', 'ø': 'o', 'Ø': 'O', 'ł': 'l', 'Ł': 'L', 'æ': 'ae', '&': '+', '_': '-' };
    return String(s).replace(/[äöüÄÖÜßøØłŁæ&_]/g, c => map[c]).normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9\/\-?:().,'+ ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  // meta: {currency, account, balance (closing, cents)}. Opening balance is closing minus the entries.
  function toMT940(tx, meta) {
    const sorted = tx.slice().sort((a, b) => a.date.localeCompare(b.date));
    const ymd = d => d.slice(2, 4) + d.slice(5, 7) + d.slice(8, 10);
    const amt = c => money(Math.abs(c)).replace('.', ',');
    const bal = (c, d) => (c < 0 ? 'D' : 'C') + ymd(d) + meta.currency + amt(c);
    const opening = meta.balance - sorted.reduce((a, t) => a + t.cents, 0);
    const out = [':20:STATEMENT', ':25:' + swift(meta.account).slice(0, 35), ':28C:1/1',
      ':60F:' + bal(opening, sorted[0].date)];
    for (const t of sorted) {
      out.push(`:61:${ymd(t.date)}${t.date.slice(5, 7)}${t.date.slice(8, 10)}${t.cents < 0 ? 'D' : 'C'}${amt(t.cents)}NMSCNONREF`);
      const info = swift([t.payee, t.memo].filter(Boolean).join(' ')).slice(0, 390);
      // A continuation line must not look like a new field or the end of the message.
      const lines = (info.match(/.{1,65}/g) || []).map((l, i) => i ? l.replace(/^[:\-]/, '.') : l);
      if (lines.length) out.push(':86:' + lines.join('\r\n'));
    }
    out.push(':62F:' + bal(meta.balance, sorted[sorted.length - 1].date), '-');
    return out.join('\r\n') + '\r\n';
  }
  function toCSV(tx) {
    const q = s => {
      s = String(s);
      if (/^[=+\-@]/.test(s)) s = "'" + s; // stop spreadsheet formula injection
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    return 'Date,Amount,Payee,Description\r\n' +
      tx.map(t => [t.date, money(t.cents), q(t.payee), q(t.memo)].join(',')).join('\r\n') + '\r\n';
  }
  // CAMT.053 (ISO 20022 XML statement) -> the same header + rows shape a CSV gives.
  function isCAMT(text) { return /^\s*</.test(text) && /camt\.05\d|BkToCstmr/.test(text); }
  function parseCAMT(text) {
    const doc = new DOMParser().parseFromString(text.trim(), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('This XML file is damaged and could not be read.');
    const kids = (el, name) => el ? Array.from(el.children).filter(c => c.localName === name) : [];
    const at = (el, path) => path.split('/').reduce((e, n) => kids(e, n)[0], el);
    const val = (el, path) => { const e = at(el, path); return e ? e.textContent.replace(/\s+/g, ' ').trim() : ''; };
    const stmts = kids(at(doc.documentElement, 'BkToCstmrStmt'), 'Stmt');
    if (!stmts.length) throw new Error('Only CAMT.053 statements are supported (not CAMT.052 or CAMT.054).');
    const rows = [['Date', 'Amount', 'Payee', 'Memo']], accounts = new Set(), currencies = new Set();
    let skipped = 0, closing = '', checked = 0, off = 0;
    for (const st of stmts) {
      accounts.add(val(st, 'Acct/Id/IBAN') || val(st, 'Acct/Id/Othr/Id'));
      // Does opening balance + booked entries equal closing balance? Counted in integer cents.
      const cents = el => Math.round(Number(val(el, 'Amt')) * 100) * (val(el, 'CdtDbtInd') === 'DBIT' ? -1 : 1);
      const balance = code => kids(st, 'Bal').find(b => val(b, 'Tp/CdOrPrtry/Cd') === code);
      const first = balance('OPBD') || balance('PRCD'), last = balance('CLBD');
      if (first && last) {
        const booked = kids(st, 'Ntry').filter(n => (val(n, 'Sts/Cd') || val(n, 'Sts') || 'BOOK') === 'BOOK');
        const gap = cents(last) - cents(first) - booked.reduce((a, n) => a + cents(n), 0);
        if (Number.isFinite(gap)) { checked++; if (gap !== 0) off++; }
      }
      for (const bal of kids(st, 'Bal')) {
        if (val(bal, 'Tp/CdOrPrtry/Cd') === 'CLBD') closing = (val(bal, 'CdtDbtInd') === 'DBIT' ? '-' : '') + twoPlaces(val(bal, 'Amt'));
      }
      for (const n of kids(st, 'Ntry')) {
        const status = val(n, 'Sts/Cd') || val(n, 'Sts');
        if (status && status !== 'BOOK') { skipped++; continue; }
        const amt = at(n, 'Amt'), way = val(n, 'CdtDbtInd');
        if (amt && amt.getAttribute('Ccy')) currencies.add(amt.getAttribute('Ccy'));
        const details = kids(n, 'NtryDtls').flatMap(d => kids(d, 'TxDtls'));
        const memo = [];
        let payee = '';
        if (details.length === 1) {
          const who = way === 'DBIT' ? 'Cdtr' : 'Dbtr', parties = at(details[0], 'RltdPties');
          payee = val(parties, who + '/Nm') || val(parties, who + '/Pty/Nm');
          memo.push(...kids(at(details[0], 'RmtInf'), 'Ustrd').map(u => u.textContent.trim()),
            val(details[0], 'RmtInf/Strd/CdtrRefInf/Ref'));
        } else if (details.length > 1) memo.push('Batch of ' + details.length);
        const note = val(n, 'AddtlNtryInf'), words = memo.filter(Boolean).join(' ');
        // A missing or unknown direction leaves the amount unreadable, so the row is reported, not guessed.
        const amount = way === 'CRDT' ? twoPlaces(val(n, 'Amt')) : way === 'DBIT' ? '-' + twoPlaces(val(n, 'Amt')) : '?';
        const date = (val(n, 'BookgDt/Dt') || val(n, 'BookgDt/DtTm') || val(n, 'ValDt/Dt')).slice(0, 10);
        rows.push([date, amount, payee || note || words, payee ? [words, note].filter(Boolean).join(' ') : (note ? words : '')]);
      }
    }
    if (accounts.size > 1 || currencies.size > 1) throw new Error('This file holds more than one account or currency. Export one account at a time.');
    const balanceCheck = off ? 'mismatch' : checked === stmts.length ? 'ok' : '';
    return { rows, skipped, closing, balanceCheck, currency: [...currencies][0] || '' };
  }
  function twoPlaces(s) { // "5" -> "5.00", "1.50000" -> "1.50"; real extra precision is left to be rejected
    const m = /^(\d+)(?:\.(\d*?)0*)?$/.exec(s);
    return m ? m[1] + '.' + (m[2] || '').padEnd(2, '0') : s;
  }

  // MT940 (SWIFT text statement) -> the same shape parseCAMT returns.
  function isMT940(text) { return /^:20:/m.test(text) && /^:6[02][FM]:/m.test(text); }
  function parseMT940(text) {
    const fields = [];
    let open = false;
    for (const line of text.split(/\r\n|\r|\n/)) {
      const m = /^:(\d\d[A-Z]?):(.*)$/.exec(line);
      if (m) { fields.push({ tag: m[1], lines: [m[2]] }); open = true; }
      else if (/^(-|\{)/.test(line) && (/^-\}?\s*(\{.*)?$/.test(line) || /^\{\d:/.test(line))) open = false; // message envelope
      else if (open && line) fields[fields.length - 1].lines.push(line);
    }
    const num = s => { const m = /^(\d+),(\d{0,2})$/.exec(s); return m ? Number(m[1]) * 100 + Number((m[2] + '00').slice(0, 2)) : NaN; };
    const plain = c => (c < 0 ? '-' : '') + (Math.abs(c) / 100).toFixed(2);
    const rows = [['Date', 'Amount', 'Payee', 'Memo']], accounts = new Set(), currencies = new Set();
    let opening = null, sum = 0, checked = 0, off = 0, statements = 0, closing = '', last = null;
    for (const f of fields) {
      const first = f.lines[0].trim();
      if (f.tag === '20') { statements++; opening = null; sum = 0; last = null; }
      else if (f.tag === '25') accounts.add(first);
      else if (/^6[02][FM]$/.test(f.tag)) {
        const m = /^([CD])\d{6}([A-Z]{3})([\d,]+)$/.exec(first);
        if (!m) throw new Error('A balance line in this MT940 file could not be read.');
        currencies.add(m[2]);
        const cents = num(m[3]) * (m[1] === 'D' ? -1 : 1);
        if (f.tag[1] === '0') { opening = cents; sum = 0; }
        else {
          closing = plain(cents);
          const gap = cents - opening - sum;
          if (opening !== null && Number.isFinite(gap)) { checked++; if (gap !== 0) off++; }
        }
        last = null;
      } else if (f.tag === '61') {
        // value date, optional booking date, C/D/RC/RD, optional funds letter, amount, type code, reference
        const m = /^(\d{6})(\d{4}| {4})?(R?[CD])[A-Z]?(\d+,\d{0,2})(?:[A-Z][A-Z0-9]{3})?(.*)$/.exec(first);
        if (!m) { rows.push(['?', '?', first, '']); sum = NaN; last = null; continue; }
        const cents = num(m[4]) * (m[3] === 'C' || m[3] === 'RD' ? 1 : -1);
        sum += cents;
        const ref = m[5].split('//')[0].replace(/^NONREF$/, '');
        last = [mtDate(m[1], m[2]), plain(cents), f.lines.slice(1).join(' ').trim() || ref, ''];
        rows.push(last);
      } else if (f.tag === '86' && last) {
        const info = mtInfo(f.lines);
        if (info.payee) { last[2] = info.payee; last[3] = info.memo; }
        else if (info.memo) { last[2] = info.memo; last[3] = ''; }
        last = null;
      }
    }
    if (accounts.size > 1 || currencies.size > 1) throw new Error('This file holds more than one account or currency. Export one account at a time.');
    const balanceCheck = off ? 'mismatch' : checked && checked === statements ? 'ok' : '';
    return { rows, skipped: 0, closing, balanceCheck, currency: [...currencies][0] || '' };
  }
  function mtDate(value, booked) {
    let year = 2000 + Number(value.slice(0, 2));
    booked = (booked || '').trim();
    const md = booked || value.slice(2);
    if (booked) { // the booking date has no year: it may fall across New Year from the value date
      const gap = Number(booked.slice(0, 2)) - Number(value.slice(2, 4));
      if (gap > 6) year--; else if (gap < -6) year++;
    }
    return `${year}-${md.slice(0, 2)}-${md.slice(2)}`;
  }
  function mtInfo(lines) {
    const joined = lines.join('');
    if (/^\d{3}\?\d\d/.test(joined)) { // German structured form: ?20-29, ?60-63 purpose, ?32-33 name
      const parts = joined.split(/\?(?=\d\d)/).slice(1).map(p => [Number(p.slice(0, 2)), p.slice(2)]);
      const pick = test => parts.filter(p => test(p[0])).map(p => p[1]).join('').trim();
      return { payee: pick(n => n === 32 || n === 33), memo: pick(n => (n >= 20 && n <= 29) || (n >= 60 && n <= 63)) || pick(n => n === 0) };
    }
    const named = /\/NAME\/([^/]+)/.exec(joined);
    return { payee: named ? named[1].trim() : '', memo: lines.join(' ').replace(/\s+/g, ' ').trim() };
  }

  g.BankCSV = { isMT940, parseMT940, isCAMT, parseCAMT, decode, parseCSV, detectDelimiter, detectHeaderRow, guessColumns, parseDate, detectDateOrder,
    detectDecimal, parseAmount, money, toTransactions, toQIF, toOFX, toMT940, toCSV };
})(window);
