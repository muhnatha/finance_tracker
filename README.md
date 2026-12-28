# Finance tracker

A personal tracker for income and spending, investments, and money lent to friends.
Plain HTML, CSS and JavaScript, with no build step and no packages to install. It needs [Node.js](https://nodejs.org):

```bash
npm start
```

This opens the tracker at `http://localhost:4870`. Keep it running while you use it.

## How it counts

- **Spending and income** are only money that leaves or arrives for good.
- **Lending** isn't spending, and getting it back isn't income. It moves money between "Cash" and "Owed to you".
  Each loan records its repayments, and whatever you won't get back can be written off.
- **Investments** compare what you put in with what they're worth. Enter the current value now and then
  (monthly is plenty). Between updates, the last value plus any money moved since is used.
  The percentage is the gain divided by everything you ever put in. It isn't a yearly rate.
- **A plan** sets the income you expect in a month and how much of it to keep. The rest is shared out over the weeks
  (days 1–7, 8–14, 15–21, 22–28 and the days left), or you set a week's limit yourself. Each week's limit
  can be split into categories, which are compared with what you spend on them. Only spending counts against it,
  and a plan never changes a balance.
- **Cash** is the balance you entered, plus and minus everything dated after it. Correct it under Setup if it drifts.

## Where records are saved

- **Started with `npm start`**, in a file on this computer: `~/.finance-tracker/records.json`.
- **On a connected phone**, in the app on the phone, merged with the computer's file (see below).
- **Published as a Claude artifact**, in a private database on your Claude account.
- **Opened as a plain file or from any other host**, in that browser only.

To move records from one of these to another, download a backup from Setup and restore it in the other.
Records are never written to this repository.

## Your phone

The phone runs the same app from `https://muhnatha.github.io/finance_tracker/`, installed so that it opens anywhere, even offline.
That address holds code only. Records go straight between the phone and the computer.

1. With both on the same Wi-Fi, open Setup on the computer, choose **Connect my phone** and scan the code. Open the link in Chrome.
2. When Chrome asks, allow access to devices on your local network.
3. In Chrome's menu, choose **Add to Home screen**, then **Install**.

The phone keeps its own copy, so entries can be added anywhere. While the app is open it tries to merge every 15 seconds
and after each entry. Whatever couldn't be merged waits until both are on the same Wi-Fi and the tracker is running on the computer.

Merging works like git: both copies are compared with the version they last shared.

- What was added, changed or deleted on one side is taken. Repayments and investment updates from both sides are all kept.
- Different details of one record (the note here, the amount there) are combined.
- The same detail changed to different things on both, or a record deleted on one and edited on the other, is a conflict.
  The phone's Overview shows both versions for you to choose from.
- If the cash balance was corrected on both, the later correction is used.

Good to know:

- The installed app encrypts what it sends with a key from the QR code, so other people on the Wi-Fi can't read it.
- That code is a key to your records, so don't share it. **Disconnect all phones** in Setup makes it stop working.
  Copies already on phones stay there.
- If the phone stops finding the computer, scan the code again. Nothing on the phone is lost.
- Records belong to the browser they were opened in. Clearing its data removes entries that haven't been merged.
- **Try another code** opens the tracker straight from the computer. It works on that Wi-Fi only, isn't encrypted,
  and keeps a separate copy from the installed app.
- A copy of this repository published elsewhere needs its own address: `FINANCE_TRACKER_APP=https://… npm start`.

## Files

- `logic.js`: the money rules
- `store.js`: saving, in each of the places above
- `server.js`: runs on the computer, keeps the file and answers phones
- `merge.js`: the merge, used by both sides
- `seal.js`: encrypts what the installed app and the computer send each other
- `qr.js`: draws the code
- `sw.js`, `manifest.webmanifest`, `icon-*.png`: make the app installable and let it open offline
- `app.js`, `style.css`, `index.html`: the page
- `test/`: run with `npm test` (the page test needs Playwright and is skipped without it)
