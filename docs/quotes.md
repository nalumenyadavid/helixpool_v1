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

## Items made to a sequence

Primers, probes, RNA oligos, genes, plasmids and phages open extra questions. The rules are in `src/lib/sequence.ts`.

- **Spotting them** uses the product name and the sequence itself. It is instant, needs no AI key, and leaves kits, enzymes and ladders alone. The lab can change the type, or say it is an ordinary product. AI is used only when a lab uploads a PDF or Excel file.
- **Questions** depend on the type: amount, purification, dyes, vector, resistance, host strain, titre and so on. Only the ones a maker cannot quote without are required. A lab with no sequence yet can describe the target.
- **Sequences** can be typed, pasted or uploaded as FASTA, GenBank, CSV or text. Wrong letters stop the order. Odd length, GC, repeats and duplicates only warn. Limits: 200 sequences and 200,000 letters in one item, 400,000 in one request.
- **Who sees them**: the lab, and the sellers it asked while the request is open. The lab can hide them until it orders, and then only that seller sees them. Emails and staff lists show the number and length only. In the weekly pool, staff and the maker see them, because the order must be made.
- **Sellers** are found by the maker they are checked for, or because their price list has such items. Sellers of general supplies are not asked.
- **Permits**: plasmids, phages and strains bring up the UNCST guidance. Makers also screen sequences and buyers, and may refuse an order.
- **Database**: nothing new. Quote requests keep the details inside the item; pool items keep them inside the note.

## Material only approved institutions may order

Some reagents and genetic materials can harm people, animals or crops. The rules are in `src/lib/controlled.ts`, and nothing here is a legal clearance: it is a gate inside HelixPool, on top of the permits a country asks for.

- **Four approvals**: biosafety (living and genetic material), controlled and hazardous chemicals, radioactive material, and testing patients or animals. Each is a paper the institution already holds, with the person responsible, the authority, a reference, an end date and the file itself.
- **Which items are gated** comes from the permits the app already works out for an item (GMO, plasmid, radioactive, chemical, precursor, NDA), from the sequence question "does it come from, or code for part of, a pathogen or a toxin", and from words such as pathogen, toxin, infectious, patient samples or BSL-3. Fewer than a sixth of the marketplace is affected; ordinary reagents are untouched.
- **Both sides** must hold the approval. A lab cannot send such an item until its papers are recorded, and only sellers holding the same approval are asked. The maker is never contacted direct for one.
- **Staff check every paper** by hand, in the Approvals tab: they open the file, confirm the number with the authority, set the end date and approve, or decline with a reason. An approval that is near its end sends one message to the holder, 30 days before.
- **A riskier item is held**: when the name, the note or the lab's own answer points at a pathogen, a toxin or a high containment level, the request goes nowhere until a person reads it. Staff send it or stop it with a reason, and the lab sees why on its own page.
- **Sellers see a statement**, not the papers: that we have seen the institution's own approval for this kind of material, and that they must still check the buyer as their own rules require.
- **The weekly pool basket** uses the same gate, and the sign-up pages say so for labs and for distributors.
- **Database**: one new table, `mk_approvals`, and one new column, `mk_requests.held_reason`.

## Telling labs about an open pool

A lab that orders alone pays for a whole shipment. When a pool is already open for a maker in the lab's list, the app says so in a card that blinks gently, with who is in it, when it closes and, in My requests, what joining would cost against importing alone. The blinking stops for anyone whose device asks for less movement, and on hover or focus. Nothing is moved without the lab pressing the button.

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
