"""Browser tests. Needs: pip install playwright, and Chrome."""
import functools, http.server, pathlib, threading
from playwright.sync_api import sync_playwright

root = pathlib.Path(__file__).resolve().parent
class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=str(root)))
threading.Thread(target=srv.serve_forever, daemon=True).start()

UNIT = r'''() => {
 const B = BankCSV, out = [];
 const eq = (name, a, b) => { if (JSON.stringify(a) !== JSON.stringify(b)) out.push(name + ': got ' + JSON.stringify(a) + ' want ' + JSON.stringify(b)); };
 eq('quoted', B.parseCSV('a,b\r\n"x, ""y""",2\r\n', ','), [['a','b'],['x, "y"','2']]);
 eq('semicolon', B.detectDelimiter('Date;Amount\n01.02.2026;1,50'), ';');
 for (const [s, d, w] of [['1,234.56','.',123456],['-1.234,56',',',-123456],['(12.00)','.',-1200],['£5','.',500],['5.5-','.',-550],
   ['12.00 DR','.',-1200],['1,00,000.00','.',10000000],['.5','.',50],['','.',null],['abc','.',null],['1,5','.',null],['1.234','.',null]])
   eq('amount ' + s, B.parseAmount(s, d), w);
 eq('dmy', B.parseDate('31/01/2026','DMY'), '2026-01-31');
 eq('mdy', B.parseDate('1/31/26','MDY'), '2026-01-31');
 eq('name', B.parseDate('05 Mar 2026',''), '2026-03-05');
 for (const [n, h, w] of [['spanish', 'Fecha;Concepto;Cargo;Abono', [0, -1, 2, 3, 1]], ['soll haben', 'Buchungstag;Verwendungszweck;Soll;Haben', [0, -1, 2, 3, 1]],
   ['swedish', 'Bokföringsdag;Belopp;Mottagare;Rubrik', [0, 1, -1, -1, 2]]]) {
   const r = B.parseCSV(h, ';'), c = B.guessColumns(r[0]);
   eq(n + ' header', B.detectHeaderRow([['Konto','1'], r[0]]), 1);
   eq(n + ' columns', [c.date, c.amount, c.debit, c.credit, c.payee], w);
 }
 const sh = B.guessColumns(['Buchungstag','Betrag','Soll/Haben']);
 eq('soll/haben mark', B.toTransactions([['01.02.2026','5,00','S'], ['02.02.2026','7,00','H']], { cols: sh, dateOrder: 'DMY', decimal: ',' }).tx.map(t => t.cents), [-500, 700]);
 const monzo = B.guessColumns('Transaction ID,Date,Time,Type,Name,Emoji,Category,Amount,Currency,Local amount,Local currency,Notes and #tags,Address,Receipt,Description'.split(','));
 eq('monzo columns', [monzo.date, monzo.amount, monzo.payee, monzo.memo], [1, 7, 4, 11]);
 const pp = '"Date","Time","TimeZone","Name","Type","Status","Currency","Gross","Fee","Net","Balance Impact"';
 const ph = B.parseCSV(pp, ',');
 eq('paypal header', B.detectHeaderRow(ph), 0);
 const pc = B.guessColumns(ph[0]);
 eq('paypal columns', [pc.date, pc.amount, pc.payee], [0, 9, 3]);
 for (const s of ['05-Mar-2026','05-Mar-26','5-March-2026','05/03/2026, 10:15']) eq('date ' + s, B.parseDate(s,'DMY'), '2026-03-05');
 for (const [s, d, w] of [['1’234.50','.',123450],['12.5000','.',1250],['1.000','.',null],['R$ 1.234,56',',',123456],['-R$5,00',',',-500],
   ['CHF-5.00','.',-500],['-EUR1.00','.',-100],['1.00EUR','.',100],['ABCD1','.',null],['1ABCD','.',null]])
   eq('amount ' + s, B.parseAmount(s, d), w);
 eq('bad day', B.parseDate('31/02/2026','DMY'), null);
 eq('ambiguous order', B.detectDateOrder(['01/02/2026','03/04/2026']), '');
 eq('order', B.detectDateOrder(['01/02/2026','25/04/2026']), 'DMY');
 eq('dec comma', B.detectDecimal(['1.234,56','-3,00']), ',');
 eq('dec unclear', B.detectDecimal(['1,234']), '');
 eq('dec whole', B.detectDecimal(['5','7']), '.');
 const t = [{date:'2026-01-31',cents:-5,payee:'A & <B>',memo:''}, {date:'2026-01-31',cents:-5,payee:'A & <B>',memo:''}];
 const ofx = B.toOFX(t, {type:'CHECKING'});
 const ids = ofx.match(/<FITID>.*/g); eq('unique fitid', new Set(ids).size, 2);
 eq('stable fitid', B.toOFX(t, {}).match(/<FITID>.*/g), ids);
 eq('escaped', ofx.includes('A &amp; &lt;B&gt;'), true);
 eq('amt', ofx.includes('<TRNAMT>-0.05'), true);
 const memos = p => (B.toOFX([{date:'2026-01-01',cents:1,payee:p[0],memo:p[1]}], {}).match(/<MEMO>.*/g) || []);
 eq('no repeat', memos(['Salary','']), []);
 eq('memo only', memos(['Shop','ref 1']), ['<MEMO>ref 1']);
 eq('no payee', memos(['','ref 1']), []);
 eq('long payee kept', memos(['x'.repeat(40),'']), ['<MEMO>' + 'x'.repeat(40)]);
 eq('cc', B.toOFX(t, {type:'CREDITCARD'}).includes('<CCSTMTRS>'), true);
 eq('qif', B.toQIF(t.slice(0,1), 'CHECKING'), '!Type:Bank\r\nD01/31/2026\r\nT-0.05\r\nPA & <B>\r\n^\r\n');
 eq('formula', B.toCSV([{date:'2026-01-01',cents:1,payee:'=1+1',memo:''}]).includes("'=1+1"), true);
 for (const [name, head, want] of [
   ['french', 'Date;Libellé;Débit euros;Crédit euros', [0, -1, 2, 3, 1]],
   ['french value date', 'Date opération;Date valeur;Libellé;Débit;Crédit', [0, -1, 3, 4, 2]],
   ['italian', 'Data;Descrizione;Importo', [0, 2, -1, -1, 1]],
   ['italian dare avere', 'Data Operazione;Data Valuta;Descrizione;Dare;Avere', [0, -1, 3, 4, 2]],
   ['italian addebiti', 'Data;Addebiti;Accrediti;Descrizione', [0, -1, 1, 2, 3]],
   ['portuguese', 'Data;Descrição;Valor', [0, 2, -1, -1, 1]],
   ['spanish', 'Fecha;Fecha valor;Concepto;Importe', [0, 3, -1, -1, 2]]]) {
   const r = B.parseCSV('Account 123\n' + head + '\n', ';');
   eq(name + ' header row', B.detectHeaderRow(r), 1);
   const c = B.guessColumns(r[1]);
   eq(name + ' columns', [c.date, c.amount, c.debit, c.credit, c.payee], want);
 }
 return out;
}'''

SAMPLE = 'My Bank export\nDate,Description,Money Out,Money In\n25/01/2026,Coffee,3.50,\n26/01/2026,Salary,,"1,200.00"\nbroken,row,1,\n'

with sync_playwright() as p:
    b = p.chromium.launch(channel='chrome', headless=True)
    pg = b.new_page(accept_downloads=True)
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.on('console', lambda m: m.type == 'error' and 'favicon' not in m.text and '404' not in m.text and errors.append(m.text))
    pg.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
    fails = pg.evaluate(UNIT)
    assert not fails, fails
    pg.fill('#paste', 'Date,Name,Status,Currency,Gross,Fee,Net,Balance Impact\n25/01/2026,Buyer,Completed,GBP,10.00,-0.50,9.50,Credit\n26/01/2026,Hold,Completed,GBP,5.00,0.00,5.00,Memo\n')
    note = pg.inner_text('#extrawarn')
    assert 'after fees' in note and 'NOT added' not in note and '"Memo"' in note, note
    assert 'net 14.50' in pg.inner_text('#summary')
    pg.fill('#paste', SAMPLE)
    assert pg.input_value('#header') == '2'
    assert '2 transactions' in pg.inner_text('#summary'), pg.inner_text('#output')
    assert 'net 1196.50' in pg.inner_text('#summary')
    assert pg.is_disabled('#ofx'), 'bad row must block download until acknowledged'
    pg.check('#skip')
    for fmt in ('ofx', 'qif', 'csv'):
        with pg.expect_download() as d:
            pg.click('#' + fmt)
        body = pathlib.Path(d.value.path()).read_text()
        assert '1200.00' in body and '-3.50' in body, body
    assert pg.inner_text('#oneway') == ''
    pg.fill('#paste', 'Date,Amount,Type\n2026-01-02,5.00,DR\n2026-01-03,9.00,CR\n')
    assert 'same sign' in pg.inner_text('#oneway')
    pg.select_option('#col-direction', label='Type')
    assert 'net 4.00' in pg.inner_text('#summary') and pg.inner_text('#oneway') == ''
    pg.fill('#paste', 'Date,Amount,Debit/Credit\n2026-01-02,5.00,Debit\n2026-01-03,9.00,Credit\n2026-01-04,1.00,??\n')
    assert 'net 4.00' in pg.inner_text('#summary') and 'unrecognised' in pg.inner_text('#errors')
    pg.fill('#paste', 'Buchungstag;Verwendungszweck;Betrag\n31.01.2026;Miete;-1.234,56\n')
    assert 'net -1234.56' in pg.inner_text('#summary') and 'Miete' in pg.inner_text('#preview')
    # ING Netherlands layout: unsigned amount plus an Af/Bij column.
    pg.fill('#paste', '"Datum";"Naam / Omschrijving";"Rekening";"Tegenrekening";"Code";"Af Bij";"Bedrag (EUR)";"Mutatiesoort";"Mededelingen"\n'
            '"20261130";"Bakker";"NL00TEST";"";"BA";"Af";"3,50";"Betaalautomaat";"pas 1"\n'
            '"20261201";"Werkgever";"NL00TEST";"";"OV";"Bij";"1200,00";"Overschrijving";"salaris"\n')
    assert 'net 1196.50' in pg.inner_text('#summary'), pg.inner_text('#output')
    assert 'Bakker' in pg.inner_text('#preview') and 'salaris' in pg.inner_text('#preview')
    assert pg.input_value('#currency') == 'EUR'
    pg.fill('#paste', 'Buchungstag;Valutadatum;Verwendungszweck;Betrag;Waehrung\n31.01.26;31.01.26;Miete;-5,00;EUR\n')
    assert pg.input_value('#currency') == 'EUR' and pg.inner_text('#camtnote') == ''
    pg.fill('#paste', 'Date,Amount,Currency\n2026-01-31,5.00,GBP\n2026-01-31,6.00,EUR\n')
    assert pg.input_value('#currency') == 'USD' and 'more than one currency' in pg.inner_text('#camtnote')
    pg.fill('#paste', 'Date,Amount,Fee,State\n2026-01-31,-5.00,0.50,COMPLETED\n2026-01-31,-6.00,0.00,DECLINED\n')
    assert 'declined' in pg.inner_text('#extrawarn') and 'Fees are NOT' in pg.inner_text('#extrawarn')
    pg.fill('#paste', 'Date,Amount,Fee,State\n2026-01-31,-5.00,0.00,COMPLETED\n')
    assert pg.inner_text('#extrawarn') == ''
    pg.fill('#paste', 'Date,Amount\n01/02/2026,5.00\n')
    assert 'day-first' in pg.inner_text('#need') and pg.is_disabled('#qif')
    for enc in ('utf-16', 'utf-8-sig', 'cp1252'):
        pg.fill('#paste', '')
        pg.set_input_files('#file', files=[{'name': enc + '.csv', 'mimeType': 'text/csv',
            'buffer': 'Date,Description,Amount\n2026-01-02,Café,-1.50\n'.encode(enc)}])
        pg.wait_for_function("document.querySelector('#preview').innerText.includes('Café')", timeout=5000)
    for body, word in ((b'PK\x03\x04\x14\x00\n\x00\n', 'Excel'), (b'\xd0\xcf\x11\xe0\n\x00\n', 'Excel'), (b'%PDF-1.7\nx\n', 'PDF'), (b'only one line', 'No data rows')):
        pg.set_input_files('#file', files=[{'name': 'x.csv', 'mimeType': 'text/csv', 'buffer': body}])
        pg.wait_for_function("w => document.querySelector('#fatal').innerText.includes(w)", arg=word, timeout=5000)
        assert pg.is_hidden('#output')
    def entry(amt, way, extra, sts='<Sts>BOOK</Sts>'):
        return f'<Ntry><Amt Ccy="EUR">{amt}</Amt><CdtDbtInd>{way}</CdtDbtInd>{sts}<BookgDt><Dt>2026-03-04</Dt></BookgDt>{extra}</Ntry>'
    def camt(*entries, ver='02', iban='DE00TEST', more=''):
        return (f'<?xml version="1.0"?><Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.{ver}"><BkToCstmrStmt>'
                f'<Stmt><Acct><Id><IBAN>{iban}</IBAN></Id></Acct><Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp>'
                f'<Amt Ccy="EUR">10.5</Amt><CdtDbtInd>DBIT</CdtDbtInd></Bal>{"".join(entries)}</Stmt>{more}</BkToCstmrStmt></Document>')
    def feed(body):
        pg.fill('#paste', '')
        pg.fill('#paste', body)
    one = '<NtryDtls><TxDtls><RltdPties><Dbtr><Nm>Me</Nm></Dbtr><Cdtr><Nm>Müller &amp; Co</Nm></Cdtr></RltdPties><RmtInf><Ustrd>Invoice 7</Ustrd></RmtInf></TxDtls></NtryDtls>'
    v8 = one.replace('<Nm>Me</Nm>', '<Pty><Nm>Client AG</Nm></Pty>')
    feed(camt(entry('1234.5', 'DBIT', one), entry('2000.00000', 'CRDT', v8, '<Sts><Cd>BOOK</Cd></Sts>'),
              entry('9.00', 'DBIT', '', '<Sts>PDNG</Sts>'), entry('3', 'DBIT', '<AddtlNtryInf>Fee</AddtlNtryInf>')))
    assert '3 transactions' in pg.inner_text('#summary'), pg.inner_text('body')
    assert 'net 762.50' in pg.inner_text('#summary'), pg.inner_text('#summary')
    shown = pg.inner_text('#preview')
    assert all(w in shown for w in ('Müller & Co', 'Client AG', 'Invoice 7', 'Fee', '2026-03-04')), shown
    assert '1 entry' in pg.inner_text('#camtnote')
    assert pg.input_value('#currency') == 'EUR' and pg.input_value('#balance') == '-10.50'
    with pg.expect_download() as d:
        pg.click('#ofx')
    out = pathlib.Path(d.value.path()).read_text()
    assert '<CURDEF>EUR' in out and '-1234.50' in out and '-10.50' in out, out
    assert 'balance' not in pg.inner_text('#camtnote'), 'no opening balance: claim nothing'
    opening = lambda a: f'<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">{a}</Amt><CdtDbtInd>DBIT</CdtDbtInd></Bal>'
    for amount, words in (('13.50', 'matches the closing'), ('13.51', 'does not match')):
        feed(camt(entry('3.00', 'CRDT', '')).replace('<Bal>', opening(amount) + '<Bal>', 1))
        assert words in pg.inner_text('#camtnote'), pg.inner_text('#camtnote')
    feed(camt(entry('1.00', 'XXXX', '')) )
    assert pg.is_disabled('#ofx')
    feed(camt(entry('1.00', 'CRDT', ''), more='<Stmt><Acct><Id><IBAN>OTHER</IBAN></Id></Acct></Stmt>'))
    assert 'more than one account' in pg.inner_text('#fatal') and pg.is_hidden('#output')
    feed(camt(entry('1.00', 'CRDT', ''))[:-20])
    assert 'damaged' in pg.inner_text('#fatal')
    mt = ('{1:F01X}{4:\n:20:A\n:25:ACC1\n:60F:C251231EUR100,00\n'
          ':61:2512310102DR12,50NTRFNONREF//B1\n:86:166?00SEPA?20Miete Jan?21uar?32Hans M?33üller\n'
          ':61:260102C5,NMSCREF2\n:86:/TRTP/X/NAME/Acme BV/REMI/inv 1\n:61:260103RC1,00NMSC\nreversal\n'
          ':62F:C260103EUR91,50\n-}\n')
    feed(mt)
    note, shown = pg.inner_text('#camtnote'), pg.inner_text('#preview')
    assert 'MT940' in note and 'matches the closing' in note, note
    assert '3 transactions' in pg.inner_text('#summary') and 'net -8.50' in pg.inner_text('#summary'), shown
    assert all(w in shown for w in ('2026-01-02', 'Hans Müller', 'Miete Januar', 'Acme BV', 'reversal')), shown
    assert pg.input_value('#currency') == 'EUR' and pg.input_value('#balance') == '91.50'
    feed(mt.replace('EUR91,50', 'EUR91,51'))
    assert 'does not match' in pg.inner_text('#camtnote')
    feed(mt.replace(':61:260102C5,', ':61:garbage'))
    assert pg.is_disabled('#ofx') and 'matches the closing' not in pg.inner_text('#camtnote').replace('does not match', '')
    feed(mt.replace(':61:260102C5,', ':61:260102    RCR5,'))
    assert 'net -18.50' in pg.inner_text('#summary') and '2026-01-02' in pg.inner_text('#preview')
    feed(mt + ':20:B\n:25:ACC2\n:60F:C260103EUR1,\n:62F:C260103EUR1,\n')
    assert 'more than one account' in pg.inner_text('#fatal')
    feed('Date,Amount,Payee,Description\n2026-01-03,-12.50,Müller & Söhne,:odd ' + 'y' * 80 + '\n2025-12-31,100.00,Acme,inv 1\n')
    pg.fill('#account', '')
    pg.click('#mt940')
    assert 'MT940 needs' in pg.inner_text('#need')
    pg.fill('#account', 'DE00123'); pg.fill('#currency', 'eur'); pg.fill('#balance', '50.00')
    with pg.expect_download() as d:
        pg.click('#mt940')
    sta = pathlib.Path(d.value.path()).read_bytes().decode('ascii')
    assert ':60F:D251231EUR37,50' in sta and ':62F:C260103EUR50,00' in sta and 'Mueller + Soehne :odd' in sta, sta
    assert max(map(len, sta.split('\r\n'))) <= 69, sta
    pathlib.Path('/tmp/roundtrip.sta').write_text(sta, newline='')
    feed(sta)
    assert 'net 87.50' in pg.inner_text('#summary') and 'matches the closing' in pg.inner_text('#camtnote'), pg.inner_text('body')
    feed('Date,Amount\n2026-01-02,5.00\n')
    assert pg.input_value('#currency') == 'USD' and pg.inner_text('#camtnote') == ''
    import build_offline
    built = pathlib.Path(build_offline.__file__).with_name('offline.html')
    assert built.read_text() == build_offline.build(), 'offline.html is stale: run build_offline.py'
    off = b.new_page()
    off.on('pageerror', lambda e: errors.append(str(e)))
    off.context.set_offline(True)
    off.goto(built.as_uri())
    off.fill('#paste', 'Date,Amount\n2026-01-02,5.00\n')
    assert 'net 5.00' in off.inner_text('#summary')
    with off.expect_download() as d:
        off.click('#ofx')
    assert '5.00' in pathlib.Path(d.value.path()).read_text()
    off.context.set_offline(False)
    off.close()
    assert not errors, errors
    pg.set_viewport_size({'width': 900, 'height': 1100})
    pg.fill('#paste', SAMPLE)
    pg.screenshot(path='/tmp/bankcsv.png', full_page=True)
    pg.set_viewport_size({'width': 360, 'height': 740})
    pg.fill('#paste', 'Date,Description,Amount\n2026-01-02,' + 'X' * 60 + ',-1234567.50\n')
    assert pg.evaluate('document.documentElement.scrollWidth') <= 360, 'page scrolls sideways on a phone'
    b.close()
srv.shutdown()
print('all tests passed')
