# Finance tracker

A personal tracker for income and spending, investments, and money lent to friends.
It runs on your own computer and saves to a file there.

## Start it

1. Install [Node.js](https://nodejs.org) (free, choose the LTS version). This is needed once.
2. Open the start file for your system: `start-windows.bat`, `start-mac.command` or `start-linux.sh`.
3. The tracker opens in your browser at `http://localhost:4280`. Keep the small window open while you use it.

On a Mac, the first time may need approval under System Settings, Privacy & Security.

## On your phone

In Setup, choose **Show the code** and scan it with the phone's camera. The phone must be on the same Wi-Fi.
Changes made on either one show up on the other, and everything is saved on the computer.
Access is off until you ask for it, needs the code, and stops after two hours or when you stop it.
The connection isn't encrypted, so use it on your home Wi-Fi and not a public one.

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

In `finance-tracker-data/records.json` in your home folder, apart from this program, so updating or deleting the program
doesn't touch them. The `backups` folder beside it holds a copy from before the first change of each day, for the last 30 days
with changes. To go back to one, stop the tracker, copy it over `records.json` and start again.
Those copies are on the same disk, so also download a backup from Setup now and then and keep it somewhere else.

The same page also works as a Claude artifact (saved to a private database on the Claude account) or by opening
`index.html` directly (saved in that browser only). These don't sync with each other. Move records with
Download backup and Restore. Records are never written to this repository.

## Files

- `logic.js`: the money rules
- `server.js`: the program on your computer: the records file, and phone access
- `store.js`: how the page saves, wherever it is opened
- `app.js`, `style.css`, `index.html`: the page
- `vendor/qrcode.js`: QR code maker by Kazuhiko Arase (MIT)
- `fonts/`: Inter and Space Grotesk (SIL Open Font License)
- `test/`: run with `npm test` (the page tests need Playwright and are skipped without it)
