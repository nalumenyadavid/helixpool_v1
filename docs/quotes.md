# How quotes from distributors work

A lab pastes one list. HelixPool sends it to distributors whose authorisation was checked, and shows comparable quotes. The lab pays the seller directly, so HelixPool never holds this money. The weekly pool (`weekly-pools.md`) is one more way to buy the same list.

## The marketplace

The first page shows about 170 items labs buy often, in 13 categories, from `src/lib/catalogue.ts`. It names products, not offers. A price appears only when an approved distributor listed that product under no brand or a checked brand. Price lists are matched by the words in each item's `find`, and refresh within five minutes. Staff add or hide items under Marketplace in the staff console, without code. "Any maker" items go to distributors that are checked for a common maker, list the product, or sell general supplies.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Pick items or paste a list, fill the gaps, read and approve the message | Lab | Marketplace, My list |
| Send it, remind after 20 and 40 working hours, ask up to three more sellers after 48, tell the lab about each quote | The app, every 5 minutes | |
| Quote, accept, dispatch, report a delay, answer a problem | Seller | Private link in the email |
| Compare, order, or save for a procurement office, report the delivery | Lab | My requests |
| Check proof, approve companies, handle what is stuck | Staff | Staff console: Requests, Distributors |

Staff only see requests that need a person. Without an email service, each message waits there with a WhatsApp and an email button.

## Rules

- A company gets requests only when staff recorded the day it agreed, checked the proof for a brand, and approved it.
- Order of sellers: most items, then share of requests answered, then name. Nobody can pay for a place.
- Only complete, unexpired quotes for the exact items asked can be marked lowest or fastest.
- The delivery record uses the first promised day. Percentages show after three cases.
- When no checked seller covers a brand, the maker is asked for its local distributor or a direct quote.
- One request goes to at most 8 sellers. A lab can send 10 requests a day.
- A lab must confirm its email or phone before anything goes out in its name.
- Letters are drafts for a person to check and sign.
- A company also needs to accept the promise on faulty goods before it can be approved.

## Speed

- Quotes are due in two working days. Weekends do not count.
- With fewer than two quotes after 48 working hours, up to three more checked sellers are asked once, only if the lab allowed it. Staff see the request in their list.
- A seller's form is filled from its own price list (same catalogue number and pack size) and its last terms. It checks every figure before sending.
- A seller that has not accepted an order is reminded after 24 working hours. The lab is told after 48.

## Trust

- Proof can have an end date and a letter (PDF or picture, up to 5 MB, stored in the database). Signed-in labs can open checked letters. After the end date the brand stops counting. The distributor gets one warning 30 days before.
- A renewal waits beside the old proof and replaces it when staff check it.
- Cold items need a batch number and packing method at dispatch. Expired batches are refused. Seller and lab can each add a temperature and a record file.
- The record shows answers, answers within 48 hours, on-time deliveries, cold deliveries and problems put right.

## Protection

- The promise on faulty goods is in Business settings. **The wording is a draft for a lawyer to check.** Its words, days and signer are copied onto each quote and order. Changing it never changes old orders; distributors must accept the new words before their next quote.
- A lab reports a problem on arrival or within the days in the promise, and asks for a replacement or refund. The app tracks the answer and remedy dates, chases the seller, and tells staff when a promise is broken.
- HelixPool holds no money, so it cannot refund a lab itself. A quote typed in from an email shows "no written promise", unless that distributor accepted it before.

## Repeat orders

- "Order again" uses the same price while the quote is valid. After that it asks for new quotes. Public buyers still go through their procurement office.
- A lab says how long an order lasts. One reminder goes out a week plus the delivery time before it runs out, and moves to the new order when the lab repeats it.

## Proof before price

- Business settings hold a monthly fee (0 at the start, so free for all) and the number of free orders (3). An order counts once delivered with no open problem.
- After that a distributor gets one message and 30 days. Then new requests stop until staff record a payment. Existing orders go on.

## Private links

Links are signed with the app's secret and hold no personal data. Replacing a link stops the old one. If `JWT_SECRET` changes, every link stops working, and staff can send new ones.

## Setup

1. `APP_URL`: the address labs open. Links in emails use it.
2. `RESEND_API_KEY` and `EMAIL_FROM`, or `EMAIL_WEBHOOK_URL`. See `.env.example`.
3. The new tables and columns (`mk_...`) are created at the first start. Existing data stays.
4. Two companies to contact first are added as "Not contacted".

Rules are in `src/lib/market.ts`, the service in `src/lib/marketService.ts`, promises, proof dates, files and plans in `src/lib/trust.ts`, storage in `src/server/marketStore.ts`. The demo runs the same service in the browser.
