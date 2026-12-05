(function () {
  'use strict';
  const B = window.BankCSV, $ = id => document.getElementById(id);
  let text = '', rows = [], result = null;
  const FIELDS = ['date', 'amount', 'debit', 'credit', 'direction', 'payee', 'memo'];

  function load(t) {
    text = t;
    $('fatal').textContent = '';
    $('camtnote').textContent = '';
    $('skip').checked = false;
    $('currency').value = 'USD';
    $('balance').value = '';
    let camt = null;
    try {
      if (B.isCAMT(t)) { camt = B.parseCAMT(t); camt.kind = 'CAMT.053'; rows = camt.rows; }
      else if (B.isMT940(t)) { camt = B.parseMT940(t); camt.kind = 'MT940'; rows = camt.rows; }
      else rows = t.trim() ? B.parseCSV(t, B.detectDelimiter(t)) : [];
    }
    catch (e) { rows = []; $('fatal').textContent = e.message; }
    if (/^(PK\u0003\u0004|%PDF|\u00d0\u00cf\u0011)/.test(t)) {
      rows = [];
      $('fatal').textContent = 'This looks like an Excel or PDF file, not a CSV. Export CSV from your bank, or use "Save as CSV" in your spreadsheet.';
    } else if (t.trim() && rows.length < 2 && !$('fatal').textContent) {
      $('fatal').textContent = 'No data rows found. A header row and at least one transaction are needed.';
    }
    $('setup').hidden = rows.length < 2;
    $('output').hidden = rows.length < 2;
    if (rows.length < 2) return;
    $('header').value = camt ? 1 : B.detectHeaderRow(rows) + 1;
    columns();
    // A header such as "Bedrag (EUR)" names the currency.
    const named = /(?:amount|betrag|bedrag|montant|importe)\b.*\((EUR|GBP|USD|CHF|SEK|NOK|DKK|PLN|CAD|AUD)\)/i.exec(rows[headerIndex()].join('|'));
    if (!camt && named) $('currency').value = named[1].toUpperCase();
    // Or a currency column that holds the same 3-letter code on every row.
    const at = rows[headerIndex()].findIndex(h => /^(currency|währung|waehrung|devise|divisa|moneda|munt|valuta)$/i.test(h));
    const codes = new Set(at < 0 ? [] : rows.slice(headerIndex() + 1).map(r => (r[at] || '').toUpperCase()).filter(Boolean));
    if (!camt && codes.size === 1 && /^[A-Z]{3}$/.test([...codes][0])) $('currency').value = [...codes][0];
    if (!camt && codes.size > 1) $('camtnote').textContent = 'WARNING: this file holds more than one currency. The output can name only one; export one currency at a time.';
    if (!camt) return;
    $('dateOrder').value = 'DMY'; // dates are year-first, so either setting reads them the same
    $('decimal').value = '.';
    $('currency').value = camt.currency;
    $('balance').value = camt.closing;
    $('camtnote').textContent = `Read as a ${camt.kind} statement.` +
      (camt.skipped ? ` ${camt.skipped} entry(ies) not yet booked were left out.` : '') +
      (camt.balanceCheck === 'ok' ? ' Opening balance plus entries matches the closing balance.' :
       camt.balanceCheck === 'mismatch' ? ' WARNING: opening balance plus entries does not match the closing balance in this file. Check it against your statement before importing.' : '');
    render();
  }
  function headerIndex() { return Math.max(0, Math.min(rows.length - 2, (Number($('header').value) || 1) - 1)); }
  function columns() {
    const head = rows[headerIndex()], guess = B.guessColumns(head);
    for (const f of FIELDS) {
      const s = $('col-' + f);
      s.replaceChildren(new Option('(none)', -1), ...head.map((h, i) => new Option(h || 'column ' + (i + 1), i)));
      s.value = guess[f];
    }
    formats();
  }
  function cols() { return Object.fromEntries(FIELDS.map(f => [f, Number($('col-' + f).value)])); }
  function formats() {
    const data = rows.slice(headerIndex() + 1), c = cols();
    $('dateOrder').value = c.date >= 0 ? B.detectDateOrder(data.map(r => r[c.date] || '')) : '';
    const money = [c.amount, c.debit, c.credit].filter(i => i >= 0);
    $('decimal').value = B.detectDecimal(data.flatMap(r => money.map(i => r[i] || '')));
    render();
  }
  function render() {
    const c = cols(), data = rows.slice(headerIndex() + 1);
    const need = [];
    if (c.date < 0) need.push('choose the date column');
    if (c.amount < 0 && c.debit < 0 && c.credit < 0) need.push('choose an amount column (or debit / credit columns)');
    if (!$('dateOrder').value) need.push('say whether dates are day-first or month-first (the file does not settle it)');
    if (!$('decimal').value) need.push('say which character is the decimal mark (the file does not settle it)');
    result = need.length ? { tx: [], errors: [] } : B.toTransactions(data, {
      cols: c, dateOrder: $('dateOrder').value, decimal: $('decimal').value, flip: $('flip').checked });
    const { tx, errors } = result;
    $('need').textContent = need.length ? 'Before converting: ' + need.join('; ') + '.' : '';
    const sum = f => tx.filter(f).reduce((a, t) => a + t.cents, 0);
    $('summary').textContent = tx.length ? `${tx.length} transactions. Money in ${B.money(sum(t => t.cents > 0))}, ` +
      `money out ${B.money(sum(t => t.cents < 0))}, net ${B.money(sum(() => true))}. Check these against your statement.` : '';
    // Things the conversion does not act on but that would make totals wrong: say so.
    const head = rows[headerIndex()], warn = [];
    head.forEach((h, i) => {
      const values = data.map(r => (r[i] || '').trim());
      if (/^(status|state)$/i.test(h) && values.some(v => /pending|declined|reverted|failed|cancell?ed|rejected/i.test(v)))
        warn.push(`Warning: the "${h}" column marks some rows as pending, declined or similar. They are NOT left out; remove them from the file first if they did not happen.`);
      if (/^balance impact$/i.test(h) && values.some(v => /^memo$/i.test(v)))
        warn.push(`Warning: rows marked "Memo" in the "${h}" column do not change the balance. They are NOT left out; remove them from the file first.`);
      if (/^fees?$/i.test(h) && values.some(v => /[1-9]/.test(v)))
        if (c.amount >= 0 && /^net$/i.test(head[c.amount])) warn.push('Note: the "Net" column is used, so amounts are after fees; fees are not listed separately.');
        else
        warn.push(`Warning: the "${h}" column has non-zero values. Fees are NOT added to the amounts.`);
    });
    $('extrawarn').textContent = tx.length ? warn.join(' ') : '';
    const oneWay = tx.length > 1 && (tx.every(t => t.cents >= 0) || tx.every(t => t.cents <= 0));
    $('oneway').textContent = oneWay ? 'Warning: every amount has the same sign. If your file marks money out in a separate ' +
      'column (such as DR/CR), choose it as "Debit/credit mark" above. Otherwise check before importing.' : '';
    $('errbox').hidden = !errors.length;
    $('errcount').textContent = `${errors.length} row(s) could not be read and would be left out:`;
    $('errors').replaceChildren(...errors.slice(0, 20).map(e => {
      const li = document.createElement('li'); li.textContent = `data row ${e.row}, ${e.why}: ${e.text}`; return li; }));
    $('preview').replaceChildren(...tx.slice(0, 15).map(t => {
      const tr = document.createElement('tr');
      for (const v of [t.date, B.money(t.cents), t.payee, t.memo]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
      return tr; }));
    gate();
  }
  function gate() {
    const ok = result && result.tx.length && (!result.errors.length || $('skip').checked);
    for (const id of ['qif', 'ofx', 'csv', 'mt940']) $(id).disabled = !ok;
  }
  function save(name, body, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([body], { type: mime }));
    a.download = name; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  $('file').addEventListener('change', async e => { const f = e.target.files[0]; if (f) load(B.decode(await f.arrayBuffer())); });
  $('paste').addEventListener('input', e => load(e.target.value));
  $('header').addEventListener('change', columns);
  for (const f of FIELDS) $('col-' + f).addEventListener('change', formats);
  for (const id of ['dateOrder', 'decimal', 'flip']) $(id).addEventListener('change', () => { $('skip').checked = false; render(); });
  $('skip').addEventListener('change', gate);
  $('qif').addEventListener('click', () => save('statement.qif', B.toQIF(result.tx, $('type').value), 'application/qif'));
  $('csv').addEventListener('click', () => save('statement-clean.csv', B.toCSV(result.tx), 'text/csv'));
  $('mt940').addEventListener('click', () => {
    const bal = B.parseAmount($('balance').value.trim(), $('decimal').value);
    const currency = $('currency').value.trim().toUpperCase(), account = $('account').value.trim();
    if (bal === null || !/^[A-Z]{3}$/.test(currency) || !account) {
      $('need').textContent = 'MT940 needs an account number, a 3-letter currency and a readable closing balance.'; return; }
    $('need').textContent = '';
    save('statement.sta', B.toMT940(result.tx, { currency, account, balance: bal }), 'text/plain');
  });
  $('ofx').addEventListener('click', () => {
    const bal = $('balance').value.trim();
    const cents = bal ? B.parseAmount(bal, $('decimal').value) : 0;
    if (cents === null) { $('need').textContent = 'The closing balance is not a readable number.'; return; }
    save('statement.ofx', B.toOFX(result.tx, { type: $('type').value, currency: $('currency').value.trim().toUpperCase(),
      account: $('account').value.trim(), bank: $('bank').value.trim(), balance: cents }), 'application/x-ofx');
  });
})();
