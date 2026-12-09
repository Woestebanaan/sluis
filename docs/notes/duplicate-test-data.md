# Test data for duplicate detection

Milestone 7 looks for duplicates between tools, within one tool and within one project (PLAN.md
section 13). My test Azure DevOps organization has dummy data for two of those three:
`sluis` (Basic process) and `sluis-agile` (Agile), added 2026-11-06. Between-tools pairs need Jira.

Items #71 to #83 repeat existing work on purpose. They have no Duplicate links, because finding them is
the detector's job.

## Baseline

The scores come from `findDuplicates` in `packages/core` as it stood before milestone 7, with
`withinTool: true`, over 80 synced items. A score of 0.60 or higher is a suggestion at "balanced"; 0.40
or higher at "loose". Titles only: embeddings and the AI judge don't exist yet.

| New item | Same work as | Scope | Score | Should be found by |
|---|---|---|---|---|
| #71 Show the expected delivery date in the shopping cart | #5 Show expected delivery date in the cart | same project | 0.91 | words |
| #72 Discount code gives the wrong cart total | #10 Cart total is wrong with a discount code | same project | 0.89 | words |
| #73 Refund an order from the order page | #13 Refunds from the order page | same project | 0.99 | words |
| #74 Let the app user know once a parcel has been sent | #17 Push notification when an order ships | same project | not found | embeddings, judge |
| #75 Download an invoice as a PDF | #46 Download invoices as PDF | same project | 0.99 | words |
| #76 Password reset link expires too soon | #58 Password reset link expires too early | same project | 0.84 | words |
| #77 Show the parcel location on a map | #50 Track a parcel on a map | same project | 0.53 | embeddings, judge |
| #78 Send each support request to the right product team | #52 Route tickets by product | same project | not found | embeddings, judge |
| #79 Show expected delivery date in the cart | #5, same title | same tool | 0.99 | words |
| #79 Show expected delivery date in the cart | #71 | same tool | 0.91 | words |
| #80 Reset a password by email | #42, same title | same tool | 0.99 | words |
| #81 Sign in using a passkey | #19 Sign in with a passkey | same tool | 0.78 | words |
| #82 Redesign the checkout (Feature) | #1 Checkout redesign (Epic) | same tool | 0.93 | words |
| #83 Blank page when the payment provider times out (Bug) | #15 Payment provider timeout shows a blank page (Issue) | same tool | 0.50 | embeddings, judge |

Linked by the tool, so these should be confirmed pairs rather than suggestions: #16 with #11, and #54
with #53.

## Wrong suggestions to get rid of

At "balanced", the baseline also suggests these:

| Pair | Score | Why it's wrong | What should stop it |
|---|---|---|---|
| #11 and #30 Show iDEAL in the method list | 0.64 | #30 is #11's own child task | The rule against ancestors and descendants |
| #5 and #25 Add delivery date to the cart API | 0.60 | #25 is #5's own child task | The same rule |
| #11 Add iDEAL and #12 Add Bancontact | 0.77 | Related, but different work | The AI judge should say `related` |

At "loose", most of the extra pairs are a story with a task in the same project, such as #10 and #32
or #43 and #63. The compatible-kinds rule for one project should remove those.

## What milestone 7 should reach

- Every pair in the table above is suggested after the AI judge, or at least ends up as a candidate it
  reads, including the reworded ones.
- #11 and #30, and #5 and #25, are never candidates.
- #11 and #12 get a `related` verdict, so they don't show as a suggestion.

The data can drift: these are real items that anyone with access can change. Check the titles before
relying on the ids.

## Milestone 7, 2026-11-09

`pnpm eval:duplicates -- --data live` synced the three test projects (86 items) with the read
tokens into an in-memory database, ran candidate selection and the AI judge (`qwen3.8-27b`,
reasoning effort `medium`) on the cluster's llama.cpp, and checked the table above. **Without
embeddings**: running a downloaded llama.cpp build on the dev machine was blocked, so the
embeddings model wasn't available here and candidates came from word matching at "loose" only.

- 26 candidate pairs, 2 of them linked by the tool (#16 with #11, #54 with #53: confirmed, not
  suggested). The judge took 24 pairs in 249 s, about 10 s a pair, with no failures.
- Verdicts: 12 duplicate, 1 overlap, 7 related, 4 different.
- **12 of 14 expectations met.** Every reworded pair that word matching reaches is judged a
  duplicate, including #77 and #50 (0.53) and #83 and #15 (0.50), which "balanced" alone missed.
  #71 and #5 came out as `overlap` (72%), which still shows as a suggestion.
- **Missed: #74 and #17, #78 and #52.** Word matching doesn't find them at all; they need the
  embeddings' nearest neighbours. This is still open until a scan runs with an embeddings
  model (README, step 13).
- #11 and #30, and #5 and #25, are never candidates: the ancestor rule removes them.
- #11 and #12 (iDEAL and Bancontact) aren't a candidate any more at "loose" with the kinds rule, so
  the judge never had to say `related` for them.
- New items since the baseline (SCRUM-5 "test task", #84 "test-task") were judged a duplicate
  between the tools at 65%: placeholder test items with the same name.
