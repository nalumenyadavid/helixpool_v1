import type { PoolStage } from './poolLifecycle.ts';
import type { MemberView, PoolView } from './poolView.ts';

/** What a lab is told when its order moves on. Bank details are never sent in a message. */
export function stageMessage(to: PoolStage, view: PoolView, member: MemberView): string | null {
  const about = `${view.supplier.name} order ${view.poolCode}`;
  switch (to) {
    case 'closed':
      return `Your ${about} has closed for this week. We are confirming price and stock. You pay nothing yet.`;
    case 'payment_due': {
      const due = member.quote ? new Date(member.quote.dueAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' }) : 'the date shown';
      return `Your final quote for ${about} is ready: $${member.dueUsd.toFixed(2)}. It will not change. Sign in to HelixPool to accept or decline it and see how to pay, by ${due}. We never send bank details by message.`;
    }
    case 'ordered':
      return `Every lab has paid, and your ${about} has been bought from the supplier.`;
    case 'shipped':
      return `Your ${about} has shipped. Tracking: ${view.carrier} ${view.trackingNumber}.${view.model === 'labs_import' ? ' Please get your customs papers and permits ready.' : ''}`;
    case 'arrived':
      return view.model === 'labs_import'
        ? `Your ${about} has arrived. Please clear your own items through customs, and pay URA by bank only.`
        : `Your ${about} has arrived in Uganda and is being cleared through customs for you.`;
    case 'completed':
      return `Your ${about} has been delivered. Check it today and report any problem in HelixPool within 2 days.`;
    default:
      return null;
  }
}
