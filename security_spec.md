# TSNChatbot Firestore Security Specification

## Phase 0: Data Invariants & Access Control Matrix

### 1. Sole Owner/Admin Guarantee
- **Owner Identity**: `request.auth != null && request.auth.token.email_verified == true && request.auth.token.email == 'reynaldijulian05@gmail.com'`.
- **No Other Admin Allowed**: Every other authenticated user MUST have `role == 'user'`. Even the Owner cannot assign `role == 'owner'` to any email other than `reynaldijulian05@gmail.com`.

### 2. Collection Access Matrix
- **`/users/{userId}`**:
  - `get`: Owner OR `request.auth.uid == userId` (strict PII isolation — no cross-user profile reading).
  - `list`: Owner ONLY.
  - `create`: Authenticated self-registration (`request.auth.uid == userId`) OR Owner.
    - Non-owner create MUST enforce `role == 'user'`, `status == 'active'`, `email == request.auth.token.email`, `uid == userId`, empty initial `assignedStoreIds` on public Google signup, and strict `hasOnly` field allowlist.
    - Owner self-create enforces `role == 'owner'`, `accountCategory == 'platform_owner'`, `email == 'reynaldijulian05@gmail.com'`, `status == 'active'`.
  - `update`:
    - Owner can update `displayName`, `status`, `assignedStoreIds`, `accountCategory`, `whatsapp`, `businessNote`, `driveAccountFileId`, `updatedAt`, while keeping `uid`, `email`, `createdAt` immutable and ensuring `role == 'owner'` is ONLY allowed when `email == 'reynaldijulian05@gmail.com'`.
    - Standard `user` self-update (`request.auth.uid == userId && !isOwner()`) can ONLY touch `displayName`, `whatsapp`, `contactEmail`, `businessNote`, `updatedAt`.
  - `delete`: Owner ONLY, and Owner cannot delete the `reynaldijulian05@gmail.com` record.
- **`/stores/{storeId}`**:
  - `read`: Owner OR active user whose explicit `assignedStoreIds` includes `storeId` (never `'*'`).
  - `create`, `delete`: Owner ONLY.
  - `update`: Owner OR active user assigned to `storeId`, with bounded payload size (`catalogJson.size() <= 200000`).
- **`/workerBindings/{bindingId}`**:
  - Owner OR owning Business Owner (`ownerUid == request.auth.uid`) may manage up to 3 worker slots per store.
- **`/storeRequests/{requestId}`**:
  - Business Owner creates with `status == 'pending_owner_approval'` and can read own requests; Platform Owner exclusively reviews/approves.
- **Default Deny**: All other paths explicitly denied (`allow read, write: if false;`).

## Dirty Dozen Red-Team Checklist
1. **Self-Assigned Owner Role**: Public user attempts `create /users/{uid}` with `{ role: 'owner' }` -> **DENIED** (`role == 'user'` required for `!isOwner()`).
2. **Email Spoofing / Unverified Email**: Unverified token claiming `reynaldijulian05@gmail.com` -> **DENIED** (`email_verified == true` required).
3. **Shadow Update Privilege Escalation**: Standard user runs `update /users/{uid}` changing `role` or `status` or `assignedStoreIds` -> **DENIED** (strict `diff(resource.data).affectedKeys().hasOnly(...)`).
4. **Cross-User PII Leak**: Standard user runs `get /users/{otherUid}` or `list /users` -> **DENIED**.
5. **Suspended User Write**: Suspended user attempts `update /stores/{storeId}` -> **DENIED** (`status == 'active'` check).
6. **Unassigned Store Tampering**: User assigned only `['bot1']` attempts `update /stores/bot2` -> **DENIED** (`'*' in assignedStoreIds || storeId in assignedStoreIds`).
7. **Payload Bloat / Value Poisoning**: Oversized strings (`displayName > 100`, `catalogJson > 200000`, `assignedStoreIds.size() > 25`) or unknown fields -> **DENIED** (`hasOnly` + length bounds).
8. **Invalid Document ID Injection**: Path traversal or malformed `userId` / `storeId` -> **DENIED** (`isValidId` regex check).
