# Order Leak

## What It Is

Order Leak is a browser-only teaching demo of deterministic AES-GCM-SIV, an exact-hypergeometric BCLO teaching profile, and binary CLWW order-revealing encryption over an 8-bit domain. It demonstrates that ciphertext equality and order are useful database features and also inference signals. It is not production crypto: the domains are deliberately small, and the concrete HMAC-SHA-256 PRF encoding is a documented lab profile rather than a standardized wire format.

The page ends with a **Challenge**: students write the recovery attack themselves in Python, run it in the page against fresh sealed columns, and measure how often it wins.

## Exhibits

1. The DBA view runs equality, range, and sorting queries on sealed values.
2. The attacker view receives only ciphertext observations and separately generated synthetic public data, then performs frequency matching, sorting, a simplified NKW-inspired CDF-boundary heuristic, and a separate pairwise MSDB-tree recovery.
3. Reveal scores every recovered cell against separately held truth. The randomized AES-GCM control is put through the same equality query and the same frequency attack as the leaky schemes, and the page reports what they returned at whatever row count is selected: no row matched, every stored ciphertext distinct, no bucket holding more than one row. Those figures are counted per run, not printed from the default — the claims suite runs the control at 240 rows and at 1,000 so a literal cannot be right at both.
4. The database query path has no decryption key. A separate local validation fixture decrypts each deterministic AES-GCM-SIV department ciphertext to authenticate its tag, discards the plaintext, and shows that authentication does not hide equality leakage.
5. Matching and shifted auxiliary populations show how inference quality depends on public-data fit; a 24-row option triggers a demo warning without claiming a universal statistical-stability threshold.
6. The Challenge lets a student's own Python program recover a deterministic department column and an order-revealing salary column, and shows that the same program recovers nothing useful from the randomized control.

## When to Use It

Use this to learn why encrypted database query features need an explicit leakage budget. Do not use it to select a database product, encrypt real records, or conclude that authenticated encryption alone prevents inference.

## Live Demo

https://systemslibrarian.github.io/crypto-lab-order-leak/

Choose any of the three columns, switch independently among DTE, OPE, ORE, and randomized AES-GCM, run a ciphertext query, recover it from public statistics, and reveal the cell-by-cell score. Every row stores the full three-column by four-scheme matrix; the controls select a real ciphertext, not a simulated view.

## What Can Go Wrong

Frequency ties are labelled ambiguous rather than guessed. Sorting is complete only for a dense column whose auxiliary distribution matches. Values outside the 8-bit OPE teaching domain are rejected. The randomized AES-GCM control uses a fresh 96-bit nonce for every row. It is not exempted from the attacks: the query and the recovery both run against it, and the verdict is computed from the bucket sizes they measure rather than asserted from the scheme name.

Row-count changes seal a replacement table transactionally: query controls pause while sealing, only the newest requested table may commit, and a delayed randomized query cannot overwrite a newer experiment's status.

## Challenge: recover a sealed column without the key

Both exercises ask for one Python function, `def recover(oracle) -> list`. It returns one value for each of the 500 rows, or `None` for a row that it cannot name.

| Exercise | `oracle.info()` | `oracle.column(...)` | Idea |
| --- | --- | --- | --- |
| Departments, sealed with DTE | the public share of each department: 52, 30, 14 and 4 percent, in a new order in every game | `"deterministic"`: AES-GCM-SIV with one key and one nonce for the column | match the counts of equal sealed values to the public shares |
| Salaries, sealed with ORE | the eight public salaries, all equally common | `"order-revealing"`: binary CLWW, eight digits from 0 to 2 | sort the sealed values with the public comparison rule |

`oracle.column("randomized")` gives the same rows under the randomized AES-GCM control. A program may call the two methods up to 8 times together in one game.

**Win rule.** Every game draws 500 new rows independently from the public distribution and makes new keys. A game is won when at least 450 rows (90%) are right, counted by the lab's own `compareRecovery`. A wrong length, a wrong type or a value outside the public table is an error, never a loss or a win.

**Predicted results.**

| Program | Departments | Salaries |
| --- | --- | --- |
| Worked solution | wins every game; two counts are in the wrong order in fewer than 6 of 100 million games | wins every game; a salary is missing in fewer than 1 of 10^28 games |
| Starter: one public value in every row | about 260 rows right, no win | about 62 rows right, no win |
| All 500 rows sorted, then cut into eight equal parts | does not apply | about 447 rows right, about half of the games won |
| Python's plain `sorted()` on the sealed values, without the public rule | does not apply | (2/3)^7, about 6% of the games won: each of the 7 places where the bands separate is in the right order with chance 2/3 |
| Equal values grouped but not counted: the first sealed value in the column gets the most common name, the next new one the second most common, and so on | about 25% of the games won | does not apply |
| Equal values grouped, names or salaries given to the groups at random | 1 of 24 games | 1 of 40,320 games |
| Worked solution on the randomized column | at most 4 rows right, no win | at most 8 rows right, no win |

Two details differ from the exhibits above the Challenge. The exhibits give Finance and Research the same public share, so frequency matching marks them as ambiguous; the Challenge uses four different shares. The Challenge also fills every value up with spaces to eight characters before AES seals it, because AES-GCM and AES-GCM-SIV do not hide the length of a value.

The same games are in the [Python kit](python/README.md) for work without the page. The kit is a separate Python version of the game that needs only the standard library. The page and the kit are both checked against `python/fixtures/column-recovery.json`, which holds published RFC 8452 and NIST vectors and two fixed games made with a third tool.

## Real-World Usage

Property-preserving encryption was popularized for encrypted database query systems such as [CryptDB](https://doi.org/10.1145/2043556.2043566). Deterministic encryption leaks equality; OPE and ORE leak ordering. The constructions and attacks are grounded in [RFC 8452](https://www.rfc-editor.org/rfc/rfc8452), [Boldyreva et al.](https://doi.org/10.1007/978-3-642-01001-9_13), [Chenette et al.](https://doi.org/10.1007/978-3-662-52993-5_24), [Naveed et al.](https://doi.org/10.1145/2810103.2813651), [Durak et al.](https://doi.org/10.1145/2976749.2978379), and [Grubbs et al.](https://doi.org/10.1109/SP.2017.44).

## How to Run Locally

```bash
npm install
npm run dev
```

## Build & Verify

```bash
npm test
npm run test:workflow
npm run build
npm run test:a11y
npm run test:mutations
npm run test:challenge-mutations
```

`npm test` runs the Python kit's tests and then the TypeScript unit tests, so it needs Python 3.10 or newer.

The suite has 48 unit tests, 22 Python kit tests, 8 workflow-control tests, and 38 production-browser claim, verdict-coverage, Challenge, and accessibility tests. A separate replay gate proves that all 12 recorded rendered-claim mutations are still caught. Another gate makes 44 deliberate mistakes in the Challenge's game code, one at a time, and requires the named unit test to catch each one; the result is in `mutation-evidence-challenge.json`. Two known-answer tests reproduce the RFC 8452 AES-128 and AES-256 empty-plaintext vectors. The suite also checks the live leakage explanation, full sealed matrix and ciphertext-only query API, atomic resealing and stale-query retirement, matching versus shifted auxiliary populations, all 65,536 CLWW comparisons, full-domain OPE monotonicity, exact hypergeometric support, dense-versus-sparse sorting behavior, grouped CDF-boundary matching, pairwise MSDB tree reconstruction, malformed ciphertext rejection, per-session key material for all three schemes, attack-module isolation, randomized-control uniqueness, score arithmetic, support-mismatch rejection, focus continuity after dynamic rerenders, edge cases, arithmetic text contrast, non-text contrast, reflow, and WCAG 2.1 A/AA across desktop and mobile states.

## Performance

The main demo uses 240-1,000 rows so each attack remains inspectable in a browser. The 24-row edge case is below the demo's 30-row warning threshold; the lesson explicitly notes that real frequency stability depends on the distribution and the representativeness of the auxiliary population.

---

*One of the browser demos in the [Crypto Lab](https://crypto-lab.systemslibrarian.dev/) suite.*

*"So whether you eat or drink or whatever you do, do it all for the glory of God." — 1 Corinthians 10:31*

## Rendered verdicts

Every outcome the page renders carries a `data-verdict` marker and every rendered
MEASUREMENT carries a `data-claim` one. Both families are held to the same rule: each
marker has a recorded §4.1c mutation in `e2e/verdict-mutations.ts` naming the edit that
forces it false, the passing baseline from the same run, and the assertion that then
failed.

A marker's words and its state are ONE claim. `e2e/expect-marker.ts` is the only way this
lab asserts one: `expectVerdict` checks the text, the `data-result` and the pass/fail
class in a single call, and `expectClaim` checks a measurement's text and its `data-value`
together. The record carries the mutation that proves this is load-bearing: moving a
per-row verdict's state while leaving its words alone is caught on `data-result` and the
paint, with no text assertion failing at all.

**That every recorded mutation goes through those helpers is checked over what RAN, not
over the spec's source text.** The rule here until 2026-09-22 matched
`expectVerdict(page, '<id>'` as a string in `e2e/claims.spec.ts`, and this README claimed
it made "a spec that merely mentions a marker id" fail the build. It did not. A mention is
what it enforced, and an independent audit defeated it three ways: comment the call out and
the string survives; keep the call but feed it values read off the page in the same test,
so it holds for any page; or satisfy the file-wide match from an unrelated call in another
test. The middle one was this lab's — with it in place the recorded `public-value` mutation
shipped the attacker's histogram as `["0","1","2","3"]` instead of the four department
names, gate green.

What is enforced now:

- each helper appends the `(test title, marker)` pair it **executes** to a run-scoped file,
  and the coverage job fails on any recorded mutation whose pair nobody executed. All three
  escapes above fail it, each naming the marker and the test;
- a helper handed an expectation that came back from a page read of the same marker throws
  rather than asserting, because such a call compares the page to itself;
- `claims.spec.ts` may not read page content by any other route (`textContent`,
  `getAttribute`, `evaluateAll`, an assigned `page.evaluate`), which leaves
  `expect-marker.ts` as the only way it can learn what the page says. This last one **is** a
  source scan, and it is a bypass guard on a runtime rule rather than the rule itself.

`npm run test:verdicts` runs the claims suite first (the pairs do not exist until it has
run) and then derives coverage by walking the rendered page rather than from any hand-kept
list. It fails if the page renders a marker with no recorded mutation, and separately if a
verdict word, verdict styling, or an unmarked number is rendered outside a marker -- which
is what catches a later contributor pasting in a raw banner, or painting a figure nothing
asserts. Three further tests prove those checks can fail: one adds exactly such a banner and
exactly such a number, one feeds a helper the page's own answer, and one asserts that a pair
nothing executed is not recorded as executed.

The denominator for all of that is `driveEveryState`, which visits every option of every
control that changes what renders: the column and scheme segments, the four row counts and
the three public populations. That is not decoration -- the `sample-warning` verdict
renders at exactly one row count, and before this walk existed it sat outside the set both
coverage rules enumerate over, unmarked and unrecorded, with every check green.

Every rendered aggregate is judged at more than one row count for the same reason. The ORE
comparison count is derived as `n(n-1)/2` and asserted at 240 rows and at 1,000; so are the
randomized control's distinct-ciphertext and bucket figures, which until 2026-09-22 had one
oracle running at the default only. With that single oracle, a page holding the literals
`240 of 240` and `240 rows into 240 ... largest 1` rendered *"matched 0 of 1000 sealed rows
... and 240 of 240 stored ciphertexts are distinct"* — two different row counts in one
sentence — with every test green. Both literals now die on the 1,000-row pass, and the
mutation that proves it is in the record.

The job runs as its own required check and `deploy` needs it, so neither a merge nor a
direct push to main can ship past it.


## Further reading

<!-- BEGIN GENERATED FURTHER READING -->

The research papers and specifications behind this lab: where each construction comes from, the attacks and analyses that test it, and the standards it follows. Each note says what that source adds to this lab.

- **Encrypted query processing with SQL-aware encryption.** Raluca Ada Popa, Catherine M. S. Redfield, Nickolai Zeldovich, Hari Balakrishnan. CryptDB: Protecting Confidentiality with Encrypted Query Processing. ACM Symposium on Operating Systems Principles (SOSP 2011), 2011, pp. 85-100. [doi:10.1145/2043556.2043566](https://doi.org/10.1145/2043556.2043566). Runs SQL queries over encrypted data with a collection of SQL-aware encryption schemes, so that a database administrator never sees decrypted data: the design that the lab's DBA view follows when it answers equality, range and sorting queries on sealed values without the key.
- **Frequency analysis and sorting attacks on DTE and OPE columns.** Muhammad Naveed, Seny Kamara, Charles V. Wright. Inference Attacks on Property-Preserving Encrypted Databases. ACM SIGSAC Conference on Computer and Communications Security (CCS 2015), 2015, pp. 644-655. [doi:10.1145/2810103.2813651](https://doi.org/10.1145/2810103.2813651). Recovers plaintext from deterministically and order-preserving encrypted database columns using only the encrypted column and public auxiliary data, with frequency analysis, sorting and new attacks based on combinatorial optimization: the frequency matching and sorting of the attacker view and of both Challenge exercises. The lab's CDF-boundary heuristic is a simplified version inspired by this paper, not its optimization attack.
- **Original order-preserving encryption scheme.** Alexandra Boldyreva, Nathan Chenette, Younho Lee, Adam O'Neill. Order-Preserving Symmetric Encryption. Advances in Cryptology - EUROCRYPT 2009, Springer, 2009, pp. 224-241. [doi:10.1007/978-3-642-01001-9_13](https://doi.org/10.1007/978-3-642-01001-9_13). The order-preserving scheme that this lab's OPE column implements, here in an 8-bit teaching profile with an exact hypergeometric sampler. Its ciphertexts sort like the plaintexts, which is why the sorting attack in the attacker view needs no key.
- **Order-revealing encryption with limited leakage.** Nathan Chenette, Kevin Lewi, Stephen A. Weis, David J. Wu. Practical Order-Revealing Encryption with Limited Leakage. Fast Software Encryption (FSE 2016), Springer, 2016, pp. 474-493. [doi:10.1007/978-3-662-52993-5_24](https://doi.org/10.1007/978-3-662-52993-5_24). The order-revealing scheme of this lab's ORE column and of the Challenge's salary column: a public rule compares two ciphertexts without the key. In the lab's binary version two ciphertexts also show where their values first differ, the leakage that the attacker view's MSDB tree reads.
- **What order-revealing encryption leaks besides order.** F. Betül Durak, Thomas M. DuBuisson, David Cash. What Else is Revealed by Order-Revealing Encryption? ACM SIGSAC Conference on Computer and Communications Security (CCS 2016), 2016, pp. 1155-1166. [doi:10.1145/2976749.2978379](https://doi.org/10.1145/2976749.2978379). Shows that ORE ciphertexts give away more plaintext than was thought: the leakage of concrete ORE schemes on non-uniform data allows more accurate recovery than their security theorems suggest, and correlated columns encrypted with ORE reveal more together than one by one. The MSDB-tree recovery in the attacker view uses this kind of scheme-specific leakage.
- **Leakage-abuse attacks on OPE and ORE.** Paul Grubbs, Kevin Sekniqi, Vincent Bindschaedler, Muhammad Naveed, Thomas Ristenpart. Leakage-Abuse Attacks against Order-Revealing Encryption. IEEE Symposium on Security and Privacy (S&P 2017), 2017, pp. 655-672. [doi:10.1109/SP.2017.44](https://doi.org/10.1109/SP.2017.44). Casts plaintext recovery from OPE- and ORE-encrypted databases as a non-crossing bipartite matching problem that can be fitted to each scheme's leakage, and recovers 99% of first names, 97% of last names and 90% of birthdates in a case study of customer records: a stronger form of the sorting and matching attacks in the attacker view and the salary exercise.
- **AES-GCM-SIV construction.** S. Gueron, A. Langley, Y. Lindell. AES-GCM-SIV: Nonce Misuse-Resistant Authenticated Encryption. RFC 8452, 2019. [doi:10.17487/RFC8452](https://doi.org/10.17487/RFC8452). The defining AES-GCM-SIV specification for the deterministic-encryption component.

<!-- END GENERATED FURTHER READING -->

The page and this list share `src/reading.json`. Run `npm run reading:write` in the application directory after editing it; the build runs `npm run reading:check`. [The verification record](docs/doi-verification.json) records bibliographic metadata and editions. Existing cryptographic code and dated research claims are unchanged.

## Related demos

Searchable encryption and format-preserving encryption are explicit non-goals here: searchable encryption adds token and access-pattern questions, while format-preserving encryption is deterministic but does not preserve order.

<!-- BEGIN GENERATED RELATED DEMOS -->

- [Search Vault](https://systemslibrarian.github.io/crypto-lab-search-vault/)
- [Dedup Vault](https://systemslibrarian.github.io/crypto-lab-dedup-vault/)
- [Format Ward](https://systemslibrarian.github.io/crypto-lab-format-ward/)
- [Compression Leak](https://systemslibrarian.github.io/crypto-lab-compression-leak/)

<!-- END GENERATED RELATED DEMOS -->
