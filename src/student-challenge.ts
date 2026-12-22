import 'crypto-lab-hidden-bit/experiments/style.css'
import {
  mountStudentWorkspace,
  type StudentExercise,
  type StudentWorkspace,
} from 'crypto-lab-hidden-bit/experiments'

import departmentsSolution from '../python/solutions/departments.py?raw'
import salariesSolution from '../python/solutions/salaries.py?raw'
import departmentsStarter from '../python/starters/departments.py?raw'
import salariesStarter from '../python/starters/salaries.py?raw'
import {
  CALL_LIMIT,
  NEEDED,
  ROWS,
  SHARES,
  createColumnRecoveryChallenge,
  type CellValue,
} from './challenge/column-recovery'

type Answer = (CellValue | null)[]

/** The shared panel can also run JavaScript. This lab offers Python only, so this is never shown. */
const UNUSED_JAVASCRIPT = 'async function attack() { return []; }'

const SUCCESS = `Success is the share of fresh games you won. A game counts as won only when at least ${NEEDED} of the ${ROWS} rows are right. The result is about the synthetic tables of this lab. On a real table, the attack works well only when the public statistics are close to that table.`
const BUDGET = `You may call oracle.info() and oracle.column() up to ${CALL_LIMIT} times together in each game. You return one list per game.`

const NAVEED = {
  href: 'https://doi.org/10.1145/2810103.2813651',
  label: 'Naveed, Kamara and Wright (2015): frequency analysis and sorting attacks on encrypted database columns',
}

const DEPARTMENTS_API =
  'def recover(oracle) -> list. oracle.info()["public_shares"] is a dictionary with the share of each department in percent. oracle.column("deterministic") is a list of 500 sealed values, each of type bytes. oracle.column("randomized") gives the same rows under the randomized control.'

export const departments: StudentExercise<Answer> = {
  id: 'order-leak-departments',
  label: 'Departments, sealed with DTE',
  description:
    'Each row holds one of four departments, sealed with deterministic encryption (DTE). The public table tells you how common each department is.',
  inputHint: `Return a list with ${ROWS} items, one for each row, in the order of the column. Each item is the name of a department as text, or None for a row that you cannot name.`,
  apiHint: DEPARTMENTS_API,
  metric: { kind: 'recovery', explanation: SUCCESS },
  card: {
    construction:
      'The column is sealed with AES-GCM-SIV. A nonce is a value that should be new for every encryption. Here one key and one nonce seal the whole column, so the same department always gives the same sealed value. This lets the database search without the key. All names are filled up with spaces to the same length, so the length of a sealed value tells you nothing.',
    game: `The four departments have shares of ${SHARES.slice(0, 3).join(', ')} and ${SHARES[3]} percent. Which department has which share is public, and it changes from game to game. Each of the ${ROWS} rows is drawn at random with these shares. Return the department in each row.`,
    budget: BUDGET,
    predict:
      'Before you run anything, work out how many rows are right when a program writes the most common department in every row. Is this enough to win?',
    links: [
      NAVEED,
      {
        href: 'https://doi.org/10.17487/RFC8452',
        label: 'RFC 8452 (AES-GCM-SIV), section 9: a repeated nonce shows which plaintexts are identical',
      },
    ],
  },
  starter: UNUSED_JAVASCRIPT,
  python: { starter: departmentsStarter, apiHint: DEPARTMENTS_API },
  worked: {
    source: UNUSED_JAVASCRIPT,
    pythonSource: departmentsSolution,
    title: 'Match the counts to the public shares',
    prediction:
      'You should win every game: 100% success. Chance puts the counts in the wrong order in fewer than 1 of 10 million games.',
    explanation:
      'Equal departments have equal sealed values, so the column contains only four different sealed values. The program counts how often each one appears. In 500 rows, these counts are close to 260, 150, 70 and 20. They are so far apart that their order is the order of the public shares. Counting is the important step: a program that gives out the names in the order in which new sealed values appear in the column, without counting, wins only about 1 game in 4. The program never learns the key, and AES-GCM-SIV itself is not broken. The randomized control uses a new nonce for every row. There, all 500 sealed values are different, every count is 1, and there is nothing to match.',
  },
  createGame: () => createColumnRecoveryChallenge('departments'),
}

const SALARIES_API =
  'def recover(oracle) -> list. oracle.info()["public_salaries"] is a list of the eight salaries, from low to high. oracle.column("order-revealing") is a list of 500 sealed values, each of type bytes with eight digits. oracle.column("randomized") gives the same rows under the randomized control.'

export const salaries: StudentExercise<Answer> = {
  id: 'order-leak-salaries',
  label: 'Salaries, sealed with ORE',
  description:
    'Each row holds one of eight public salaries, sealed with order-revealing encryption (ORE). All eight salaries are equally common.',
  inputHint: `Return a list with ${ROWS} items, one for each row, in the order of the column. Each item is a salary as a number, or None for a row that you cannot name.`,
  apiHint: SALARIES_API,
  metric: { kind: 'recovery', explanation: SUCCESS },
  card: {
    construction:
      'The column is sealed with this lab’s binary CLWW scheme, named after its authors Chenette, Lewi, Weis and Wu. A sealed value has eight digits, each 0, 1 or 2. A public rule compares two sealed values and says which salary is smaller. This lets the database sort without the key. The starter program contains this rule.',
    game: `Each of the ${ROWS} rows holds one of the eight public salaries, drawn at random with equal chances. Return the salary in each row.`,
    budget: BUDGET,
    predict:
      'Before you run anything, decide whether counting the sealed values, as in the first exercise, can work here.',
    notes: [
      'Python can sort with a comparison rule. Write from functools import cmp_to_key at the top, and then sorted(values, key=cmp_to_key(compare)). Plain sorted(values) does not know the rule. It gives the wrong order in most games.',
    ],
    links: [
      NAVEED,
      {
        href: 'https://doi.org/10.1007/978-3-662-52993-5_24',
        label: 'Chenette, Lewi, Weis and Wu (2016): the order-revealing scheme',
      },
    ],
  },
  starter: UNUSED_JAVASCRIPT,
  python: { starter: salariesStarter, apiHint: SALARIES_API },
  worked: {
    source: UNUSED_JAVASCRIPT,
    pythonSource: salariesSolution,
    title: 'Sort the sealed values',
    prediction: 'You should win every game: 100% success. It is practically certain that all eight salaries appear in 500 rows.',
    explanation:
      'Equal salaries have equal sealed values, so the column contains eight different sealed values. Counting them does not help, because all salaries are equally common. But the public rule puts them in order. The smallest sealed value belongs to the lowest public salary, the next one to the second lowest, and so on. This works because all eight salaries appear in the column, which is practically certain with 500 rows. A program that sorts all 500 rows and cuts the list into eight equal parts is less exact, because chance makes the real groups unequal. It wins only about half of the games. In the randomized control, all 500 sealed values are different, and the rule compares bytes that look random. Then the program names only eight rows, and even these are guesses.',
  },
  createGame: () => createColumnRecoveryChallenge('salaries'),
}

const QUICK_REFERENCE =
  'In this lab, <code>recover(oracle)</code> returns a list with one item for each row, for example <code>return ["Sales" for sealed in column]</code>. <code>column[0]</code> is the first sealed value. Two sealed values can be compared with <code>==</code>, counted, and used as keys of a dictionary.'

export function mountOrderLeakChallenge(panel: HTMLElement): StudentWorkspace {
  panel.classList.add('student-workspace')
  return mountStudentWorkspace(panel, {
    exercises: [departments, salaries],
    kind: 'Recover',
    level: 'Intermediate',
    heading: 'Challenge',
    kicker: 'STUDENT-WRITTEN PYTHON',
    goal: 'Find the values in a sealed column without the key.',
    intro:
      'The exhibits above can recover a sealed column for you. Now you write this attack yourself in Python and measure how often it works. Your program receives 500 sealed values (encrypted values, also called ciphertexts) and some public facts about the hidden values, but no key. Both schemes leave a pattern visible on purpose, so that a database can search or sort. The randomized control (AES-GCM with a new nonce, a fresh random value, for every row) leaves no such pattern.',
    rules: `Every game makes ${ROWS} new rows and new keys. You win a game when at least ${NEEDED} of your ${ROWS} answers are right. A row with None does not count as right. A list of the wrong length, a value that is not in the public table, an exception in your program or a timeout stops the run as an error. An error is never counted as a win.`,
    runtimeHint:
      'Every game starts your program again from the beginning, with new rows and new keys. Your Python runs inside this page, in a separate worker. A program that needs more than 4 seconds for one game is stopped, and the next run starts clean.',
    traceHint:
      'This shows what your program received and how many rows of each value it got right. The keys are never shown to your program.',
    languages: ['python'],
    classroom: {
      title: 'A classroom experiment',
      steps: [
        'Work out how many of the 500 rows are right when a program writes the most common department in every row. Run the first starter and compare.',
        'Write the attack on the departments. Suppose that it confuses the two rarest departments: how many rows would be wrong, and would you still win?',
        'In your finished program, change "deterministic" to "randomized" and run it again. Explain the result.',
        'Write the attack on the salaries. Explain why counting does not help there, and what the sealed values show instead.',
        'Name one thing that a database can no longer do when it uses the randomized control.',
      ],
      handIn: 'Hand in your two programs, the exported results and your answers to steps 2 to 5.',
    },
    defaultTrials: 10,
    maxTrials: 20,
    pythonKit: { href: 'order-leak-python-kit.zip', label: 'Download the Python kit' },
    exportFilename: 'order-leak-challenge.json',
    onMount: (mounted) => {
      // The shared quick reference says that recover() returns bytes. In this lab it returns a list.
      for (const item of mounted.querySelectorAll('#student-python-reference li')) {
        const text = item.textContent ?? ''
        if (text.includes('returns bytes')) item.innerHTML = QUICK_REFERENCE
        else if (text.includes('byte format on the card')) item.remove()
      }
    },
  })
}
