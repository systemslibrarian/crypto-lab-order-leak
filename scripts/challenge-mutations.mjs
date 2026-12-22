/**
 * One deliberate mistake per entry, in the code that decides who wins the Challenge.
 * check-challenge-mutations.mjs applies them one at a time and requires the named test to fail.
 */
export const sourceFile = 'src/challenge/column-recovery.ts'
export const testFile = 'src/challenge/column-recovery.test.ts'

const contract = 'pins the size, the win threshold, the call limit and the public tables'
const disclosed = 'discloses the public table and the sealed column, and nothing else'
const published = 'reproduces the published vectors and the separately computed columns'
const randomized = 'seals the randomized column of the same rows as the lab does, with a new nonce for every row'
const newGame = 'makes new rows, new keys and a new order of the shares for every game'
const drawn = 'draws every row on its own from the public distribution'
const threshold = 'needs 450 right rows, and a row with None is not right'
const explained = 'explains the score in plain words, with the right rows for each value'
const answers = 'stops the game on an answer that is not one public value or None for each row'
const misuse = 'stops the game on a wrong argument or on too many calls'
const attacked = 'is won by the matching attack in fresh games and never on the randomized column'
const twice = 'gives the same column again when the program asks twice'
const recorded = 'records the score and the columns that the program read'

export const mutations = [
  // The win rule.
  { name: 'a win needs fewer right rows', owner: contract,
    before: 'export const NEEDED = 450', after: 'export const NEEDED = 400' },
  { name: '450 right rows are not enough', owner: threshold,
    before: 'won: score.matched >= NEEDED', after: 'won: score.matched > NEEDED' },
  { name: 'rows with None count as right', owner: threshold,
    before: 'won: score.matched >= NEEDED', after: 'won: score.matched + score.unresolved >= NEEDED' },
  { name: 'only wrong rows are counted', owner: threshold,
    before: 'won: score.matched >= NEEDED', after: 'won: score.mismatched <= ROWS - NEEDED' },
  { name: 'the answer is compared with the wrong rows', owner: threshold,
    before: '[index + 1, guess]', after: '[index + 2, guess]' },
  { name: 'every finished game is a win', owner: attacked,
    before: 'won: score.won,', after: 'won: true,' },

  // What each game draws.
  { name: 'fewer rows than the page says', owner: contract,
    before: 'export const ROWS = 500', after: 'export const ROWS = 499' },
  { name: 'two departments are almost equally common', owner: contract,
    before: '= [52, 30, 14, 4]', after: '= [52, 30, 10, 8]' },
  { name: 'every game has the same order of the shares', owner: newGame,
    before: 'const percents = shuffled(SHARES)', after: 'const percents = [...SHARES]' },
  { name: 'some orders of the shares never happen', owner: newGame,
    before: 'randomBelow(last + 1)', after: 'randomBelow(last)' },
  { name: 'every row holds the same department', owner: newGame,
    before: 'tickets[randomBelow(tickets.length)]!', after: 'tickets[0]!' },
  { name: 'the salaries follow a fixed pattern', owner: newGame,
    before: '() => SALARIES[randomBelow(SALARIES.length)]!', after: '(_, index) => SALARIES[index % SALARIES.length]!' },
  { name: 'the shares are not the ones that are published', owner: drawn,
    before: 'tickets[randomBelow(tickets.length)]!', after: 'departmentDomain[randomBelow(4)]!' },
  { name: 'the highest salary is rarer than the others', owner: drawn,
    before: 'SALARIES[randomBelow(SALARIES.length)]!', after: 'SALARIES[Math.min(randomBelow(9), randomBelow(8))]!' },
  { name: 'every department game has the same key', owner: newGame,
    before: 'key: crypto.getRandomValues(new Uint8Array(32)), nonce', after: 'key: new Uint8Array(32), nonce' },
  { name: 'every salary game has the same key', owner: newGame,
    before: 'key: oreSetup(), nonce', after: 'key: new Uint8Array(32), nonce' },
  { name: 'every game has the same nonce', owner: newGame,
    before: 'const nonce = crypto.getRandomValues(new Uint8Array(12))', after: 'const nonce = new Uint8Array(12)' },

  // How the columns are sealed.
  { name: 'the names keep their own length', owner: disclosed,
    before: 'String(value).padEnd(VALUE_WIDTH)', after: 'String(value)' },
  { name: 'the width is too small for the longest name', owner: contract,
    before: 'export const VALUE_WIDTH = 8', after: 'export const VALUE_WIDTH = 7' },
  { name: 'the deterministic column uses another nonce', owner: published,
    before: 'aesGcmSivEncrypt(key, nonce,', after: 'aesGcmSivEncrypt(key, new Uint8Array(12),' },
  { name: 'the salaries are sealed one too high', owner: published,
    before: 'oreEncrypt(key, Number(value))', after: 'oreEncrypt(key, Number(value) + 1)' },
  { name: 'the randomized column holds other rows', owner: randomized,
    before: 'randomizedEncrypt(cellText(exercise, value), key)', after: 'randomizedEncrypt(cellText(exercise, truth[0]!), key)' },
  { name: 'the randomized column has the same key in every game', owner: randomized,
    before: 'const key = await createControlKey()', after: "const key = await crypto.subtle.importKey('raw', new Uint8Array(32), 'AES-GCM', false, ['encrypt'])" },
  { name: 'the randomized column is the leaky one', owner: attacked,
    before: 'Promise.resolve(sealLeaky(secret)) : sealRandomized(secret)', after: 'Promise.resolve(sealLeaky(secret)) : Promise.resolve(sealLeaky(secret))' },
  { name: 'every call seals the column again', owner: twice,
    before: 'sealed.set(argument, column)', after: 'void sealed' },

  // What info() discloses.
  { name: 'the public shares are withheld', owner: disclosed,
    before: '{ public_shares: secret.shares }', after: '{ public_shares: {} }' },
  { name: 'the public salaries are withheld', owner: disclosed,
    before: '{ public_salaries: SALARIES }', after: '{ public_salaries: [] }' },
  { name: 'info() also gives the hidden departments', owner: disclosed,
    before: '{ public_shares: secret.shares }', after: '{ public_shares: secret.shares, rows: [...secret.truth] }' },
  { name: 'info() also gives the hidden salaries', owner: disclosed,
    before: '{ public_salaries: SALARIES }', after: '{ public_salaries: SALARIES, rows: [...secret.truth] }' },

  // The limits and the arguments.
  { name: 'more free calls than the page says', owner: contract,
    before: 'export const CALL_LIMIT = 8', after: 'export const CALL_LIMIT = 9' },
  { name: 'the call limit is not enforced', owner: misuse,
    before: 'publicLimit: CALL_LIMIT,', after: 'publicLimit: CALL_LIMIT + 1,' },
  { name: 'info() accepts an argument', owner: misuse,
    before: 'if (!empty) throw', after: 'if (false && !empty) throw' },
  { name: 'column() accepts any scheme name', owner: misuse,
    before: "if (argument !== leaky && argument !== 'randomized') {", after: "if (typeof argument !== 'string') {" },

  // Wrong answers must be errors, never losses or wins.
  { name: 'the game does not check the answer', owner: answers,
    before: 'parseResult: (raw) => readAnswer(exercise, raw)', after: 'parseResult: (raw) => raw as (CellValue | null)[]' },
  { name: 'bytes are accepted as an answer', owner: answers,
    before: 'if (!Array.isArray(raw)) {', after: 'if (!Array.isArray(raw) && !(raw instanceof Uint8Array)) {' },
  { name: 'an answer may be too short', owner: answers,
    before: 'if (raw.length !== ROWS) {', after: 'if (raw.length > ROWS) {' },
  { name: 'an answer may be too long', owner: answers,
    before: 'if (raw.length !== ROWS) {', after: 'if (raw.length < ROWS) {' },
  { name: 'a value outside the public table is accepted', owner: answers,
    before: 'if (wrong !== -1) {', after: 'if (false) {' },
  { name: 'None is refused', owner: answers,
    before: 'item !== null && !allowed', after: '!allowed' },
  { name: 'numbers are accepted as text', owner: answers,
    before: '!allowed.includes(item as CellValue)', after: '!allowed.map(String).includes(String(item))' },

  // What the student reads after a game.
  { name: 'a loss is called a win', owner: explained,
    before: "title: score.won ? 'Column recovered' : 'Too few rows are right'", after: "title: 'Column recovered'" },
  { name: 'empty rows are not mentioned', owner: explained,
    before: 'score.unresolved === 0 ?', after: 'true ?' },
  { name: 'the count for each value ignores the answer', owner: explained,
    before: 'real === value && answer[index] === value', after: 'real === value && index >= 0' },
  { name: 'the record leaves out the columns that were read', owner: recorded,
    before: "log.filter((entry) => entry.method === 'column')", after: "log.filter((entry) => entry.method === 'none')" },
]
