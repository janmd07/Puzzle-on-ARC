# Score submission audit and fix (final report)

Status: changes are in the working tree only. Not committed, pushed or deployed.

## What was reported

A Classic game was verified by the server (score 4,642) but the on-chain transaction failed with the generic message "Something went wrong. Please try again."

## Root cause: what is proven and what is not

Proven by evidence:

1. No transaction exists on-chain for that session. The wallet's last transaction on Arc predates the game, the contract has no record of it, and there is no pending nonce. The failure therefore happened between the Submit button and the broadcast, in the wallet or gas-estimation step.
2. The old error handler discarded the wallet's own message. Any error it did not recognise became the generic text, so the real reason cannot be recovered after the fact.
3. The old handler also treated the word "reverted" as proof of a contract revert. viem words every `writeContract` failure as "The contract function reverted with the following reason: <wallet text>", so a wallet failure was mis-reported as the contract rejecting the score.
4. The same wallet's explorer history shows a different failure from an earlier day: a transaction that was mined and reverted with `SessionAlreadySubmitted()`. It re-sent a score that was already recorded two minutes earlier. The app had no duplicate guard, so the player paid for a doomed transaction.
5. The server, signed approval, contract, chain ID, fees and receipt path all work in production. Real games played through the live site and the live API from throwaway wallets were confirmed on Arc Testnet, including a better score replacing a wallet's own leaderboard entry.

Not proven: the exact wallet message behind the 4,642 failure. The new code records and shows it if it happens again.

## Fixes

| Area | File and function | Change |
| --- | --- | --- |
| Error decoding | `src/lib/contract.ts` `describeError` | Walks the whole cause chain. Decodes contract errors by name (the ABI now carries the contract's custom errors). Only a real RPC revert counts as a contract revert. Unknown wallet errors show the wallet's own wording plus technical details. |
| Pre-flight | `src/blockchain/submitScore.ts` `useScoreSubmission` | Simulates the call on-chain before the wallet opens, estimates gas and passes a limit with headroom, checks the USDC fee balance, and reports contract problems by name. |
| Duplicates | same | Never sends while a transaction is pending or confirmed. A score the contract already holds is recognised and no second transaction is sent. |
| Link recovery | `src/blockchain/findSubmissionTx.ts` | Finds the transaction that recorded a session from the chain alone, without the leaderboard index. |
| Safe retry | `submitScore.ts`, `submissionState.ts` | Retry fetches a fresh approval for the same verified session. A retry in progress is shown as "checking", not as the previous failure. |
| Never lose a score | `server/sessions.ts` `listPending`, `sessionStatus`; `server/handler.ts`; `src/components/PendingScores.tsx` | Lists verified scores that are not on-chain and lets the player submit them later without playing again. |
| Unlimited play | `server/sessions.ts` `createSession` | Unfinished games no longer block new ones: the oldest are dropped. Verified sessions are never dropped. No submission limit exists for Classic or Time Attack. |
| Daily rule | unchanged | One session per wallet per day (database index) and one accepted score per wallet per day (contract). |
| UI | `ResultsScreen.tsx`, `GameStage.tsx`, `PlayView.tsx`, `useGame.ts`, `api.ts` | Technical-details line, "your score is saved" note, approval refresh returns the new approval. |

Security is unchanged: the server still replays every move and computes the score, approvals stay bound to the wallet and to the session, the contract, signer and chain ID are untouched, and no secret reaches the browser.

## Verification

Mocked or simulated (no real chain): error-decoding unit tests (including real viem error objects), submission-state tests, database tests for unlimited sessions, pending list, approval re-issue and index recognition, and the 34-check browser flow with a mock wallet.

Real Arc Testnet, throwaway wallets funded from the faucet:
- Production site, real signing wallet in a headless browser: Classic game verified and confirmed.
- Production API plus direct submissions: a non-improving score and an improving score (replacing the wallet's own board entry) both confirmed.
- Local build against the real chain, browser, signing wallet:
  - Classic game 1: cancelled, then wallet error, then a mined out-of-gas revert, then confirmed. Each retry reused the same verified score.
  - Classic game 2: confirmed.
  - Time Attack, two runs: both confirmed.
  - Unsent verified score recovered from the pending list and confirmed.
  - Four sessions already on-chain were recognised without a second transaction, and the right transaction links were recovered from the chain.
- Daily Challenge: second start the same day refused; a Daily score confirmed; another start after submitting refused; the contract refused a second Daily score for the same wallet and day (simulated).
- Node-runtime test: the API compiled to plain ES modules and run in separate Node processes against PostgreSQL and the real contract.

Final checks: lint and typecheck 0 errors; 121 of 121 tests; production build succeeds.

## Remaining items

- Deploy needed: production does not have these fixes until the changes are committed and deployed.
- The cause of the 4,642 failure stays unproven (see above).
- Browser tests used a headless browser with a signing test wallet. A real MetaMask or Coinbase Wallet extension, and real phones, were not tested.
- The public Arc RPC rate-limits bursts; the indexer stops cleanly and resumes. Setting `RPC_URL_Arc_Testnet` makes indexing steadier.
- The test wallet key used for real-chain tests was shredded after the tests. The wallet is no longer needed.
