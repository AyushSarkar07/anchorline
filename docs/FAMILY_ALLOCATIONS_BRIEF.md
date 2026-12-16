# Family allocations: what they are and what to send

## Pasting from a spreadsheet
In `/ops/families` paste one family per line (name and percentage, or family id, name and percentage; tab, comma or semicolon separated). **Fill the table** loads the rows and reports any bad line; nothing is saved until the total is exactly 100.0000% and you press Save.

## The situation in one paragraph
Anchorline Capital manages the savings of **14 client families** in one pooled portfolio. The assignment says each family's representative should see **only their own family's share**. To show a family "its share", the system needs one number per family: **what percentage of the pooled portfolio that family owns.** The assignment did **not** supply those 14 numbers. So the system shows an **equal split (1/14 = 7.1429% each) labelled "illustrative"** on every family dashboard. That is honest, safe and good enough to demonstrate the feature. It is not real data.

## What the numbers mean (an example)
If Family 03 put in 18% of the money, then:
- Their initial capital = 18% × $100,000 = **$18,000**
- Their current value = 18% × the portfolio's current equity
- Their realised and unrealised profit and loss = 18% of each portfolio figure
- Their exposure per stock = 18% of each position

So the family dashboards do not run separate trades. They are the same single paper portfolio, scaled by each family's share. The 14 shares **must add up to exactly 100%**, because the family views are checked to add back up to the overall portfolio.

## Do you need to send anything?
## What "verified" means
The family dashboards say VERIFIED only when a sign-off is recorded for the exact allocation version on screen: who confirmed it, how (the operator, Karthik signed in, or an e-mail from the authorised address saying CONFIRM ALLOCATION), when, and on what basis. Placeholders can never be verified. Changing any percentage creates a new version that shows RECORDED until it is confirmed again. No outside source can check family ownership, because it is not public, so the sign-off is the verification.

**Done for the submission.** The 14 percentages you supplied (eight at 7.1429% and six at 7.1428%, totalling exactly 100.0000%) were loaded as allocation version 1 and signed off by the operator on 16 December 2026. The family dashboards show them as VERIFIED, and the history is on System Activity.

**Only if someone gives you real numbers** (Karthik, Mr Anand, or whoever holds the client ledger), enter them yourself. You don't need to send them to anyone:
1. Sign in as Karthik at https://anchorline-beryl.vercel.app/login.
2. Open **https://anchorline-beryl.vercel.app/ops/families**. There is also a link on the Overview and the Risk Monitor pages while the values are still placeholders.
3. Type each family's real name and percentage. A running total shows beside the table. **Save is enabled only at exactly 100.0000%.**
4. Click **Save real allocations**. The server re-checks the total and rejects anything other than 100%, saving nothing. After saving, all 14 family dashboards show the real names and shares and drop the "illustrative" banner.

## What to ask for if you have to chase it
Ask whoever manages the clients (Karthik or Mr Anand) one question:

> "For the Anchorline pilot, what percentage of the pooled ₹/$ portfolio does each of the 14 families own? I need one percentage per family, totalling 100%, plus each family's display name."

The answer can be a list like `Family name: 12.5%`, or the amounts each family invested, out of which you work out the percentages: `family amount ÷ total of all 14 amounts × 100`.

## Rules the system enforces, so you can't break anything
- Exactly 14 families (ids `fam-01` to `fam-14`), no more, no fewer.
- Every percentage between 0 and 100, total exactly 100.0000 (four decimals).
- Only Karthik can edit. A demo session cannot change real allocations.
- Every change is recorded in the audit trail (System Activity page).
- No other family's data is ever sent to a family's browser.

## What I will not do
I will not invent "realistic" unequal percentages. Numbers that look real but aren't would misstate who owns what, and the assignment forbids inventing family allocations.
