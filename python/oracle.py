"""The Order Leak game: a sealed column of a synthetic table, and the public statistics about it.

A sealed value is an encrypted value, also called a ciphertext.

Every game makes 500 new rows and new keys, and seals one column. Your job is to find the value in
each row without the key. You win when at least 450 of the 500 rows are right.

  departments  deterministic AES-GCM-SIV: equal values always get equal sealed values
  salaries     order-revealing encryption: a public rule tells which of two sealed values is smaller

The same rows are also available under randomized AES-GCM, which shows neither of these two things.

This file is a separate Python version of the game on the page. The order-revealing scheme follows
Chenette, Lewi, Weis and Wu (2016) with the small HMAC-SHA-256 profile of this lab. It is a toy:
never use it for real data.
"""

import hashlib
import hmac
import secrets
from collections import namedtuple

from labkit import aead

EXERCISES = ("departments", "salaries")
ROWS = 500
NEEDED = 450  # 90% of the rows
CALL_LIMIT = 8  # info() and column() together
DEPARTMENTS = ("Support", "Finance", "Research", "Sales")
SHARES = (52, 30, 14, 4)  # percent, given to the departments in a new order in every game
SALARIES = (31, 34, 42, 55, 73, 101, 149, 233)  # all equally common
VALUE_WIDTH = 8  # values are filled up with spaces, because AES-GCM does not hide their length
LEAKY_SCHEME = {"departments": "deterministic", "salaries": "order-revealing"}
FIELD = {"departments": "department", "salaries": "salary"}

Secret = namedtuple("Secret", "shares truth key nonce")
Result = namedtuple("Result", "won title detail")


def ore_encrypt(key, value):
    """Order-revealing encryption of a number from 0 to 255: eight digits, each 0, 1 or 2.

    Digit i is bit i of the number, hidden by adding a secret value modulo 3. The secret value
    depends only on the bits before bit i. So two numbers get equal digits up to the first bit in
    which they differ, and there the larger number has the digit that is one more modulo 3.
    """
    bits = [value >> shift & 1 for shift in range(7, -1, -1)]
    digits = []
    for index, bit in enumerate(bits):
        before = bits[:index] + [0] * (7 - index)
        digits.append((_prf_mod_3(key, bytes([1, index + 1, *before])) + bit) % 3)
    return bytes(digits)


def _prf_mod_3(key, data):
    """A keyed pseudorandom value 0, 1 or 2. Values that would make one of them more likely are skipped."""
    counter = 0
    while True:
        tag = hmac.new(key, b"CLWW" + data + counter.to_bytes(4, "big"), hashlib.sha256).digest()
        number = int.from_bytes(tag, "big")
        if number < 2**256 - 2**256 % 3:
            return number % 3
        counter += 1


def deal(exercise):
    """New rows and new keys. Every row is drawn on its own from the public distribution."""
    key, nonce = secrets.token_bytes(32), secrets.token_bytes(12)
    if exercise == "salaries":
        return Secret(None, [secrets.choice(SALARIES) for _ in range(ROWS)], key, nonce)
    percents = list(SHARES)
    secrets.SystemRandom().shuffle(percents)
    shares = dict(zip(DEPARTMENTS, percents))
    # One ticket for each percent, so a department with 14% holds 14 of the 100 tickets.
    tickets = [name for name in DEPARTMENTS for _ in range(shares[name])]
    return Secret(shares, [secrets.choice(tickets) for _ in range(ROWS)], key, nonce)


def cell_text(exercise, value):
    return f"{FIELD[exercise]}:{value:<{VALUE_WIDTH}}".encode("utf-8")


def seal_leaky(exercise, secret):
    """The column under the scheme that leaks. Equal values always give the same sealed value."""
    if exercise == "salaries":
        sealed = {value: ore_encrypt(secret.key, value) for value in set(secret.truth)}
    else:
        sealed = {value: aead.gcm_siv_seal(secret.key, secret.nonce, cell_text(exercise, value)) for value in set(secret.truth)}
    return [sealed[value] for value in secret.truth]


def seal_randomized(exercise, secret):
    """The same rows under AES-GCM: one new key, and a new nonce for every row. A sealed value is nonce, ciphertext, tag."""
    seal = aead.gcm_sealer(secrets.token_bytes(32))
    column = []
    for value in secret.truth:
        nonce = secrets.token_bytes(12)
        column.append(nonce + seal(nonce, cell_text(exercise, value)))
    return column


def public_values(exercise):
    return DEPARTMENTS if exercise == "departments" else SALARIES


def judge(exercise, truth, answer):
    """Count the right rows. A row with None is not right."""
    right = sum(guess == real for guess, real in zip(answer, truth))
    empty = sum(guess is None for guess in answer)
    won = right >= NEEDED
    groups = ", ".join(
        f"{value} ({sum(real == value == guess for real, guess in zip(truth, answer))} of {truth.count(value)})"
        for value in public_values(exercise)
    )
    detail = f"{right} of {ROWS} rows are right. A win needs at least {NEEDED}."
    if empty:
        detail += f" You left {empty} {'row' if empty == 1 else 'rows'} empty (None)."
    return Result(won, "Column recovered" if won else "Too few rows are right", f"{detail} Right rows for each value: {groups}.")


def read_answer(exercise, answer):
    """Anything that is not one public value or None for each row is an error, not a loss."""
    if not isinstance(answer, (list, tuple)):
        raise TypeError(f"recover(oracle) must return a list with {ROWS} items, one for each row.")
    if len(answer) != ROWS:
        raise ValueError(f"Your list has {len(answer)} items. Return exactly {ROWS} items, one for each row.")
    allowed = public_values(exercise)
    for index, item in enumerate(answer):
        if item is not None and item not in allowed:
            kind = "texts" if exercise == "departments" else "numbers"
            raise ValueError(
                f"The item at index {index} of your list is not in the public table. Each item must be one of these {kind}: "
                f"{', '.join(str(value) for value in allowed)}. Use None for a row that you cannot name."
            )
    return list(answer)


def _argument(arguments):
    """What the page receives: nothing arrives as [], one argument as itself, several as a list."""
    return arguments[0] if len(arguments) == 1 else list(arguments)


class Game:
    """One fresh game. Your program receives its methods info() and column() as `oracle`."""

    def __init__(self, exercise, secret=None):
        if exercise not in EXERCISES:
            raise ValueError(f"choose one of: {', '.join(EXERCISES)}")
        self._exercise = exercise
        self._secret = secret or deal(exercise)
        self._columns = {}
        self._calls = 0

    def _count_call(self):
        self._calls += 1
        if self._calls > CALL_LIMIT:
            raise RuntimeError(f"This game allows at most {CALL_LIMIT} calls to its public helper oracles.")

    def info(self, *arguments):
        """The public table: the share of each department in percent, or the eight salaries."""
        self._count_call()
        argument = _argument(arguments)
        if argument is not None and argument != [] and argument != ():
            raise ValueError("Call oracle.info() with nothing between the parentheses.")
        if self._exercise == "departments":
            return {"public_shares": dict(self._secret.shares)}
        return {"public_salaries": list(SALARIES)}

    def column(self, *arguments):
        """The 500 sealed values, in row order. Name the scheme that seals them."""
        self._count_call()
        scheme, leaky = _argument(arguments), LEAKY_SCHEME[self._exercise]
        if scheme != leaky and scheme != "randomized":
            raise ValueError(f'Call oracle.column("{leaky}") or oracle.column("randomized").')
        if scheme not in self._columns:
            seal = seal_leaky if scheme == leaky else seal_randomized
            self._columns[scheme] = seal(self._exercise, self._secret)
        return list(self._columns[scheme])

    def finish(self, answer):
        return judge(self._exercise, self._secret.truth, read_answer(self._exercise, answer))


def create_game(exercise):
    return Game(exercise)
