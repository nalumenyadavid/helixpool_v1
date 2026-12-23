# Security Specification & Payload-First TDD — HelixPool

## 1. Data Invariants
1. **Owner-Bound Private Sequences (`/orders/{orderId}`)**: An encrypted order cannot exist without an authenticated verified `ownerId == request.auth.uid`, a valid parent `/pools/{poolId}` that exists, and an atomically created sibling `/customsManifests/{orderId}` (`existsAfter`).
2. **Anti-Self-Escalation (`/users/{userId}` & `/teamDirectory/{memberId}`)**: A non-admin user may only create their own profile with `role == 'Researcher'` and may never mutate their own `role` field on update.
3. **No PII Leakage**: Emails and key fingerprints reside strictly in `/users/{userId}`, readable only by the owner or an Admin. `/teamDirectory/{memberId}` and `/customsManifests/{manifestId}` exclude personal emails, phones, and raw/encrypted nucleotide sequences.
4. **Atomic Pool Booking**: Creating an `/orders/{orderId}` requires that the sibling `/customsManifests/{orderId}` is created in the same atomic batch (`existsAfter`) and `/pools/{poolId}` exists.
5. **Terminal State Locking**: Once a `/pools/{poolId}` reaches `'Completed'`, non-admin coordinators cannot revert or alter it.
6. **Strict Timestamp Integrity**: All `createdAt` and `updatedAt` fields must equal `request.time`.
7. **Zero `get()`/`exists()` in `allow list`**: List rules evaluate strictly against `request.auth` and `resource.data`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unauthenticated Pool Creation**: Unauthenticated client posts to `/pools/pool_1` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoofing**: Authenticated user with `email_verified: false` spoofs `nalumenyad@gmail.com` to read `/users/other` -> `PERMISSION_DENIED`.
3. **Self-Assigned Admin Escalation**: Researcher creates `/users/{uid}` with `role: 'Admin'` -> `PERMISSION_DENIED`.
4. **Role Self-Promotion on Update**: Researcher updates `/teamDirectory/{uid}` changing `role` to `'Logistics Coordinator'` -> `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Researcher creates `/orders/ord_1` with extra field `isCustomsBypassed: true` -> `PERMISSION_DENIED`.
6. **ID Poisoning**: Client writes to `/pools/` with a 200-char junk ID containing `/` or `$` -> `PERMISSION_DENIED`.
7. **Orphaned Order Write**: Researcher creates `/orders/ord_orphan` without creating `/customsManifests/ord_orphan` or referencing an existing `/pools/{poolId}` -> `PERMISSION_DENIED`.
8. **Cross-Owner Sequence Read**: Researcher A attempts `get` on Researcher B's `/orders/ord_b` -> `PERMISSION_DENIED`.
9. **Blanket Order List Scraping**: Researcher A attempts `list` on `/orders` without `where('ownerId', '==', uidA)` -> `PERMISSION_DENIED`.
10. **Client Timestamp Forgery**: Client creates `/pools/pool_2` with backdated `createdAt` instead of `serverTimestamp()` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Update**: Coordinator updates `/pools/pool_1` with `bookedSlots: "unlimited"` or `status: "Free"` -> `PERMISSION_DENIED`.
12. **Terminal Pool Tampering**: Coordinator attempts to reopen a `'Completed'` pool back to `'Open for Slots'` -> `PERMISSION_DENIED`.
