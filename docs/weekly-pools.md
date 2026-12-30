# How the weekly pool works

Each supplier has one open order. Labs add items of any size. It closes every 5 to 7 days however small it is, and a new one opens at once.

## How we trade

`/#/ops`, Business settings, has one switch:

- **One importer buys and clears for everyone** (default). The supplier sees one buyer, one advance payment, one invoice and one address. The importer imports under its own TIN and invoices each lab with VAT. The importer can be a partner, or HelixPool itself.
- **Each lab pays the supplier and clears its own goods.** Each lab needs a TIN.

The switch applies to prices sent afterwards. A price already sent keeps the way it was made.

**Our income:** one HelixPool fee per lab, per supplier order: USD 7 by default, any amount from 5 to 10. It is a separate line on every price. In the first model the importer collects it and passes it on; in the second, labs pay it to HelixPool. The staff Orders page shows fees earned each month.

## Stages

| Stage | What moves it on |
|---|---|
| Open | The clock, or staff closing it early |
| Confirming price and stock | The supplier answers through a private link; staff check storage, customs code, permits and costs |
| Quotes sent, waiting for payment | Staff see every payment in the bank account |
| Paid, ready to buy | Staff enter the supplier's order number |
| Bought, shipped, in Uganda, delivered | Staff tick the customs steps for each |

Nothing is bought before every lab in the order has paid. A price is fixed once sent: if another lab drops out, the others pay the same and staff see the gap. Labs can decline for free.

## Taxes and permits

- `src/lib/landedCost.ts` works out duty, levies, VAT and withholding tax. Rates are in Business settings. Check them after every June budget.
- Customs codes and duty rates are guesses until staff confirm them with the clearing agent. A final price cannot go out before that.
- `src/lib/ugandaPermits.ts` lists which papers an item is likely to need. Rules marked `confirmed: false` still need checking with the authority named. A required permit must be recorded, or the item waits.

## Sorting and transport

`src/lib/poolingEngine.ts` picks the lightest suitable boxes from temperature, hazard and weight. A person confirms every item. One transport charge is split by item weight with its box and coolant (default), or by item weight only.

## Security

- The first owner account needs `ADMIN_PASSCODE`. Everyone else gets their own account, with an optional authenticator app.
- New bank details need a second staff member's approval. Every staff change is recorded under Team.
- Sign-in uses cookies that scripts cannot read. Browsers block them inside AI Studio's preview, so test signing in at the app's own address.

## Setup

1. `npm install`, `npm run build`, `npm start`. Node 22.18 or newer.
2. Add the secrets in `.env.example`. Never put a key in the code.
3. Missing tables and columns are created at start-up, so the database user needs permission to create tables. Data from older versions is kept.
4. Open `/#/ops`, create the owner account, then fill in Business settings and Bank details.

`npm test` checks the rules. `npm run test:api` checks the server against a test database that holds only the version 1 tables. The demo is in `demo/`.

## Suppliers

`src/lib/supplierDirectory.ts` lists European companies, plus BGI and GenScript, with a confirmed office, distributor or partner in Africa. Labs can suggest others, and staff approve them. To start small, tick one or two under "Suppliers taking orders".
