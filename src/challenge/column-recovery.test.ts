import { gcmsiv } from '@noble/ciphers/aes.js'
import { hexToBytes } from '@noble/ciphers/utils.js'
import type { StudentGame } from 'crypto-lab-hidden-bit/experiments'
import { afterEach, describe, expect, it, vi } from 'vitest'

import separatelyComputed from '../../python/fixtures/column-recovery.json'
import { departmentDomain, makeTable } from '../db/table'
import { randomizedEncrypt } from '../ppe/control'
import { aesGcmSivEncrypt, toHex } from '../ppe/dte'
import {
  CALL_LIMIT,
  LEAKY_SCHEME,
  NEEDED,
  ROWS,
  SALARIES,
  SHARES,
  VALUE_WIDTH,
  countByValue,
  createColumnRecoveryChallenge,
  dealColumn,
  explainScore,
  readAnswer,
  scoreAnswer,
  sealLeaky,
  sealRandomized,
  type CellValue,
  type ColumnExercise,
  type SecretColumn,
} from './column-recovery'

type Vector = { key: string; nonce: string; plaintext: string; sealed: string }
type FixedGame = { key: string; nonce: string; row_counts: Record<string, number>; randomized_with_the_same_key_and_nonce: Record<string, string> }
/** Published vectors, and two fixed games made with a separate tool. See "computed_with" in the file. */
const fixture = separatelyComputed as {
  rfc8452_aes_256_gcm_siv: Vector[]
  nist_aes_256_gcm: Vector[]
  departments: FixedGame & { public_shares: Record<string, number>; deterministic: Record<string, string> }
  salaries: FixedGame & { order_revealing: Record<string, string> }
  right_rows: Record<'departments_most_common_name_everywhere' | 'departments_two_rarest_names_swapped' | 'salaries_lowest_band_everywhere', number>
}

const EXERCISES: readonly ColumnExercise[] = ['departments', 'salaries']
type Answer = (CellValue | null)[]
type Game = StudentGame<Answer>
type Info = { public_shares?: Record<string, number>; public_salaries?: number[] }

/** The fixed game of the fixture, with its rows in blocks of equal values. */
function fixed(exercise: ColumnExercise): SecretColumn {
  const { key, nonce, row_counts } = fixture[exercise]
  const values: readonly CellValue[] = exercise === 'departments' ? departmentDomain : SALARIES
  return {
    exercise,
    shares: exercise === 'departments' ? fixture.departments.public_shares : null,
    truth: values.flatMap((value) => Array.from({ length: row_counts[String(value)]! }, () => value)),
    key: hexToBytes(key),
    nonce: hexToBytes(nonce),
  }
}

const read = async (game: Game, scheme: string): Promise<{ info: Info; column: Uint8Array[] }> => ({
  info: await game.oracles.info!([]) as unknown as Info,
  column: await game.oracles.column!(scheme) as unknown as Uint8Array[],
})
/** The public comparison rule, written so that it also runs on the randomized column, where it means nothing. */
function compare(left: number[], right: number[]): number {
  const index = left.findIndex((digit, position) => digit !== right[position])
  return index === -1 ? 0 : right[index] === (left[index]! + 1) % 3 ? -1 : 1
}

/** Frequency matching: the most common sealed value gets the most common name, and so on. */
function frequencyAttack(column: Uint8Array[], shares: Record<string, number>): Answer {
  const counts = new Map<string, number>()
  for (const cell of column) counts.set(toHex(cell), (counts.get(toHex(cell)) ?? 0) + 1)
  const sealed = [...counts].sort((a, b) => b[1] - a[1]).map(([cell]) => cell)
  const names = Object.entries(shares).sort((a, b) => b[1] - a[1]).map(([name]) => name)
  return column.map((cell) => names[sealed.indexOf(toHex(cell))] ?? null)
}

/** Sorting: the smallest sealed value gets the lowest public salary, and so on. */
function sortingAttack(column: Uint8Array[], salaries: number[]): Answer {
  const different = [...new Map(column.map((cell) => [toHex(cell), [...cell]])).values()].sort(compare).map((cell) => toHex(Uint8Array.from(cell)))
  return column.map((cell) => salaries[different.indexOf(toHex(cell))] ?? null)
}

const attack = (exercise: ColumnExercise, { info, column }: { info: Info; column: Uint8Array[] }): Answer =>
  exercise === 'departments' ? frequencyAttack(column, info.public_shares!) : sortingAttack(column, info.public_salaries!)

const finish = (game: Game, answer: unknown) => game.finish(game.parseResult(answer))

afterEach(() => vi.restoreAllMocks())

describe('Column recovery Challenge', () => {
  it('pins the size, the win threshold, the call limit and the public tables', async () => {
    expect([ROWS, NEEDED, CALL_LIMIT, VALUE_WIDTH]).toEqual([500, 450, 8, 8])
    expect(SHARES).toEqual([52, 30, 14, 4])
    // The salary bands and the department names are those of the table on the page.
    const page = makeTable(8)
    expect(SALARIES).toEqual([...new Set(page.map((row) => row.salary))].sort((a, b) => a - b))
    expect(SALARIES).toEqual([31, 34, 42, 55, 73, 101, 149, 233])
    expect(new Set(page.map((row) => row.department))).toEqual(new Set(departmentDomain))
    expect(LEAKY_SCHEME).toEqual({ departments: 'deterministic', salaries: 'order-revealing' })
  })

  it('discloses the public table and the sealed column, and nothing else', async () => {
    for (const exercise of EXERCISES) {
      const game = createColumnRecoveryChallenge(exercise, { secret: fixed(exercise) })
      expect(Object.keys(game.oracles)).toEqual(['info', 'column'])
      const { info, column } = await read(game, LEAKY_SCHEME[exercise])
      expect(info).toEqual(exercise === 'departments'
        ? { public_shares: { Support: 14, Finance: 52, Research: 4, Sales: 30 } }
        : { public_salaries: [31, 34, 42, 55, 73, 101, 149, 233] })
      expect(column).toHaveLength(ROWS)
      expect(new Set(column.map((cell) => cell.length))).toEqual(new Set([exercise === 'departments' ? 35 : 8]))
    }
  })

  it('reproduces the published vectors and the separately computed columns', async () => {
    for (const { key, nonce, plaintext, sealed } of fixture.rfc8452_aes_256_gcm_siv) {
      expect(toHex(aesGcmSivEncrypt(hexToBytes(key), hexToBytes(nonce), hexToBytes(plaintext)))).toBe(sealed)
    }
    for (const exercise of EXERCISES) {
      const secret = fixed(exercise)
      const expected = exercise === 'departments' ? fixture.departments.deterministic : fixture.salaries.order_revealing
      expect(sealLeaky(secret).map(toHex)).toEqual(secret.truth.map((value) => expected[String(value)]))
    }
  })

  it('seals the randomized column of the same rows as the lab does, with a new nonce for every row', async () => {
    for (const exercise of EXERCISES) {
      const secret = fixed(exercise)
      const column = await sealRandomized(secret)
      expect(column).toHaveLength(ROWS)
      expect(new Set(column.map((cell) => toHex(cell.slice(0, 12)))).size).toBe(ROWS)
      expect(new Set(column.map((cell) => toHex(cell.slice(12)))).size).toBe(ROWS)
      // The length must not show the value: every sealed value is equally long.
      expect(new Set(column.map((cell) => cell.length)).size).toBe(1)

      // With the key and the nonce fixed for this test only, the bytes are those of the separate tool.
      const key = await crypto.subtle.importKey('raw', secret.key.slice(), 'AES-GCM', false, ['encrypt'])
      vi.spyOn(crypto.subtle, 'generateKey').mockResolvedValue(key as never)
      vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => { (array as unknown as Uint8Array).set(secret.nonce); return array })
      const expected = fixture[exercise].randomized_with_the_same_key_and_nonce
      expect((await sealRandomized(secret)).map(toHex)).toEqual(secret.truth.map((value) => expected[String(value)]))
      vi.restoreAllMocks()
    }
    for (const { key, nonce, plaintext, sealed } of fixture.nist_aes_256_gcm) {
      const imported = await crypto.subtle.importKey('raw', hexToBytes(key).slice(), 'AES-GCM', false, ['encrypt'])
      const actual = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: hexToBytes(nonce).slice() }, imported, hexToBytes(plaintext).slice())
      expect(toHex(new Uint8Array(actual))).toBe(sealed)
      expect(await randomizedEncrypt('x', imported)).toHaveLength(2 * (12 + 1 + 16))
    }
  })

  it('is won by the matching attack in fresh games and never on the randomized column', async () => {
    for (const exercise of EXERCISES) {
      for (let trial = 0; trial < 3; trial++) {
        const game = createColumnRecoveryChallenge(exercise)
        const outcome = await finish(game, attack(exercise, await read(game, LEAKY_SCHEME[exercise])))
        expect(outcome).toMatchObject({ won: true, title: 'Column recovered', record: { rows_right: ROWS } })

        const control = createColumnRecoveryChallenge(exercise)
        const lost = await finish(control, attack(exercise, await read(control, 'randomized')))
        expect(lost).toMatchObject({ won: false, title: 'Too few rows are right' })
        // 500 different sealed values: at most one row for each public value can get an answer.
        const { rows_right, rows_empty } = lost.record as { rows_right: number; rows_empty: number }
        expect(rows_empty).toBe(ROWS - (exercise === 'departments' ? 4 : 8))
        expect(rows_right).toBeLessThanOrEqual(8)
      }
    }
  })

  it('makes new rows, new keys and a new order of the shares for every game', () => {
    for (const exercise of EXERCISES) {
      const deals = Array.from({ length: 40 }, () => dealColumn(exercise))
      for (const part of ['key', 'nonce'] as const) {
        expect(new Set(deals.map((deal) => toHex(deal[part]))).size, part).toBe(deals.length)
      }
      expect(deals[0]!.key).toHaveLength(32)
      expect(deals[0]!.nonce).toHaveLength(12)
      expect(new Set(deals.map((deal) => deal.truth.join())).size).toBe(deals.length)
      for (const deal of deals) expect(deal.truth).toHaveLength(ROWS)
    }
    const departments = Array.from({ length: 200 }, () => dealColumn('departments'))
    for (const { shares } of departments) {
      expect(Object.keys(shares!)).toEqual([...departmentDomain])
      expect(Object.values(shares!).sort((a, b) => b - a)).toEqual(SHARES)
    }
    // All 24 orders are equally likely. The chance to miss one of them in 200 games is below 1 in 200.
    expect(new Set(departments.map(({ shares }) => Object.values(shares!).join())).size).toBeGreaterThanOrEqual(20)
  })

  it('draws every row on its own from the public distribution', () => {
    // 60 games are 30,000 rows. The limits below are more than 6 standard deviations wide.
    const rowsWith = new Map(SHARES.map((share) => [share, 0]))
    const bands = new Map(SALARIES.map((salary) => [salary, 0]))
    const sizes = new Set<number>()
    for (let trial = 0; trial < 60; trial++) {
      const { shares, truth } = dealColumn('departments')
      for (const name of truth) rowsWith.set(shares![name]!, rowsWith.get(shares![name]!)! + 1)
      sizes.add(truth.filter((name) => shares![name] === SHARES[0]).length)
      for (const salary of dealColumn('salaries').truth) bands.set(Number(salary), bands.get(Number(salary))! + 1)
    }
    for (const [share, count] of rowsWith) expect(Math.abs(count / 30_000 - share / 100), `${share}%`).toBeLessThan(0.018)
    for (const [salary, count] of bands) expect(Math.abs(count / 30_000 - 1 / 8), `salary ${salary}`).toBeLessThan(0.0115)
    // The counts themselves are random too, not 260 rows in every game.
    expect(sizes.size).toBeGreaterThan(5)
  })

  it('needs 450 right rows, and a row with None is not right', () => {
    for (const exercise of EXERCISES) {
      const { truth } = fixed(exercise)
      const wrongIn = (count: number, replacement: (value: CellValue) => CellValue | null): Answer =>
        truth.map((value, index) => (index < count ? replacement(value) : value))
      const other = (value: CellValue): CellValue => (exercise === 'departments' ? (value === 'Sales' ? 'Finance' : 'Sales') : (value === 31 ? 34 : 31))
      expect(scoreAnswer(truth, truth)).toEqual({ matched: 500, mismatched: 0, unresolved: 0, rows: 500, won: true })
      expect(scoreAnswer(truth, wrongIn(50, other))).toEqual({ matched: 450, mismatched: 50, unresolved: 0, rows: 500, won: true })
      expect(scoreAnswer(truth, wrongIn(51, other))).toEqual({ matched: 449, mismatched: 51, unresolved: 0, rows: 500, won: false })
      expect(scoreAnswer(truth, wrongIn(50, () => null))).toEqual({ matched: 450, mismatched: 0, unresolved: 50, rows: 500, won: true })
      expect(scoreAnswer(truth, wrongIn(51, () => null))).toEqual({ matched: 449, mismatched: 0, unresolved: 51, rows: 500, won: false })
      expect(scoreAnswer(truth, truth.map(() => null))).toMatchObject({ matched: 0, won: false })
    }
  })

  it('is not won by programs that do not use the sealed values, or that use only half of the idea', () => {
    const { truth } = fixed('departments')
    const constant = scoreAnswer(truth, truth.map(() => 'Finance'))
    expect(constant).toMatchObject({ matched: fixture.right_rows.departments_most_common_name_everywhere, won: false })
    const swap: Record<string, string> = { Support: 'Research', Research: 'Support' }
    const swapped = scoreAnswer(truth, truth.map((name) => swap[name] ?? name))
    expect(swapped).toMatchObject({ matched: fixture.right_rows.departments_two_rarest_names_swapped, won: false })
    const salaries = fixed('salaries').truth
    expect(scoreAnswer(salaries, salaries.map(() => 31))).toMatchObject({ matched: fixture.right_rows.salaries_lowest_band_everywhere, won: false })
  })

  it('is won in about 1 of 4 games by names in the order of first appearance, without counting', () => {
    // The first four different names come out in the order of their shares with chance
    // 0.52 * 0.30/0.48 * 0.14/0.18 = 0.253. Six standard deviations for 600 games are 0.107.
    const wins = Array.from({ length: 600 }, () => {
      const { shares, truth } = dealColumn('departments')
      const names = Object.keys(shares!).sort((a, b) => shares![b]! - shares![a]!)
      const seen = [...new Set(truth)]
      return scoreAnswer(truth, truth.map((name) => names[seen.indexOf(name)]!)).won
    }).filter(Boolean).length
    expect(Math.abs(wins / 600 - 0.253)).toBeLessThan(0.107)
  })

  it('is won in about half of the games by cutting the sorted column into eight equal parts', () => {
    // The real groups are not equally large. A separate simulation gave 447 right rows and 55% wins.
    const scores = Array.from({ length: 400 }, () => {
      const sorted = [...dealColumn('salaries').truth].sort((a, b) => Number(a) - Number(b))
      return scoreAnswer(sorted, sorted.map((_, row) => SALARIES[Math.floor((row * 8) / ROWS)]!))
    })
    const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
    expect(Math.abs(mean(scores.map(({ matched }) => matched)) - 447)).toBeLessThan(8)
    // Six standard deviations are 0.15.
    expect(Math.abs(mean(scores.map(({ won }) => Number(won))) - 0.55)).toBeLessThan(0.15)
  })

  it('explains the score in plain words, with the right rows for each value', () => {
    const secret = fixed('departments')
    const explain = (answer: Answer) => {
      const { title, detail } = explainScore(scoreAnswer(secret.truth, answer), countByValue(secret, answer))
      return `${title}. ${detail}`
    }
    expect(explain([...secret.truth])).toBe('Column recovered. 500 of 500 rows are right. A win needs at least 450. Right rows for each value: Support (70 of 70), Finance (260 of 260), Research (20 of 20), Sales (150 of 150).')
    expect(explain(secret.truth.map(() => 'Finance'))).toBe('Too few rows are right. 260 of 500 rows are right. A win needs at least 450. Right rows for each value: Support (0 of 70), Finance (260 of 260), Research (0 of 20), Sales (0 of 150).')
    expect(explain(secret.truth.map((name) => (name === 'Sales' ? null : name)))).toContain('350 of 500 rows are right. A win needs at least 450. You left 150 rows empty (None). Right rows')
    expect(explain(secret.truth.map((name, index) => (index === 0 ? null : name)))).toContain('You left 1 row empty (None). Right rows')
  })

  it('stops the game on an answer that is not one public value or None for each row', () => {
    const names = fixed('departments').truth
    const salaries = fixed('salaries').truth
    expect(readAnswer('departments', [...names])).toEqual(names)
    expect(readAnswer('salaries', salaries.map((value, index) => (index ? value : null)))).toEqual([null, ...salaries.slice(1)])
    for (const wrong of [null, 7, 'Sales', new Uint8Array(ROWS), { 0: 'Sales' }]) {
      expect(() => readAnswer('departments', wrong)).toThrow('recover(oracle) must return a list with 500 items, one for each row.')
    }
    expect(() => readAnswer('departments', names.slice(1))).toThrow('Your list has 499 items. Return exactly 500 items')
    expect(() => readAnswer('departments', [...names, 'Sales'])).toThrow('Your list has 501 items.')
    for (const wrong of ['sales', '', 'Sales   ', 31, true, new Uint8Array(35), ['Sales'], {}]) {
      expect(() => readAnswer('departments', names.map((name, index) => (index === 7 ? wrong : name))))
        .toThrow('The item at index 7 of your list is not in the public table. Each item must be one of these texts: Support, Finance, Research, Sales. Use None')
    }
    for (const wrong of ['31', 32, 31.5, true, false, 'Sales']) {
      expect(() => readAnswer('salaries', salaries.map((value, index) => (index === 499 ? wrong : value))))
        .toThrow('The item at index 499 of your list is not in the public table. Each item must be one of these numbers: 31, 34, 42, 55, 73, 101, 149, 233.')
    }
    // The game itself uses these checks, with the public table of its own exercise.
    for (const exercise of EXERCISES) {
      const { truth } = fixed(exercise)
      const game = createColumnRecoveryChallenge(exercise)
      expect(game.parseResult([...truth])).toEqual(truth)
      expect(() => game.parseResult(truth.slice(1))).toThrow('Your list has 499 items.')
      expect(() => game.parseResult(fixed(exercise === 'departments' ? 'salaries' : 'departments').truth)).toThrow('The item at index 0 of your list')
    }
  })

  it('stops the game on a wrong argument or on too many calls', async () => {
    const start = (exercise: ColumnExercise = 'departments') => createColumnRecoveryChallenge(exercise, { secret: fixed(exercise) })
    for (const argument of ['please', 7, [1, 2]]) {
      await expect(start().oracles.info!(argument)).rejects.toThrow(/info\(\) with nothing between the parentheses/)
    }
    for (const argument of [[], null, 'order-revealing', 'Deterministic', ['deterministic'], 1]) {
      await expect(start().oracles.column!(argument)).rejects.toThrow('Call oracle.column("deterministic") or oracle.column("randomized").')
    }
    await expect(start('salaries').oracles.column!('deterministic')).rejects.toThrow('Call oracle.column("order-revealing") or oracle.column("randomized").')

    const broken = start()
    await expect(broken.oracles.info!(1)).rejects.toThrow()
    await expect(broken.oracles.info!([])).rejects.toThrow(/ended/)

    // Both methods share one limit.
    const busy = start()
    for (let call = 0; call < CALL_LIMIT; call++) await busy.oracles[call % 2 ? 'column' : 'info']!(call % 2 ? 'deterministic' : [])
    await expect(busy.oracles.column!('deterministic')).rejects.toThrow(/at most 8 calls/)
  })

  it('gives the same column again when the program asks twice', async () => {
    for (const exercise of EXERCISES) {
      const game = createColumnRecoveryChallenge(exercise)
      for (const scheme of [LEAKY_SCHEME[exercise], 'randomized']) {
        expect(await game.oracles.column!(scheme)).toEqual(await game.oracles.column!(scheme))
      }
    }
  })

  it('records the score and the columns that the program read', async () => {
    const secret = fixed('departments')
    const game = createColumnRecoveryChallenge('departments', { secret })
    await read(game, 'deterministic')
    const outcome = await finish(game, secret.truth.map((name) => (name === 'Sales' ? null : 'Finance')))
    expect(outcome.record).toEqual({
      exercise: 'departments',
      columns_read: ['deterministic'],
      rows: 500,
      rows_needed: 450,
      rows_right: 260,
      rows_wrong: 90,
      rows_empty: 150,
      public_shares: { Support: 14, Finance: 52, Research: 4, Sales: 30 },
      right_rows_by_value: [
        { value: 'Support', rows: 70, right: 0 },
        { value: 'Finance', rows: 260, right: 260 },
        { value: 'Research', rows: 20, right: 0 },
        { value: 'Sales', rows: 150, right: 0 },
      ],
    })
    expect(gcmsiv(secret.key, secret.nonce).decrypt(sealLeaky(secret)[0]!)).toEqual(new TextEncoder().encode('department:Support '))
  })
})
