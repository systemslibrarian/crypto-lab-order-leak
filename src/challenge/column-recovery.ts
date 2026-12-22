/**
 * Challenge game: recover a sealed column of the lab's synthetic table without its key.
 *
 * Every game makes 500 new synthetic rows and new keys, and seals one column with the lab's
 * own code. The student's program receives the sealed values and the public statistics, and
 * returns one plaintext for each row. The lab's own score function counts the right rows.
 *
 *   departments  deterministic AES-GCM-SIV  equal values look equal, so counting works
 *   salaries     order-revealing CLWW       the order is visible, so sorting works
 *
 * The same rows are also available under the lab's randomized AES-GCM, the fixed version.
 */

import { hexToBytes } from '@noble/ciphers/utils.js'
import { createBudgetedGame, type KitJudgement, type StudentGame, type WireValue } from 'crypto-lab-hidden-bit/experiments'

import { publicSalaryValues } from '../data/public'
import { departmentDomain } from '../db/table'
import { createControlKey, randomizedEncrypt } from '../ppe/control'
import { aesGcmSivEncrypt } from '../ppe/dte'
import { oreEncrypt, oreSetup } from '../ppe/ore-clww'
import { compareRecovery, type Score } from '../score/compare'

export type ColumnExercise = 'departments' | 'salaries'
export type CellValue = string | number

/** Rows in the column of one game. */
export const ROWS = 500
/** A win needs this many right rows: 90%. */
export const NEEDED = 450
/** Free calls to the two oracle methods together, in one game. */
export const CALL_LIMIT = 8
/** The public shares, in percent. Every game gives them to the four departments in a new order. */
export const SHARES: readonly number[] = [52, 30, 14, 4]
/** The lab's eight salary bands, from low to high. All are equally common. */
export const SALARIES: readonly number[] = publicSalaryValues(8)
/**
 * Every value is filled up with spaces to this length before AES seals it. AES-GCM and
 * AES-GCM-SIV do not hide the length of a value, and "Sales" is shorter than "Research".
 */
export const VALUE_WIDTH = 8

/** The scheme that leaks in each exercise. The other one is always "randomized". */
export const LEAKY_SCHEME: Readonly<Record<ColumnExercise, string>> = {
  departments: 'deterministic',
  salaries: 'order-revealing',
}
const FIELD: Readonly<Record<ColumnExercise, string>> = { departments: 'department', salaries: 'salary' }

/** One game's secret rows and the keys of its leaky scheme. */
export interface SecretColumn {
  readonly exercise: ColumnExercise
  /** Public. The share of each department in percent, or null for salaries. */
  readonly shares: Readonly<Record<string, number>> | null
  readonly truth: readonly CellValue[]
  readonly key: Uint8Array
  /** One nonce for the whole column. This is what makes the encryption deterministic. */
  readonly nonce: Uint8Array
}

/** A fair whole number from 0 to limit - 1. */
function randomBelow(limit: number): number {
  const range = 2 ** 32 - (2 ** 32 % limit)
  for (;;) {
    const [value] = crypto.getRandomValues(new Uint32Array(1))
    if (value! < range) return value! % limit
  }
}

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items]
  for (let last = out.length - 1; last > 0; last--) {
    const other = randomBelow(last + 1)
    ;[out[last], out[other]] = [out[other]!, out[last]!]
  }
  return out
}

/** New rows and new keys. Every row is drawn on its own from the public distribution. */
export function dealColumn(exercise: ColumnExercise): SecretColumn {
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  if (exercise === 'salaries') {
    const truth = Array.from({ length: ROWS }, () => SALARIES[randomBelow(SALARIES.length)]!)
    return { exercise, shares: null, truth, key: oreSetup(), nonce }
  }
  const percents = shuffled(SHARES)
  const shares = Object.fromEntries(departmentDomain.map((name, index) => [name, percents[index]!]))
  // One ticket for each percent, so a department with 14% holds 14 of the 100 tickets.
  const tickets = departmentDomain.flatMap((name) => Array.from({ length: shares[name]! }, () => name))
  const truth = Array.from({ length: ROWS }, () => tickets[randomBelow(tickets.length)]!)
  return { exercise, shares, truth, key: crypto.getRandomValues(new Uint8Array(32)), nonce }
}

const cellText = (exercise: ColumnExercise, value: CellValue): string =>
  `${FIELD[exercise]}:${String(value).padEnd(VALUE_WIDTH)}`

/** The column under the scheme that leaks, sealed by the lab's own code. */
export function sealLeaky({ exercise, truth, key, nonce }: SecretColumn): Uint8Array[] {
  if (exercise === 'salaries') return truth.map((value) => Uint8Array.from(oreEncrypt(key, Number(value)).components))
  const encoder = new TextEncoder()
  return truth.map((value) => aesGcmSivEncrypt(key, nonce, encoder.encode(cellText(exercise, value))))
}

/** The same rows under the lab's randomized control: AES-GCM with a new nonce for every row. */
export async function sealRandomized({ exercise, truth }: SecretColumn): Promise<Uint8Array[]> {
  const key = await createControlKey()
  return Promise.all(truth.map(async (value) => hexToBytes(await randomizedEncrypt(cellText(exercise, value), key))))
}

export interface ColumnScore extends Score {
  readonly won: boolean
}

/** Count the right rows with the lab's own score function. A row with null is not right. */
export function scoreAnswer(truth: readonly CellValue[], answer: readonly (CellValue | null)[]): ColumnScore {
  const score = compareRecovery([...truth], new Map(answer.map((guess, index) => [index + 1, guess])))
  return { ...score, won: score.matched >= NEEDED }
}

/** Every value that an answer may contain, in the order of the public table. */
export const publicValues = (exercise: ColumnExercise): readonly CellValue[] =>
  exercise === 'departments' ? departmentDomain : SALARIES

/** For each public value: how many rows really hold it, and how many of these rows are right. */
export function countByValue(
  { exercise, truth }: SecretColumn,
  answer: readonly (CellValue | null)[],
): { value: CellValue; rows: number; right: number }[] {
  return publicValues(exercise).map((value) => ({
    value,
    rows: truth.filter((real) => real === value).length,
    right: truth.filter((real, index) => real === value && answer[index] === value).length,
  }))
}

export function explainScore(
  score: ColumnScore,
  groups: readonly { value: CellValue; rows: number; right: number }[],
): { readonly title: string; readonly detail: string } {
  const empty = score.unresolved === 0 ? '' : ` You left ${score.unresolved} ${score.unresolved === 1 ? 'row' : 'rows'} empty (None).`
  return {
    title: score.won ? 'Column recovered' : 'Too few rows are right',
    detail: `${score.matched} of ${score.rows} rows are right. A win needs at least ${NEEDED}.${empty} Right rows for each value: ${groups.map(({ value, rows, right }) => `${value} (${right} of ${rows})`).join(', ')}.`,
  }
}

/** Read the returned list. Anything that is not one public value or None for each row is an error. */
export function readAnswer(exercise: ColumnExercise, raw: unknown): (CellValue | null)[] {
  if (!Array.isArray(raw)) {
    throw new Error(`recover(oracle) must return a list with ${ROWS} items, one for each row.`)
  }
  if (raw.length !== ROWS) {
    throw new Error(`Your list has ${raw.length} items. Return exactly ${ROWS} items, one for each row.`)
  }
  const allowed = publicValues(exercise)
  const wrong = raw.findIndex((item) => item !== null && !allowed.includes(item as CellValue))
  if (wrong !== -1) {
    throw new Error(`The item at index ${wrong} of your list is not in the public table. Each item must be ${exercise === 'departments' ? 'one of these texts' : 'one of these numbers'}: ${allowed.join(', ')}. Use None for a row that you cannot name.`)
  }
  return raw as (CellValue | null)[]
}

export interface ColumnRecoveryOptions {
  /** Fixed rows and keys for tests. Real games always make new ones. */
  readonly secret?: SecretColumn
}

/** One fresh game for the browser Challenge. */
export function createColumnRecoveryChallenge(
  exercise: ColumnExercise,
  options: ColumnRecoveryOptions = {},
): StudentGame<(CellValue | null)[]> {
  const secret = options.secret ?? dealColumn(exercise)
  const leaky = LEAKY_SCHEME[exercise]
  // Each column is sealed once, when the program first asks for it.
  const sealed = new Map<string, Promise<Uint8Array[]>>()

  return createBudgetedGame<(CellValue | null)[]>({
    budget: 0,
    publicLimit: CALL_LIMIT,
    methods: {
      info: {
        counted: false,
        run(argument: unknown): WireValue {
          const empty = argument === null || argument === undefined || (Array.isArray(argument) && argument.length === 0)
          if (!empty) throw new Error('Call oracle.info() with nothing between the parentheses.')
          return secret.shares ? { public_shares: secret.shares } : { public_salaries: SALARIES }
        },
      },
      column: {
        counted: false,
        run(argument: unknown): Promise<WireValue> {
          if (argument !== leaky && argument !== 'randomized') {
            throw new Error(`Call oracle.column("${leaky}") or oracle.column("randomized").`)
          }
          let column = sealed.get(argument)
          if (!column) {
            column = argument === leaky ? Promise.resolve(sealLeaky(secret)) : sealRandomized(secret)
            sealed.set(argument, column)
          }
          return column
        },
      },
    },
    parseResult: (raw) => readAnswer(exercise, raw),
    judge(answer, log): KitJudgement {
      const score = scoreAnswer(secret.truth, answer)
      const groups = countByValue(secret, answer)
      return {
        won: score.won,
        ...explainScore(score, groups),
        record: {
          exercise,
          columns_read: log.filter((entry) => entry.method === 'column').map((entry) => String(entry.input)),
          rows: score.rows,
          rows_needed: NEEDED,
          rows_right: score.matched,
          rows_wrong: score.mismatched,
          rows_empty: score.unresolved,
          public_shares: secret.shares,
          right_rows_by_value: groups,
        },
      }
    },
  })
}
