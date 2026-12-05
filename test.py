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
