# HelixPool Fulfilment Layer Specification

**Scope:** Post-seal logistics, parcel tracking, exception handling, participant notifications, grant-audit document locker, and public tracking portal.  
**Database:** PostgreSQL (Cloud SQL) managed with Drizzle ORM (`src/db/schema.ts`).  
**Non-Goals (Explicit Exclusions):** No supplier ordering APIs, no goods payment processing, no automated supplier emails.

---

## 1. Fulfilment State Machine

Every consolidated consignment (`Batch`) progresses through a strict 15-state linear fulfilment pipeline. Transitions are validated by a pure state machine (`src/lib/stateMachine.ts`) and logged immutably to `state_transitions` (`from_state`, `to_state`, `actor`, `timestamp`, `note`).

### 1.1 Batch States (Ordered)

1. `awaiting_funds` — Batch sealed; waiting for participant deposits/PO clearances.
2. `funds_cleared` — All participating labs cleared for order placement.
3. `orders_placed` — Labs have placed orders with US/EU suppliers using the consolidation hub address.
4. `awaiting_inbound` — Parcels are en route from suppliers to the consolidation warehouse.
5. `consolidated` — All expected parcels are packed into one master air consignment (or rolled via resolved late exceptions).
6. `dispatched` — Master consignment handed to international air carrier (AWB issued).
7. `in_transit` — Airborne / transiting international hubs toward Entebbe (`EBB`).
8. `landed` — Arrived at destination airport (`EBB` / regional port).
9. `entry_filed` — Customs entry declaration submitted with clearing agent.
10. `in_clearance` — Active customs examination / regulatory assessment at airport.
11. `released` — Customs release granted; consignment cleared for pickup.
12. `splitting` — Consignment opened at local hub and split into lab-level deliveries.
13. `out_for_delivery` — Courier en route to each laboratory stores desk.
14. `delivered` — Signed proof of delivery captured for participating labs.
15. `closed` — Final freight variance reconciled, credits posted, and 5-year audit pack locked.

### 1.2 Transition Rules & Guards

- **Strict Progression:** Transitions must move sequentially (`index(to) === index(from) + 1`). Any skipped or backward jump throws `IllegalStateTransitionError`.
- **Exception Attachment:** Open `Exception` records can be attached to a batch in **any** state without changing the batch's current state.
- **Consolidation Gate (`awaiting_inbound -> consolidated`):**
  Every `InboundParcel` in the batch must be either:
  - In sub-state `packed`, **OR**
  - Covered by a `LATE_SUPPLIER_ITEM` exception whose `resolutionType` is `proceed_without`.
  Any parcel still in `expected`, `shipped_by_supplier`, `received_at_consolidator`, or `checked` blocks transition to `consolidated`.

### 1.3 Inbound Parcel Sub-State Machine

Each `LineItem` maps to one `InboundParcel` tracked independently:

```
expected -> shipped_by_supplier -> received_at_consolidator -> checked -> packed
```

Sub-state jumps (e.g., `expected -> packed`) throw `IllegalParcelTransitionError`.

---

## 2. First-Class Exception Model

Roughly 25% of cold-chain/import shipments encounter exceptions. Every exception uses one discriminated `fulfilment_exceptions` entity (`type`, `batch_id`, `affected_line_ids`, `affected_participant_ids`, `opened_at`, `opened_by`, `state: open | investigating | resolved`, `resolution_type`, `financial_impact_usd`, `resolution_note`, `resolved_at`, `metadata`).

| Type | Trigger / Actor | Required Metadata | Valid Resolutions | Financial / Credit Rule |
| :--- | :--- | :--- | :--- | :--- |
| `LATE_SUPPLIER_ITEM` | Auto sweep when parcel not received by `departure_date - 2 days` (or staff). | `expected_by`, `supplier_tracking` | `proceed_without` (recommended default) \| `hold_batch` | `proceed_without`: credits participant's shipping share via `ParticipantCredit`, item rolls to next batch. `hold_batch`: requires staff override & notifies all participants. |
| `SHORT_SHIPMENT` | Raised at parcel `checked` step. | `expected_qty_or_desc`, `received_qty_or_desc` | `supplier_replacement` \| `credit` \| `participant_accepts` | `credit` writes positive `ParticipantCredit` for shorted item value/fee adjustment. |
| `WRONG_ITEM` | Raised at parcel `checked` step. | `expected_desc`, `received_desc` | `supplier_replacement` \| `credit` \| `participant_accepts` | `credit` writes positive `ParticipantCredit` if agreed. |
| `CUSTOMS_HOLD` | Auto sweep when batch stays in `in_clearance` > configurable threshold (default `5` days). | `days_in_clearance`, `entry_number`, `holding_agency` | `documents_accepted` \| `inspection_cleared` \| `rerouted` | Escalates daily notification while open; optional fee credit/debit on resolution. |
| `TEMPERATURE_EXCURSION` | Logger upload or consolidator report. | `affected_line_ids`, `duration_minutes`, `max_temp_c` | `proceed` \| `replace` \| `credit` | **Never silently closed:** non-empty `resolution_note` strictly required. `credit` writes `ParticipantCredit`. |
| `DAMAGE_CLAIM` | Opened publicly by participant on tracking page with photo upload. | `photo_storage_key`, `claim_description` | `credit` \| `replacement_shipped` \| `rejected_no_fault` | `credit` writes `ParticipantCredit`. |
| `FREIGHT_VARIANCE` | Auto check when `|actual_wt - est_wt| / est_wt > band` (default `±15%`). | `estimated_wt_kg`, `actual_wt_kg`, `variance_pct`, `band_pct` | `credit_applied` \| `debit_applied` \| `absorbed_within_band` | Below `±15%`: absorbed silently. Above `±15%`: proportional credit/debit per participant in `ParticipantCredit` (**never cash refunds**). |

**Golden Financial Rule:** Every exception resolution with non-zero `financial_impact_usd` atomically inserts a `ParticipantCredit` ledger row. Cash refunds are never issued for small freight/clearance adjustments.

---

## 3. Notification Matrix & Rate-Limiting

Channels cascade in strict priority order via a provider-agnostic interface:
1. **WhatsApp Business Cloud API** (`whatsapp`)
2. **Africa's Talking SMS** (`sms`)
3. **Email** (`email`)

All templates live in `src/notifications/templates.ts` in plain, PI-friendly language with zero internal status codes or logistics jargon.

### 3.1 Rate-Limiting Rule

- Maximum **1 outbound message per participant per hour** across standard state/exception alerts.
- Any additional notification triggered within 60 minutes of the participant's last send is stored in `notification_logs` with `delivery_status = 'queued_rate_limit'`.
- The background digest flush job (`notification_digest_flush`) combines all queued notifications for a participant into one plain-language digest once the 1-hour window clears.

### 3.2 State Entry Notifications

| Batch State | Fires Notification? | Plain-Language Summary Sent to Participant |
| :--- | :--- | :--- |
| `awaiting_funds` | Yes | Batch confirmed; deposit instructions shared so orders can proceed. |
| `funds_cleared` | Yes | All payments cleared; ready to place supplier orders. |
| `orders_placed` | Yes | Supplier orders placed; share your tracking number when dispatched. |
| `awaiting_inbound` | No (logged silently; individual parcel updates inform if needed) | — |
| `consolidated` | Yes | All reagents packed into the consolidated air consignment. |
| `dispatched` | Yes | Shipment departed origin hub with air waybill reference. |
| `in_transit` | No (avoid alert fatigue unless delayed) | — |
| `landed` | Yes | Consignment landed at Entebbe (`EBB`) and queued for customs filing. |
| `entry_filed` | Yes | Customs entry filed with entry number and clearance start notice. |
| `in_clearance` | Yes | Shipment is being cleared at Entebbe with expected release window. |
| `released` | Yes | Customs release granted; moving to local sorting. |
| `splitting` | No | — |
| `out_for_delivery` | Yes | Courier is on the way to your laboratory stores. |
| `delivered` | Yes | Delivered and signed; audit documents available in your locker. |
| `closed` | Yes | Batch closed; final freight reconciliation and any credit posted. |

### 3.3 Exception Event Notifications

- `LATE_SUPPLIER_ITEM`: Notifies affected lab immediately; if resolved `hold_batch`, notifies **every** participant in the batch; if `proceed_without`, notifies affected lab of credit & next-batch roll.
- `SHORT_SHIPMENT` / `WRONG_ITEM`: Notifies affected lab with expected vs. received summary and options.
- `CUSTOMS_HOLD`: Initial alert on open + **daily escalation** while remaining `open` or `investigating`.
- `TEMPERATURE_EXCURSION`: Immediate plain-language cold-chain alert to affected labs with duration and peak temperature.
- `DAMAGE_CLAIM`: Confirmation sent on submission + resolution update when closed.
- `FREIGHT_VARIANCE`: Notification sent **only** when variance exceeds `±15%` explaining the exact credit/debit applied to their ledger.

---

## 4. Documents Locker & 5-Year Audit Retention

Every batch and participant retains S3-compatible object keys with HMAC-signed URLs and `retention_until = created_at + 5 years`:
- Supplier invoices (`supplier_invoice`)
- Inbound parcel receipts (`inbound_parcel_receipt`)
- Master air waybill (`master_air_waybill`)
- Customs entry (`customs_entry`)
- Release note (`release_note`)
- Delivery proof (`delivery_proof`)
- HelixPool invoice (`helixpool_invoice`)
- Component-wise allocation breakdown (`allocation_breakdown`) — stored as immutable component fields (`freightShareUsd`, `fixedShareUsd`, `perLineShareUsd`, `specialChargesUsd`, `serviceFeeUsd`, `creditAppliedUsd`) so grant audits render identically years later.
