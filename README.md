# Finance tracker

A personal tracker for income and spending, investments, and money lent to friends.
Plain HTML, CSS and JavaScript, with no build step and nothing to install: open `index.html`.

## How it counts

- **Spending and income** are only money that leaves or arrives for good.
- **Lending** isn't spending, and getting it back isn't income. It moves money between "Cash" and "Owed to you".
  Each loan records its repayments, and whatever you won't get back can be written off.
- **Investments** compare what you put in with what they're worth. Enter the current value now and then
  (monthly is plenty). Between updates, the last value plus any money moved since is used.
  The percentage is the gain divided by everything you ever put in. It isn't a yearly rate.
- **Regular investing**: an investment can have a weekly or monthly plan. When a date comes round the page asks
  whether the money went in, and records nothing until you confirm.
- **Cash** is the balance you entered, plus and minus everything dated after it. Correct it under Setup if it drifts.

## Where records are saved

Published as a Claude artifact, records go to a private database on your Claude account and follow you between devices.
Opened as a plain file or from any other host, they stay in that browser only, so download a backup from Setup now and then.
Records are never written to this repository.

## Files

- `logic.js`: the money rules
- `store.js`: saving, to the account or the browser
- `app.js`, `style.css`, `index.html`: the page
- `test/`: run with `npm test` (the page test needs Playwright and is skipped without it)
