import React, { useState } from 'react';
import { STAGE_LABELS, type PoolStage } from '../../lib/poolLifecycle';
import { usd } from '../../lib/poolFormatting';
import { apiService, type PoolListing } from '../../services/apiService';
import { promiseText } from '../../lib/trust';
import { PromiseText } from '../market/Parts';
import { cardClass, Field, inputClass, primaryClass, useAction } from '../ui';

export function HelpView({ listing }: { listing: PoolListing | null }) {
  const c = listing?.config;
  const importer = c?.buyingModel !== 'labs_import';
  const fee = c ? usd(c.serviceFeeUsd) : 'a small fee';
  const importerName = c?.importer.name || 'Our Ugandan importer';
  const company = c?.company.name || 'HelixPool';
  return (
    <div className="max-w-3xl space-y-8">
      <h1 className="font-display text-2xl font-bold">Help</h1>
      <Part title="How quotes work">
        <ol className="list-decimal pl-5 space-y-1.5">
          <li>Pick items in the marketplace, or paste your list. We point out missing brands, catalogue numbers and pack sizes before a seller has to ask.</li>
          <li>We suggest distributors whose authorisation for each brand we checked. You choose who to ask, and read the message first.</li>
          <li>They answer on a private page. Our target is two quotes in 48 working hours. We remind them twice, then ask more checked sellers if you allowed it. You compare the whole cost: goods, delivery, tax and days.</li>
          <li>You order from one or several. The seller names a delivery day, and you pay them directly on their own invoice.</li>
          <li>When it arrives, say in what condition. That builds the record other labs see.</li>
          <li>For routine items, say how long an order lasts. We remind you in time, and one press orders it again.</li>
        </ol>
        <p>Quotes are free for labs. Distributors may pay us a flat monthly fee once they have delivered some orders.</p>
        <p>That fee never changes who is listed first.</p>
        <p>If your institution buys through a procurement office, choose "My procurement office must approve first" when you order. You can print a comparison sheet and purchase order for them.</p>
      </Part>

      {c && <Part title="If goods arrive faulty">
        <p>Each seller accepts this promise before it can quote, and it is saved with your order:</p>
        <PromiseText text={promiseText(c.promise)} />
        <p>Report the problem under My requests, on the order. We remind a seller that is late, and problems left open show in its record. HelixPool does not hold the money or refund you itself. A quote typed in from an email has no promise unless that seller accepted it here before.</p>
      </Part>}

      <Part title="About the marketplace">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>It shows items labs buy often. A price appears only when a checked distributor has listed one, with its date. The quote you accept decides the price.</li>
          <li>"Any maker" brings more quotes. Choose a maker when your protocol needs it.</li>
          <li>Not there? Search for it by name and add it to your list, and sellers will quote for it.</li>
        </ul>
      </Part>

      <Track />

      <Part title="How the weekly pool works">
        <ol className="list-decimal pl-5 space-y-1.5">
          <li>Paste your list. You see storage, permits and the likely price straight away.</li>
          <li>Each supplier’s order closes every {listing?.cycleDays ?? 7} days, even with one item in it.</li>
          <li>We confirm price, stock and storage with the supplier, then send you a final price. Accept, decline or wait a week. Declining is free.</li>
          <li>You pay {importer ? importerName : 'the supplier'} by bank and send the receipt. Nothing is bought until every lab in the order has paid.</li>
          <li>{importer ? `${importerName} imports, clears customs, pays the taxes and gives you a tax invoice with your delivery.` : 'The order ships with its own waybill for each lab. You clear your items through customs under your own TIN.'}</li>
        </ol>
      </Part>

      <Part title="What the weekly pool costs">
        <p>HelixPool earns {fee} for each supplier order you place in a week, however many items it has. It is a separate line on every price. We take no hidden share of the goods or transport.</p>
        <p>You also pay for the goods, your share of transport, clearing and the taxes. We show an estimate before you order and a final price before you pay.</p>
      </Part>

      {c && (
        <Part title="Import taxes in Uganda">
          <ul className="list-disc pl-5 space-y-1.5">
            <li>Import duty depends on the item. Many laboratory reagents are at 0%, and some plastics are at 25%. We confirm the rate for each item before your final price.</li>
            <li>VAT is {c.tax.vatPct}%, the import declaration levy {c.tax.declarationPct}% and the infrastructure levy {c.tax.infrastructurePct}%. Some medical items are exempt.</li>
            <li>{importer ? 'These are already in your HelixPool price.' : `You also pay ${c.tax.withholdingPct}% withholding tax, unless URA gave you an exemption certificate. You can claim it back on your tax return.`}</li>
            <li>URA never takes cash. Tax is paid by bank against a URA payment number.</li>
          </ul>
          <p className="text-slate-600">Rates checked on {c.tax.checkedOn}. <a className="underline underline-offset-4" href="https://ura.go.ug" target="_blank" rel="noreferrer">See URA</a></p>
        </Part>
      )}

      <Part title="Permits">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Primers and most research enzymes: a letter from your institution that says they are for research.</li>
          <li>Anything used to test patients or animals: a National Drug Authority import licence before it ships.</li>
          <li>Plasmids, strains, cell lines and modified organisms: clearance through the National Council for Science and Technology.</li>
          <li>Serum and other animal products: ask the Ministry of Agriculture about an import permit.</li>
          <li>Acids, solvents and other dangerous chemicals: some need a licence.</li>
        </ul>
        <p>Your basket shows which of these fit your items. We ask for the permit number before the order is bought, so nothing is stuck at Entebbe without papers.</p>
      </Part>

      <Part title="Terms for quotes and orders from distributors">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Your contract is with the seller, not with {company}. The seller answers for the goods, the invoice, the permits they hold, replacements and refunds.</li>
          <li>Ask only for items you may want to buy, and say truthfully what they are for.</li>
          <li>Authorisation can change. We show when we checked it, the end date and the letter when we have them. After the end date the seller no longer counts as authorised. Ask the seller for the current letter if it matters.</li>
          <li>Pay on the seller’s own invoice. If bank details change, call a number you already know first. We never send you a seller’s bank details.</li>
          <li>If a seller leaves a problem unsettled, tell us. We follow up, and we can stop sending them requests.</li>
          <li>Letters we draft are only drafts. You are responsible for what you sign.</li>
        </ul>
      </Part>

      <Part title="Terms and refunds for the weekly pool">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>Adding items is not a purchase. The purchase starts when you pay a final price.</li>
          <li>A final price does not change, even if another lab drops out.</li>
          <li>If an order is cancelled before it is bought, you get everything back, including our fee.</li>
          <li>If something is missing, wrong, damaged or arrived warm, report it within 2 days of delivery with photos. {importer ? `${importerName} replaces it or refunds you.` : 'The supplier replaces it or refunds you, and we handle the claim for you.'}</li>
          <li>Once goods are bought, you cannot cancel because you changed your mind.</li>
          <li>Delivery dates are estimates. Customs can take longer.</li>
          <li>You must say truthfully what the items are for, and hold the permits they need.</li>
          <li>Material that can harm people, animals or crops goes only to institutions whose own approval papers we have seen: living and genetic material, controlled or hazardous chemicals, radioactive material, and items used on patients or animals. Send your papers once, under Approvals on your account page. We may also read such an item ourselves before it goes to a seller, and we may refuse it. This is our own check, not a permit, and it does not replace anything your country or the maker asks of you.</li>
        </ul>
      </Part>

      <Part title="Privacy">
        <ul className="list-disc pl-5 space-y-1.5">
          <li>{company} keeps your name, institution, contact details, TIN, orders and receipts to run your orders and meet tax law.</li>
          <li>The sellers you choose see your name, institution, email, phone, city and the items. If you order primers, genes or plasmids, they also see your sequences while your request is open, unless you hide them until you order. Emails never contain the sequences. They never see other sellers’ prices or a price you noted for yourself.</li>
          <li>For the weekly pool, the supplier, importer, clearing agent and courier see what they need to deliver. The maker and our team see your sequences, because they must be made. End users’ names go on the papers because customs asks.</li>
          <li>Other labs never see your name, your order or your sequences.</li>
          <li>Approval papers you send us are read by our team and kept with your account. A seller is only told that we have seen your institution's approval for that kind of material. The file itself never leaves us.</li>
          <li>We find primers, genes and plasmids in your list with rules inside HelixPool. No sequence you paste is sent to an AI service.</li>
          <li>{c?.importer.name || 'The importer'} and HelixPool keep invoices and tax papers for as long as tax law requires.</li>
          {listing?.canReadFiles && <li>If you upload a quotation, Google’s Gemini service reads it to fill in your list, with any sequences in it. Paste sequences instead to keep them inside HelixPool.</li>}
          <li>Ask us to see, correct or delete your data. We delete everything that tax law does not make us keep.{c?.company.dataProtectionNo && ` Data protection registration ${c.company.dataProtectionNo}.`}</li>
        </ul>
      </Part>

      <Part title="Contact">
        {c?.company.phone || c?.company.email
          ? <p>{[c.company.contactName, c.company.name, c.company.address, c.company.phone, c.company.email].filter(Boolean).join(', ')}</p>
          : <p>Contact details will appear here before the first order is taken.</p>}
      </Part>
    </div>
  );
}

function Part({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="space-y-2.5"><h2 className="font-display text-lg font-bold">{title}</h2>{children}</section>;
}

function Track() {
  const [code, setCode] = useState('');
  const [found, setFound] = useState<{ poolCode: string; stage: PoolStage; supplierName: string } | null>(null);
  const { busy, run, messages } = useAction();
  return (
    <form className={`${cardClass} space-y-3`} onSubmit={(e) => { e.preventDefault(); setFound(null); void run(async () => setFound(await apiService.pools.track(code))); }}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Where is my pool order?" className="flex-1 min-w-48"><input required value={code} onChange={(e) => setCode(e.target.value)} placeholder="Order code, like IDT-0042" className={inputClass} /></Field>
        <button type="submit" disabled={busy} className={primaryClass}>Find it</button>
      </div>
      {messages}
      {found && <p role="status">{found.supplierName} order {found.poolCode}: <strong>{STAGE_LABELS[found.stage]}</strong></p>}
    </form>
  );
}
