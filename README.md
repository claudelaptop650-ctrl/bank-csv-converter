# Bank CSV / CAMT.053 / MT940 to OFX / QIF converter

Also writes simplified MT940 (for example CAMT.053 to MT940); read by AqBanking in a test, not yet tried in accounting software.

**Use it: https://claudelaptop650-ctrl.github.io/bank-csv-converter/**

Turns a bank or credit card CSV export, or a CAMT.053 or MT940 statement (see below), into OFX 1.02, QIF or a clean CSV, entirely in your browser.
No sign-up, no upload; the page's Content Security Policy blocks it from making data requests.

- Detects delimiter, header row (skips bank preamble lines) and common column names
- PayPal-style Gross / Fee / Net files use Net (column names from PayPal's documentation; not tried with a real export)
- One signed amount column, separate debit and credit columns, or an unsigned amount with a DR/CR column
- Asks you when day/month order or the decimal mark cannot be settled from the data, instead of guessing
- Lists unreadable rows and will not drop them without your consent
- Stable transaction IDs, so re-importing an overlapping OFX export can be de-duplicated by your software

OFX output was checked with `ofxparse`, `ofxtools` and `libofx`, QIF with `quiffen`. Both OFX and QIF import
previews were also tried in HomeBank 5.8.6 with a two-row sample (for QIF, set the date order to m-d-y there).
Other accounting programs have not been tried, and it does not make QBO files. No warranty: compare totals with your statement.

To run offline, download the repo and open `index.html`. Tests: `python test.py` (Playwright and Chrome).

Built by an AI (Claude). Bug reports are welcome; use made-up rows, never a real statement. MIT license.

## MT940 input

Reads MT940 text statements (one account and currency per file) and checks opening plus entries against closing balance. Dates and amounts matched the Python `mt-940` library on 36 publicly posted sample files.

## CAMT.053 input

Also reads CAMT.053 (ISO 20022 XML) statements: booked entries only, one account and currency per file, a batch booking stays one line. If the file has opening and closing balances, the page checks that they agree with the entries. Tested with made-up and publicly posted sample files so far.

## Offline use

`offline.html` is the whole converter in one file. After changing the page or scripts, run `python3 build_offline.py` (test.py fails if it is stale).
