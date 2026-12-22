# Security Specification — ASTRAEA Hybrid Cloud (Firestore + TurboWarp Cloud)

## 1. Architecture & Quota Strategy
- **Real-time player positions, headings, speed mode, presence (0..10 slots)**: Transmitted exclusively through **TurboWarp Cloud** (`wss://clouddata.turbowarp.org`), consuming **0 Firebase reads/writes**.
- **Persistent progression & first-discoveries**: Stored in **Firebase Firestore** under strict owner-only / immutable-create rules, bounded to `limit(25)` one-time reads and debounced saves.
- **Estimated usage (10 players × 1 h/day × 30 days)**: ~300–500 reads/day (<1% of 50k Spark limit) and ~100–200 writes/day (<1% of 20k Spark limit).

## 2. Data Invariants
1. A `PilotProfile` document at `/pilots/{pilotId}` can only be read, created, or updated by the verified authenticated user whose `request.auth.uid == pilotId == data.uid`.
2. No PII (`email`, `phone`, `address`) is stored in `/pilots` or `/discoveries`.
3. `PilotProfile.createdAt` and `PilotProfile.uid` are immutable after creation; `updatedAt` MUST equal `request.time`.
4. `SystemDiscovery` documents at `/discoveries/{discoveryId}` are strictly **create-once / immutable** (no `update` or `delete`) so first-discovery ownership cannot be overwritten or vandalized.
5. Every string field enforces strict `.size()` bounds; every ID matches `^[a-zA-Z0-9_\-]+$`; `callsign` matches `^[a-zA-Z0-9 _\-]+$`.
6. Every `list` rule validates `resource.data` directly (no blanket `allow list: if isSignedIn()`). `/pilots` forbids `list` entirely.

## 3. Dirty Dozen Attack Payloads (All Must Return `PERMISSION_DENIED`)
1. **Identity Spoofing (Pilot create)**: User `A` attempts `POST /pilots/B` with `{ uid: "B", ... }`.
2. **UID Mismatch**: User `A` attempts `POST /pilots/A` with `{ uid: "B", ... }`.
3. **Shadow / Ghost Field**: User `A` creates `/pilots/A` with extra field `{ isAdmin: true }`.
4. **Email Unverified Write**: Unverified account (`email_verified: false`) tries creating `/pilots/A`.
5. **PII / Profile Cross-Read**: User `B` attempts `GET /pilots/A`.
6. **Blanket List Scraping**: User `B` attempts `LIST /pilots`.
7. **Timestamp Forgery (Create)**: User `A` supplies client `createdAt: "2099-01-01T00:00:00Z"`.
8. **Immutable Field Overwrite**: User `A` updates `/pilots/A` modifying `uid` or `createdAt`.
9. **Resource Poisoning (ID)**: User `A` writes `/discoveries/` with a 200-char junk ID containing `$` or spaces.
10. **Value Poisoning (Type/Range)**: User `A` updates `/pilots/A` with `jumps: -5` or `jumps: "999"` or `callsign: "<script>..."`.
11. **Discovery Overwrite / Vandalism**: User `B` attempts `UPDATE` or `DELETE` on `/discoveries/sys-0-0-0`.
12. **Discovery Spoofing**: User `A` creates `/discoveries/sys-0-0-1` with `discovererUid: "B"` or `planetCount: 999`.
