# upi-paise-match

[English](README.md) | **Hinglish**

Har pending order ke base price mein kuch paise jodkar ye library uske liye ek **unique amount** tay karti hai. Isse aap manual UPI payments ko sahi order se match kar sakte hain.

Maan lijiye do customers ek hi waqt par aapka ₹499 ka plan khareedte hain. Pehle customer ko **₹499.01** aur doosre ko **₹499.02** pay karne hain. Ab agar aapke account mein ₹499.02 aate hain, toh aap us payment ko doosre order se match kar sakte hain. Iske liye payment gateway ki zaroorat nahi padti, aur aapko DM mein “bhaiya, screenshot bhejo” bhi nahi kehna padta.

Is library ki koi external dependency nahi hai. Ye Node.js 18+ aur modern browsers mein chalti hai. Iska license MIT hai.

> ⚠️ **Sirf amount match hone se payment confirm nahi hoti.** Isse bas ye andaza milta hai ki payment kis order ki ho sakti hai. Order poora karne se pehle apne bank ya UPI app mein check karein ki paise account mein aa gaye hain. Transaction ka UTR bhi record kar lein. Ye library kisi bank se connect nahi hoti, isliye ye khud verify nahi kar sakti ki paise aaye hain ya nahi.

## Install karein

```bash
npm install upi-paise-match
```

## Shuru kaise karein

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

Jab aapko account mein paise aane ka message mile, toh use is tarah match karein.

```js
const match = allocator.matchPaymentText(
  "Your account is credited with Rs. 499.01. UPI Ref No: 434512345678",
);
match.allocation.orderId; // "ORD-1001"
match.utr; // "434512345678" — store this, it makes the match auditable

allocator.release("ORD-1001"); // free the slot after fulfilling
```

## Ye kaise kaam karta hai?

- Har pending order ke base amount mein 1 se 99 paise ke beech ki **sabse chhoti available rakam** jodi jaati hai. Is extra rakam ko _offset_ kehte hain.
- **Sabhi pending orders** ke final amounts alag hote hain, chahe unke base prices alag hi kyun na hon. Maan lijiye ₹498.98 mein 1 paisa jodkar ₹498.99 pehle hi kisi order ko diya ja chuka hai. Jab tak woh slot use mein hai, library ₹498.00 ke kisi doosre order mein 99 paise jodkar use bhi ₹498.99 nahi degi.
- `ttlMs` mein diya gaya waqt poora hote hi allocation **expire** ho jaata hai aur uska slot phir se available ho jaata hai. Default time 30 minute hai. Is tarah agar koi customer checkout beech mein chhod de, toh bhi slot hamesha ke liye block nahi hota.
- Library har amount ko **paise mein poore number (integer)** ke roop mein rakhti hai. Jaise ₹499.01 ko 49901 paise maana jaata hai. Agar amount mein decimal ke baad 2 se zyada digits hain, toh library use reject karti hai. Woh amount ko apne aap round nahi karti.

## API

### `createAllocator(options?)`

Allocator banate waqt aap ye options set kar sakte hain.

- `ttlMs` (default `1800000`) tay karta hai ki slot kitne milliseconds tak reserve rahega.
- `minOffsetPaise` (default `1`) base amount mein jode jaane wale paison ki minimum limit hai.
- `maxOffsetPaise` (default `99`) base amount mein jode jaane wale paison ki maximum limit hai.
- `now` ek function hai jo current time deta hai. Tests mein time control karne ke liye ye kaam aata hai.

Allocator ke methods aur properties neeche diye gaye hain.

- `allocate({ orderId, baseAmount | baseAmountPaise, ttlMs? })` → `{ orderId, baseAmountPaise, offsetPaise, amountPaise, amount, createdAt, expiresAt }`
  - Agar saare offsets use mein hain, toh `PaiseMatchError` ka code `NO_SLOTS` hota hai. Error mein `earliestExpiryAt` bhi milta hai, jo batata hai ki sabse pehla slot kab expire hoga.
  - Agar is order ke liye pehle se hi slot reserve hai, toh error code `DUPLICATE_ORDER` hota hai.
- `matchAmountPaise(amountPaise)` → matching allocation milta hai. Agar koi match na mile, toh `null` milta hai.
- `matchPaymentText(text)` → `{ amountPaise, utr, allocation }`
- `release(orderId)` → `boolean`
- `get(orderId)`, `list()`, `sweep()`, `size`

Har process ka allocator apne allocations **usi process ki memory** mein rakhta hai. Agar aap ek se zyada server instances chala rahe hain, toh allocations ko database mein store karein. Final amount par unique constraint lagayein aur database mein bhi offset aur expiry ke wahi rules follow karein.

### UPI links

- `buildUpiUri({ vpa, payeeName, amount | amountPaise, note, reference, merchantCode })` → NPCI ke format mein `upi://pay?...` URI banata hai. Percent-encoding mein space ke liye `%20` use hota hai, `+` nahi. UPI specification ke mutabik VPA aur payment lene wale ka naam dono zaroori hain. Library dono ko validate karti hai.
- `parseUpiUri(uri)` → `{ vpa, payeeName, amountPaise, currency, note, reference, merchantCode, extra }`
- `isValidVpa(vpa)` → sirf VPA ka format check karta hai. Isse ye pata nahi chalta ki us VPA se juda account maujood hai ya nahi.

### Amount convert aur format karne ke helpers

- `toPaise(499.5)` → `49950`. Aap `"₹1,499.50"`, `"Rs. 499"` aur `"INR 0.01"` jaise inputs bhi de sakte hain.
- `fromPaise(49901)` → `"499.01"`. Ye format UPI links mein kaam aata hai.
- `formatINR(10000000)` → `"₹1,00,000.00"`. Ismein commas Indian numbering system ke hisaab se lagte hain.
- `parsePaymentText(text)` → `{ amountPaise, utr }`. Ye aapke paas pehle se maujood credit message se amount aur UTR nikaalta hai.

### CLI

```bash
npx upi-paise-match uri --vpa shop@okaxis --name "My Shop" --amount 499.01 --note ORD-42
npx upi-paise-match parse-text "Credited Rs. 499.01 UPI Ref No: 434512345678"
```

## Production mein use karne se pehle ye limitations samajh lein

- **Ek hi base price ke liye ek waqt mein zyada se zyada 99 slots milte hain.** Default settings mein agar ek hi price ke saare 99 slots reserve hain, toh agle checkout par `allocate` se `NO_SLOTS` error milega. Aas-paas ke base prices wale orders bhi inmein se kuch slots le sakte hain. Aise mein aap slot reserve rehne ka time (TTL) kam kar sakte hain, checkouts ko queue mein rakh sakte hain ya payment gateway use kar sakte hain.
- **Customer ko wahi amount pay karna hoga jo use diya gaya hai.** Agar customer UPI app mein amount badal deta hai, toh payment sahi order se match nahi ho paayegi. Aapko use manually check karna hoga.
- **Ye library payment gateway ka kaam nahi karti.** Ye paise collect nahi karti, payments confirm nahi karti aur refunds handle nahi karti. Ye aapke bank statement ki jagah bhi nahi le sakti. Agar aap bahut saari payments process karte hain, toh licensed payment aggregator use karein.

## Contribute kaise karein

Aap issue khol sakte hain ya pull request bhej sakte hain. Shuru karne se pehle [CONTRIBUTING.md](CONTRIBUTING.md) padh lein. Pehli contribution ke liye aap `parsePaymentText` mein kisi aur bank ke credit message ka format aur uska test add kar sakte hain, documentation sudhaar sakte hain ya naye examples likh sakte hain.

```bash
npm test
npm run example
```

## License

[MIT](LICENSE)
