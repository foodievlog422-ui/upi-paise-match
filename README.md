# upi-paise-match

[Hinglish mein padhein](README.hi.md)

Match manual UPI collections by giving every pending order a **unique amount** — base price + a few paise.

Two customers buy your ₹499 plan at the same time. One pays **₹499.01**, the other **₹499.02**. When the bank credit lands, the amount itself tells you which order it belongs to. No payment gateway, no guessing, no "bhaiya screenshot bhejo" in DMs.

Zero dependencies. Node 18+ and modern browsers. MIT licensed.

> ⚠️ **An amount match is a reconciliation hint, not proof of payment.** Always confirm the credit in your bank / UPI app and record the UTR before fulfilling an order. This library does not connect to any bank and cannot verify that money actually arrived.

## Install

```bash
npm install upi-paise-match
```

## Quick start

```js
import { createAllocator, buildUpiUri, formatINR } from "upi-paise-match";

const allocator = createAllocator({ ttlMs: 15 * 60 * 1000 });

// Customer starts checkout for a ₹499 plan:
const slot = allocator.allocate({ orderId: "ORD-1001", baseAmount: 499 });
// slot.amount === "499.01"  (next customer gets "499.02")

const uri = buildUpiUri({
  vpa: "yourshop@okhdfcbank",
  payeeName: "Your Shop",
  amountPaise: slot.amountPaise,
  note: "ORD-1001",
  reference: "ORD-1001",
});
// Put `uri` in a QR code (any QR library) or use it as a payment deep link.
// Ask the customer to pay exactly formatINR(slot.amountPaise) -> "₹499.01"
```

When a credit arrives:

```js
const match = allocator.matchPaymentText(
  "Your account is credited with Rs. 499.01. UPI Ref No: 434512345678",
);
match.allocation.orderId; // "ORD-1001"
match.utr; // "434512345678" — store this, it makes the match auditable

allocator.release("ORD-1001"); // free the slot after fulfilling
```

## How it works

- Each pending order gets the **lowest free offset** (1–99 paise) on top of its base amount.
- Final amounts are unique across **all** pending orders, not just orders with the same base price — ₹498.98 + 1 paisa and ₹498.00 + 99 paise can never both be live as ₹498.99.
- Allocations **expire** after `ttlMs` (default 30 minutes) and their slot becomes reusable, so abandoned checkouts don't block anyone.
- Money is handled in **integer paise** everywhere. Amounts with more than 2 decimal places are rejected, never silently rounded.

## API

### `createAllocator(options?)`

Options: `ttlMs` (default `1800000`), `minOffsetPaise` (default `1`), `maxOffsetPaise` (default `99`), `now` (clock function, useful for tests).

- `allocate({ orderId, baseAmount | baseAmountPaise, ttlMs? })` → `{ orderId, baseAmountPaise, offsetPaise, amountPaise, amount, createdAt, expiresAt }`. Throws `PaiseMatchError` with code `NO_SLOTS` when every offset is taken (the error carries `earliestExpiryAt`), or `DUPLICATE_ORDER` if the order already has a slot.
- `matchAmountPaise(amountPaise)` → allocation or `null`
- `matchPaymentText(text)` → `{ amountPaise, utr, allocation }`
- `release(orderId)` → `boolean`
- `get(orderId)`, `list()`, `sweep()`, `size`

The allocator is **in-memory, per process**. Running multiple server instances? Store allocations in your database with a unique constraint on the final amount and apply the same offset/expiry rules there.

### UPI links

- `buildUpiUri({ vpa, payeeName, amount | amountPaise, note, reference, merchantCode })` → NPCI-style `upi://pay?...` URI with proper percent-encoding (`%20`, not `+`). VPA and payee name are mandatory in the spec, so both are required and validated.
- `parseUpiUri(uri)` → `{ vpa, payeeName, amountPaise, currency, note, reference, merchantCode, extra }`
- `isValidVpa(vpa)` → format check only; it cannot tell you the account exists.

### Money helpers

- `toPaise(499.5)` → `49950`; also accepts `"₹1,499.50"`, `"Rs. 499"`, `"INR 0.01"`
- `fromPaise(49901)` → `"499.01"` (for UPI links)
- `formatINR(10000000)` → `"₹1,00,000.00"` (Indian digit grouping)
- `parsePaymentText(text)` → `{ amountPaise, utr }` extracted from a credit message you already have

### CLI

```bash
npx upi-paise-match uri --vpa shop@okaxis --name "My Shop" --amount 499.01 --note ORD-42
npx upi-paise-match parse-text "Credited Rs. 499.01 UPI Ref No: 434512345678"
```

## Limitations — read before using in production

- **99 concurrent slots per amount neighbourhood.** If more than ~99 customers check out the same-priced item within one TTL window, `allocate` throws `NO_SLOTS`. Shorten the TTL, queue checkouts, or use a real payment gateway at that scale.
- **The customer must pay the exact amount.** If they edit the amount in their UPI app, the credit won't match any order and you'll reconcile it manually.
- **This is not a payment gateway.** It doesn't collect money, confirm payments, handle refunds, or replace your bank statement. For serious volume, use a licensed payment aggregator.

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Good first contributions: more bank message formats for `parsePaymentText` (with a test), docs fixes, and examples.

```bash
npm test
npm run example
```

## License

[MIT](LICENSE)
