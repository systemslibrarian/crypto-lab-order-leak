import './styles.css'
import { escapeHtml } from './escape'
import { cumulativeRecover } from './attack/cumulative'
import { frequencyRecover } from './attack/frequency'
import { compareOreObservations, recoverOreTree } from './attack/msdb'
import { sortingRecover } from './attack/sorting'
import { equalityClasses } from './attack/equality-classes'
import { encryptedEquality, encryptedRange, encryptedSort, type QueryableScheme } from './db/query'
import { departmentDomain, encodeColumnValue, makeTable, sealTableWithKey, type DataColumn, type Person } from './db/table'
import { publicAgeValues, publicDepartmentDistribution, publicSalaryValues, type AuxiliaryPopulation, isAuxiliaryPopulation } from './data/public'
import { dteEncrypt, dteTagVerifies, toHex } from './ppe/dte'
import { randomizedEncrypt } from './ppe/control'
import { opeEncrypt } from './ppe/ope-bclo'
import { oreEncrypt, oreSetup, serializeOre, type OreCiphertext } from './ppe/ore-clww'
import { compareRecovery } from './score/compare'

const app = document.querySelector<HTMLElement>('#app')!
const oreKey = oreSetup()
let rows = makeTable(240)
let table = await sealTableWithKey(rows, oreKey)
let sealed = table.rows
let revealed = false
let recovered = new Map<number, string | number | null>()
let column: DataColumn = 'department'
let selectedScheme: QueryableScheme | 'control' = 'dte'
let auxiliaryPopulation: AuxiliaryPopulation = 'matching'
let operationEpoch = 0
let sealing = false
let pendingRowCount: number | null = null

/**
 * The run status is a verdict, so its sentence and its machine-readable state
 * are chosen in ONE place and cannot disagree. Template §4.1c, brief Fix 1: a
 * mutation that rewrites the words without moving `result` leaves the page
 * contradicting itself, and `expectVerdict` asserts both in a single call.
 */
type RunResult = 'idle' | 'retired' | 'sealing' | 'seal-failed' | 'queried' | 'recovered' | 'rejected' | 'control-held' | 'control-broken'
type RunStatus = { text: string; result: RunResult }
let status: RunStatus = {
  text: 'Choose a column and scheme, then make the database answer a query without decrypting.',
  result: 'idle',
}
const retired = (): RunStatus => ({ text: `Selected ${columnName()} under ${schemeName()}. Previous recovery retired.`, result: 'retired' })

const selected = () => rows.slice(0, 18)
const actual = (row: Person) => row[column]
const columnName = () => ({ department: 'Department', age: 'Age', salary: 'Salary' }[column])
const schemeName = () => ({ dte: 'Deterministic AES-GCM-SIV', ope: 'BCLO toy OPE', ore: 'Binary CLWW ORE', control: 'AES-GCM randomized control' }[selectedScheme])
const queryBounds = () => column === 'department' ? [1, 2] : column === 'age' ? [30, 40] : [73, 149]
const equalityTarget = () => column === 'department' ? 'Finance' : column === 'age' ? 40 : 101
const lesson = () => ({
  dte: {
    feature: 'Find rows equal to a search value',
    leak: 'Equal values always produce equal ciphertexts',
    attack: 'Count repeated ciphertexts and match those counts to public statistics',
  },
  ope: {
    feature: 'Run ranges and sort encrypted rows',
    leak: 'Ciphertexts appear in the same order as plaintexts',
    attack: column === 'salary'
      ? 'Ranks leak, but sparse gaps stay unknown; the sorting attack is incomplete'
      : 'Match ciphertext ranks to a dense public list and recover each value',
  },
  ore: {
    feature: 'Compare and sort encrypted rows',
    leak: 'Comparisons reveal order and the first differing bit',
    attack: 'Rebuild an order tree, then align its boundaries to public statistics',
  },
  control: {
    feature: 'No equality, range, or sort query',
    leak: 'Repeated values have unrelated ciphertexts',
    attack: 'No stable pattern remains for a count or a rank to match',
  },
}[selectedScheme])

function publicValues(): (string | number)[] {
  if (column === 'department') {
    return Object.entries(publicDepartmentDistribution(rows.length, auxiliaryPopulation))
      .flatMap(([value, count]) => Array.from({ length: count }, () => value))
  }
  if (column === 'age') {
    return publicAgeValues(rows.length, auxiliaryPopulation)
  }
  return publicSalaryValues(rows.length, auxiliaryPopulation)
}

function encodedPublicValues(): number[] {
  return publicValues().map((value) => encodeColumnValue(column, value)).sort((left, right) => left - right)
}

function decodeGuess(value: number | null): string | number | null {
  return column === 'department' && value !== null ? departmentDomain[value] : value
}

async function query() {
  if (sealing) return
  const epoch = operationEpoch
  if (selectedScheme === 'control') {
    // Do not claim the query fails -- run it and report what it returned. The
    // token is a fresh encryption of the same value the DTE branch searches for.
    const activeColumn = column
    const activeSealed = sealed
    const activeControlKey = table.controlKey
    const target = equalityTarget()
    const token = await randomizedEncrypt(`${activeColumn}:${target}`, activeControlKey)
    // A column, scheme, population, or row-count change retires an in-flight
    // query. Without this check its delayed result can overwrite the status of
    // the newer experiment after the UI has already moved on.
    if (epoch !== operationEpoch) return
    const matched = encryptedEquality(activeSealed, activeColumn, 'control', token).length
    const classes = equalityClasses(activeSealed.map((row) => ({ id: row.id, ciphertext: row[activeColumn].control })))
    status = matched === 0
      ? {
        text: `Equality query for ${target} matched ${matched} of ${activeSealed.length} sealed rows. Re-encrypting the same value produced a ciphertext no stored row equals, and ${classes.distinct} of ${activeSealed.length} stored ciphertexts are distinct, so there is no equality or order relation to index on.`,
        result: 'control-held',
      }
      : {
        text: `Equality query for ${target} matched ${matched} of ${activeSealed.length} sealed rows, and only ${classes.distinct} of ${activeSealed.length} stored ciphertexts are distinct. This column is NOT behaving as a randomized control: equal values are producing equal ciphertexts.`,
        result: 'control-broken',
      }
  } else if (selectedScheme === 'dte') {
    const target = equalityTarget()
    const token = toHex(dteEncrypt(`${column}:${target}`))
    status = { text: `Equality query for ${target} matched ${encryptedEquality(sealed, column, 'dte', token).length} sealed rows; the server compared a client-generated token.`, result: 'queried' }
  } else {
    const [minimum, maximum] = queryBounds()
    const encrypt = selectedScheme === 'ope' ? opeEncrypt : (value: number) => oreEncrypt(oreKey, value)
    const matched = encryptedRange(sealed, column, selectedScheme, encrypt(minimum), encrypt(maximum)).length
    status = { text: `Range query ${minimum}-${maximum} matched ${matched} sealed rows; ORDER BY returned ${encryptedSort(sealed, column, selectedScheme).length} rows without decryption.`, result: 'queried' }
  }
  render('#query')
}

function recover() {
  if (sealing) return
  recovered = new Map()
  try {
    if (selectedScheme === 'dte') {
      const auxiliary = publicValues().reduce<Record<string, number>>((counts, value) => {
        counts[value] = (counts[value] ?? 0) + 1
        return counts
      }, {})
      const guesses = frequencyRecover(sealed.map((row) => ({ id: row.id, ciphertext: row[column].dte })), auxiliary)
      recovered = new Map([...guesses].map(([id, guess]) => [id, column === 'department' || guess === null ? guess : Number(guess)]))
      status = { text: 'Frequency matching aligned deterministic ciphertext buckets to public counts. No key was imported.', result: 'recovered' }
    } else if (selectedScheme === 'ope') {
      const guesses = sortingRecover(sealed.map((row) => ({ id: row.id, ciphertext: row[column].ope })), encodedPublicValues())
      recovered = new Map([...guesses].map(([id, guess]) => [id, decodeGuess(guess)]))
      status = { text: `Sorting attack aligned the ${column === 'age' ? 'dense' : 'ordered'} ciphertext column to public ranks. No key was imported.`, result: 'recovered' }
    } else if (selectedScheme === 'ore') {
      const observations = sealed.map((row) => ({ id: row.id, ciphertext: row[column].ore }))
      const tree = recoverOreTree(observations)
      const bucketCount = tree.ordered.reduce((count, row, index, ordered) => (
        count + (index === 0 || compareOreObservations(ordered[index - 1].ciphertext, row.ciphertext) !== 0 ? 1 : 0)
      ), 0)
      const guesses = cumulativeRecover(observations, encodedPublicValues(), compareOreObservations)
      recovered = new Map([...guesses].map(([id, guess]) => [id, decodeGuess(guess)]))
      status = { text: `A simplified NKW-inspired CDF-boundary heuristic aligned ${bucketCount.toLocaleString()} ordered ciphertext buckets. Separately, the MSDB tree visualization computed ${tree.pairs.length.toLocaleString()} pairwise CLWW comparisons; the recovered radix tree begins at MSDB depth ${tree.tree?.kind === 'branch' ? tree.tree.depth : 'none'}. No key was imported.`, result: 'recovered' }
    } else {
      // The control is attacked with the same frequency machinery as DTE. It is
      // only a control if it survives the attack when the attack actually runs.
      const observations = sealed.map((row) => ({ id: row.id, ciphertext: row[column].control }))
      const classes = equalityClasses(observations)
      if (classes.reusable === 0) {
        recovered = new Map(observations.map(({ id }) => [id, null]))
        status = { text: `Frequency matching grouped ${observations.length} rows into ${classes.distinct} ciphertext buckets, largest ${classes.largest}. No bucket holds more than one row, so no count can be aligned to a public count.`, result: 'control-held' }
      } else {
        const auxiliary = publicValues().reduce<Record<string, number>>((counts, value) => {
          counts[value] = (counts[value] ?? 0) + 1
          return counts
        }, {})
        const guesses = frequencyRecover(observations, auxiliary)
        recovered = new Map([...guesses].map(([id, guess]) => [id, column === 'department' || guess === null ? guess : Number(guess)]))
        status = { text: `Frequency matching grouped ${observations.length} rows into only ${classes.distinct} ciphertext buckets, largest ${classes.largest}. The randomized column leaked equality and the deterministic attack applied to it.`, result: 'control-broken' }
      }
    }
  } catch (error) {
    status = { text: `RECOVERY REJECTED: ${error instanceof Error ? error.message : 'Auxiliary support mismatch.'}`, result: 'rejected' }
    revealed = false
    render('#recover')
    return
  }
  revealed = false
  render('#recover')
}

function score() {
  return compareRecovery(rows.map(actual), recovered)
}

function ciphertextFor(rowId: number): string | number {
  const ciphertext = sealed[rowId - 1][column][selectedScheme]
  if (selectedScheme === 'ore') return serializeOre(ciphertext as OreCiphertext)
  const value = String(ciphertext)
  return value.length > 15 ? `${value.slice(0, 15)}...` : value
}

function retirePendingOperations(): void {
  operationEpoch++
  sealing = false
  pendingRowCount = null
}

async function resealRows(nextSize: number): Promise<void> {
  const epoch = ++operationEpoch
  const nextRows = makeTable(nextSize)
  pendingRowCount = nextSize
  sealing = true
  recovered = new Map()
  revealed = false
  status = { text: `Sealing a new ${nextSize}-row dataset. Query and recovery controls are paused.`, result: 'sealing' }
  render()

  try {
    const nextTable = await sealTableWithKey(nextRows, oreKey)
    if (epoch !== operationEpoch) return
    rows = nextRows
    table = nextTable
    sealed = nextTable.rows
    pendingRowCount = null
    sealing = false
    status = { text: `Synthetic dataset resized and resealed to ${rows.length} rows. Previous recovery retired.`, result: 'retired' }
  } catch {
    if (epoch !== operationEpoch) return
    pendingRowCount = null
    sealing = false
    status = { text: 'Dataset resize failed. The previous sealed dataset remains active.', result: 'seal-failed' }
  }
  render('#row-count')
}

function render(focusSelector?: string) {
  const rowSelection = pendingRowCount ?? rows.length
  const distribution = publicValues().reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1
    return counts
  }, {})
  const publicBars = Object.entries(distribution).slice(0, 12).map(([name, count]) => `<div class="bar-row"><span data-claim="public-value" data-value="${name}">${name}</span><i style="width:${(count / rows.length) * 100}%"></i><b data-claim="public-count" data-value="${count}">${count}</b></div>`).join('')
  const scorecard = score()
  // Every rendered verdict picks its words, its `data-result` and its paint in
  // one expression, so no mutation can move one without the others (Fix 1).
  const scoreVerdict = scorecard.matched === 0 && scorecard.mismatched === 0
    ? { text: `NOTHING RECOVERED · ${scorecard.unresolved} of ${rows.length} AMBIGUOUS`, result: 'none', className: 'control-ok' }
    : scorecard.matched === 0
      ? { text: `${scorecard.matched} MATCHED · ${scorecard.mismatched} MISMATCHED · ${scorecard.unresolved} AMBIGUOUS`, result: 'mismatched', className: 'control-ok' }
      : { text: `${scorecard.matched} MATCHED · ${scorecard.mismatched} MISMATCHED · ${scorecard.unresolved} AMBIGUOUS`, result: 'recovered', className: 'alarm-text' }
  const rowOutcome = (row: Person) => {
    const guess = recovered.get(row.id)
    if (!revealed) {
      if (guess === undefined) return { text: 'WAITING', result: 'waiting', className: '' }
      return guess === null
        ? { text: '? AMBIGUOUS', result: 'ambiguous', className: 'amber-text' }
        : { text: 'UNVERIFIED GUESS', result: 'guess', className: 'amber-text' }
    }
    if (guess === actual(row)) return { text: '! RECOVERED', result: 'recovered', className: 'alarm-text' }
    return guess == null
      ? { text: '? AMBIGUOUS', result: 'ambiguous', className: 'amber-text' }
      : { text: '! MISMATCH', result: 'mismatch', className: '' }
  }
  const tagsVerify = sealed.every((row) => dteTagVerifies(Uint8Array.from(row.department.dte.match(/.{1,2}/g)!.map((part) => parseInt(part, 16)))))
  const tagVerdict = tagsVerify ? { text: 'TAGS VERIFIED', result: 'pass' } : { text: 'TAG FAILURE', result: 'fail' }
  const isControl = selectedScheme === 'control'
  const currentLesson = lesson()
  const attackDescription = selectedScheme === 'dte'
    ? 'Frequency matching aligns deterministic buckets to public counts.'
    : selectedScheme === 'ope'
      ? column === 'salary' ? 'The sorting attack is incomplete on this sparse column: order does not reveal the gaps between salary bands.' : 'Sorting aligns the ordered column to dense public values.'
      : selectedScheme === 'ore'
        ? 'Pairwise MSDB leakage reconstructs a radix tree; cumulative matching aligns its boundaries to public statistics.'
        : 'Randomized AES-GCM provides no stable equality or order signal.'

  app.innerHTML = `
    <header class="cl-hero">
      <div class="cl-hero-main"><h1 class="cl-hero-title">Order Leak</h1><p class="cl-hero-sub">Property-preserving encryption · OPE · ORE</p><p class="cl-hero-desc">Sort an encrypted column, run WHERE on it, then hand the same ciphertexts to an attacker with a census table and watch the column return without the key.</p></div>
      <aside class="cl-hero-why" aria-label="Why it matters"><span class="cl-hero-why-label">WHY IT MATTERS</span><p class="cl-hero-why-text">Encryption at rest is not the end of the conversation. Schemes that preserve equality or order for a database also publish the shape an inference attack needs.</p></aside>
    </header>
    <aside class="challenge-callout" aria-label="Student challenge"><a href="#challenge">🎯 Challenge — write your own attack in Python and measure it →</a></aside>
    <nav class="exhibit-strip" aria-label="Exhibits">
      <ol role="list">
        <li><a class="exhibit-strip-item" href="#exhibit-1"><span class="exhibit-strip-num" aria-hidden="true">01</span> DBA view</a></li>
        <li><a class="exhibit-strip-item" href="#exhibit-2"><span class="exhibit-strip-num" aria-hidden="true">02</span> Attacker view</a></li>
        <li><a class="exhibit-strip-item" href="#exhibit-3"><span class="exhibit-strip-num" aria-hidden="true">03</span> Reveal</a></li>
        <li><a class="exhibit-strip-item" href="#exhibit-4"><span class="exhibit-strip-num" aria-hidden="true">04</span> Queried without decryption</a></li>
        <li><a class="exhibit-strip-item" href="#exhibit-5"><span class="exhibit-strip-num" aria-hidden="true">05</span> Public population</a></li>
        <li><a class="exhibit-strip-item" href="#challenge"><span class="exhibit-strip-num" aria-hidden="true">06</span> Challenge</a></li>
      </ol>
    </nav>
    <section class="intro"><p><strong>The lesson:</strong> queryable encryption leaves a pattern visible on purpose. The database uses that pattern to answer a query; an attacker can use the same pattern, plus public statistics, to infer the hidden values without the key.</p><p><strong>Try the contrast:</strong> DTE leaks equality, OPE leaks order, ORE leaks order plus bit structure, and randomized AES-GCM leaks neither stable relation.</p></section>
    <section class="steps" aria-label="Lab steps"><span>1. Pick a column</span><span>2. Pick a scheme</span><span>3. Query</span><span>4. Recover and reveal</span></section>
    <section class="controls" aria-label="Experiment controls"><div class="matrix-controls"><div><span class="control-label">1 · DATA TO PROTECT</span><div class="segmented" role="group" aria-label="Database column">
      ${(['department', 'age', 'salary'] as const).map((choice) => `<button class="${column === choice ? 'active' : ''}" data-column="${choice}" aria-pressed="${column === choice}" ${sealing ? 'disabled' : ''}>${choice === 'department' ? 'Department' : choice === 'age' ? 'Age' : 'Salary'}</button>`).join('')}
    </div></div><div><span class="control-label">2 · ENCRYPTION CHOICE</span><div class="segmented" role="group" aria-label="Encryption scheme">
      ${(['dte', 'ope', 'ore', 'control'] as const).map((choice) => `<button class="${selectedScheme === choice ? 'active' : ''}" data-scheme="${choice}" aria-pressed="${selectedScheme === choice}" ${sealing ? 'disabled' : ''}>${choice === 'dte' ? 'Deterministic (DTE)' : choice === 'ope' ? 'Order-preserving (OPE)' : choice === 'ore' ? 'Order-revealing (ORE)' : 'Randomized control'}</button>`).join('')}
    </div></div></div><div class="control-pair" id="exhibit-5"><label>Rows <select id="row-count" ${sealing ? 'disabled' : ''}><option value="24" ${rowSelection === 24 ? 'selected' : ''}>24 (tiny)</option><option value="240" ${rowSelection === 240 ? 'selected' : ''}>240</option><option value="500" ${rowSelection === 500 ? 'selected' : ''}>500</option><option value="1000" ${rowSelection === 1000 ? 'selected' : ''}>1,000</option></select></label><label>Public population <select id="population" ${sealing ? 'disabled' : ''}><option value="matching" ${auxiliaryPopulation === 'matching' ? 'selected' : ''}>Matching synthetic</option><option value="shifted" ${auxiliaryPopulation === 'shifted' ? 'selected' : ''}>Shifted population</option><option value="mismatch" ${auxiliaryPopulation === 'mismatch' ? 'selected' : ''}>Mismatched support</option></select></label></div></section>
    <section class="leakage-ledger" aria-labelledby="tradeoff-title"><div class="ledger-heading"><span>SELECTED EXPERIMENT</span><h2 id="tradeoff-title">${columnName()} under ${schemeName()}</h2></div><div class="ledger-facts"><div><b>DATABASE GAINS</b><p>${currentLesson.feature}</p></div><div><b>PATTERN LEFT VISIBLE</b><p>${currentLesson.leak}</p></div><div class="${isControl ? 'safe-fact' : 'danger-fact'}"><b>ATTACKER CAN</b><p>${currentLesson.attack}</p></div></div></section>
    ${rows.length < 30 ? `<p class="warning" role="status" data-verdict="sample-warning" data-result="unstable">SAMPLE WARNING: ${rows.length} rows is below this demo's 30-row warning threshold. Frequency stability depends on the value distribution and how well the auxiliary population represents it. Treat this result as an illustration, not evidence.</p>` : ''}
    <section class="lab-grid">
      <article class="panel dba" id="exhibit-1"><div class="panel-title"><span>DBA VIEW</span><small>${columnName()} · ${schemeName()} · ${isControl ? 'control' : 'leaky by design'}</small></div><p>The database sees sealed values and evaluates only the selected ciphertext relation.</p><button class="command" id="query" ${sealing ? 'disabled' : ''}>${isControl ? 'Try a query' : 'Run query on ciphertexts'}</button><output class="status neutral" role="status" aria-live="polite" data-verdict="run-status" data-result="${escapeHtml(status.result)}">${escapeHtml(status.text)}</output>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Sealed database rows"><table><thead><tr><th>ROW</th><th>SEALED VALUE</th><th>PROPERTY</th></tr></thead><tbody>${selected().map((row) => { const cipher = ciphertextFor(row.id); return `<tr><td data-claim="row-id" data-value="${row.id}">${row.id}</td><td class="cipher" data-claim="sealed-cipher" data-value="${cipher}">${cipher}</td><td>${isControl ? 'none' : selectedScheme === 'dte' ? '=' : selectedScheme === 'ore' ? 'order + MSDB' : 'order'}</td></tr>` }).join('')}</tbody></table></div></article>
      <article class="panel attacker" id="exhibit-2"><div class="panel-title"><span>ATTACKER VIEW</span><small>ciphertexts + public statistics</small></div><p>There is no key here. ${attackDescription}</p>
      <div class="histogram" role="group" aria-label="Public distribution">${publicBars}</div><button class="command alarm" id="recover" ${sealing ? 'disabled' : ''}>Run recovery</button>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Recovered attacker rows"><table><thead><tr><th>ROW</th><th>RECOVERED</th><th>VERDICT</th></tr></thead><tbody>${selected().map((row) => { const guess = recovered.get(row.id); const verdict = rowOutcome(row); const shown = guess === undefined ? '—' : guess === null ? 'ambiguous' : String(guess); return `<tr><td data-claim="row-id" data-value="${row.id}">${row.id}</td><td data-claim="attack-guess" data-value="${guess === undefined ? 'pending' : guess === null ? 'ambiguous' : guess}">${shown}</td><td data-verdict="row-outcome" data-result="${verdict.result}" class="${verdict.className}">${verdict.text}</td></tr>` }).join('')}</tbody></table></div>
      <div class="reveal" id="exhibit-3"><button class="command secondary" id="reveal" ${!sealing && recovered.size ? '' : 'disabled'}>Reveal sealed truth</button>${revealed ? `<strong class="${scoreVerdict.className}" data-verdict="recovery-score" data-result="${scoreVerdict.result}" data-score="${scorecard.matched}/${rows.length}">${scoreVerdict.text}</strong>` : ''}</div></article>
    </section>
    <section class="evidence" id="exhibit-4"><h2>Queried without decryption; authenticated in a separate local fixture</h2><p>The database query module holds no key and evaluates only the ciphertext relation. Separately, this page's local validation fixture supplies the DTE key, decrypts each AES-GCM-SIV ciphertext to authenticate its tag, then discards the plaintext: <strong data-verdict="dte-tags" data-result="${tagVerdict.result}">${tagVerdict.text}</strong>. Frequency analysis still recovers cells from public counts.</p></section>
    <details><summary>Method notes and limits</summary><p>BCLO uses exact hypergeometric splitting over an 8-bit plaintext to 16-bit ciphertext domain. Binary CLWW emits eight HMAC-derived trits; a separate all-pairs computation reconstructs an MSDB radix tree. This demo does not reproduce NKW's LSAP optimizer: its simplified, NKW-inspired heuristic independently aligns observed CDF boundaries to auxiliary boundaries. The OPE sorting attack is complete for dense ages but incomplete for sparse salaries because order omits the gaps.</p></details>`

  app.querySelectorAll<HTMLButtonElement>('[data-column]').forEach((button) => button.addEventListener('click', () => {
    const next = button.dataset.column as DataColumn
    if (next === column) return
    retirePendingOperations()
    column = next
    recovered = new Map()
    revealed = false
    status = retired()
    render(`[data-column="${next}"]`)
  }))
  app.querySelectorAll<HTMLButtonElement>('[data-scheme]').forEach((button) => button.addEventListener('click', () => {
    const next = button.dataset.scheme as typeof selectedScheme
    if (next === selectedScheme) return
    retirePendingOperations()
    selectedScheme = next
    recovered = new Map()
    revealed = false
    status = retired()
    render(`[data-scheme="${next}"]`)
  }))
  app.querySelector<HTMLButtonElement>('#query')!.addEventListener('click', () => { void query() })
  app.querySelector<HTMLButtonElement>('#recover')!.addEventListener('click', recover)
  app.querySelector<HTMLButtonElement>('#reveal')!.addEventListener('click', () => { revealed = true; render('#reveal') })
  app.querySelector<HTMLSelectElement>('#row-count')!.addEventListener('change', (event) => { void resealRows(Number((event.target as HTMLSelectElement).value)) })
  app.querySelector<HTMLSelectElement>('#population')!.addEventListener('change', (event) => { retirePendingOperations(); const chosen = (event.target as HTMLSelectElement).value; if (!isAuxiliaryPopulation(chosen)) return; auxiliaryPopulation = chosen; recovered = new Map(); revealed = false; status = { text: `Auxiliary population changed to ${auxiliaryPopulation}. Previous recovery retired.`, result: 'retired' }; render('#population') })
  if (focusSelector) app.querySelector<HTMLElement>(focusSelector)?.focus()
}

render()
