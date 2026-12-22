"""Checks for the take-home kit. Run from this folder's parent: python3 -m unittest discover -s tests"""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.dont_write_bytecode = True

import oracle  # noqa: E402
import run_game  # noqa: E402
from labkit import aead  # noqa: E402

FIXTURE = json.loads((ROOT / "fixtures" / "column-recovery.json").read_text(encoding="utf-8"))


def fixed(exercise):
    """The fixed game of the fixture, with its rows in blocks of equal values."""
    game = FIXTURE[exercise]
    truth = [value for value in oracle.public_values(exercise) for _ in range(game["row_counts"][str(value)])]
    return oracle.Secret(game.get("public_shares"), truth, bytes.fromhex(game["key"]), bytes.fromhex(game["nonce"]))


def fixed_game(exercise):
    return oracle.Game(exercise, fixed(exercise))


def program(path, change=None):
    """Load a program of the kit, or a changed copy of it."""
    source = (ROOT / path).read_text(encoding="utf-8")
    if change:
        before, after = change
        assert source.count(before) == 1, before
        source = source.replace(before, after)
    with tempfile.TemporaryDirectory() as folder:
        copy = Path(folder) / Path(path).name
        copy.write_text(source, encoding="utf-8")
        return run_game.load_program(copy)


class SealingTests(unittest.TestCase):
    def test_published_vectors_are_reproduced(self):
        for vector in FIXTURE["rfc8452_aes_256_gcm_siv"]:
            key, nonce, plaintext = (bytes.fromhex(vector[name]) for name in ("key", "nonce", "plaintext"))
            self.assertEqual(aead.gcm_siv_seal(key, nonce, plaintext).hex(), vector["sealed"])
        for vector in FIXTURE["nist_aes_256_gcm"]:
            key, nonce, plaintext = (bytes.fromhex(vector[name]) for name in ("key", "nonce", "plaintext"))
            self.assertEqual(aead.gcm_sealer(key)(nonce, plaintext).hex(), vector["sealed"])
        with self.assertRaises(ValueError):
            aead.gcm_sealer(bytes(16))

    def test_the_separately_computed_columns_are_reproduced(self):
        for exercise, name in (("departments", "deterministic"), ("salaries", "order_revealing")):
            secret, expected = fixed(exercise), FIXTURE[exercise]
            column = oracle.seal_leaky(exercise, secret)
            self.assertEqual([cell.hex() for cell in column], [expected[name][str(value)] for value in secret.truth])
            # For this check only, the random key and nonces are replaced by the fixed ones.
            with mock.patch.object(oracle.secrets, "token_bytes", lambda size, s=secret: s.key if size == 32 else s.nonce):
                column = oracle.seal_randomized(exercise, secret)
            expected = expected["randomized_with_the_same_key_and_nonce"]
            self.assertEqual([cell.hex() for cell in column], [expected[str(value)] for value in secret.truth])

    def test_order_revealing_digits_show_the_order_of_all_numbers_and_nothing_equal(self):
        key = bytes(range(32))
        sealed = [oracle.ore_encrypt(key, value) for value in range(256)]
        self.assertEqual(len(set(sealed)), 256)
        for value in range(255):
            for larger in (value + 1, 255):
                a, b = next((a, b) for a, b in zip(sealed[value], sealed[larger]) if a != b)
                self.assertEqual(b, (a + 1) % 3, (value, larger))

    def test_the_randomized_column_repeats_nothing_and_hides_the_length(self):
        for exercise in oracle.EXERCISES:
            column = fixed_game(exercise).column("randomized")
            self.assertEqual((len(set(column)), len({cell[:12] for cell in column})), (500, 500))
            self.assertEqual(len({len(cell) for cell in column}), 1)


class GameTests(unittest.TestCase):
    def test_the_numbers_and_the_public_tables(self):
        self.assertEqual((oracle.ROWS, oracle.NEEDED, oracle.CALL_LIMIT), (500, 450, 8))
        self.assertEqual(fixed_game("departments").info(), {"public_shares": {"Support": 14, "Finance": 52, "Research": 4, "Sales": 30}})
        self.assertEqual(fixed_game("salaries").info(), {"public_salaries": [31, 34, 42, 55, 73, 101, 149, 233]})

    def test_every_game_has_new_rows_and_new_keys(self):
        for exercise in oracle.EXERCISES:
            deals = [oracle.deal(exercise) for _ in range(30)]
            for part in ("key", "nonce"):
                self.assertEqual(len({getattr(deal, part) for deal in deals}), 30, part)
            self.assertEqual(len({tuple(deal.truth) for deal in deals}), 30)
            self.assertEqual({len(deal.truth) for deal in deals}, {500})
        deals = [oracle.deal("departments") for _ in range(200)]
        self.assertGreaterEqual(len({tuple(deal.shares.values()) for deal in deals}), 20)  # of 24
        for share in oracle.SHARES:  # 100,000 rows: the limit is more than 6 standard deviations
            rows = sum(deal.shares[name] == share for deal in deals for name in deal.truth)
            self.assertLess(abs(rows / 100_000 - share / 100), 0.01)

    def test_450_right_rows_win_and_449_do_not(self):
        for exercise in oracle.EXERCISES:
            truth = fixed(exercise).truth
            first, second = oracle.public_values(exercise)[:2]
            for wrong, title in ((0, "Column recovered"), (50, "Column recovered"), (51, "Too few rows are right")):
                changed = [second if value == first else first for value in truth[:wrong]] + truth[wrong:]
                empty = [None] * wrong + truth[wrong:]
                for answer in (changed, empty, tuple(empty)):
                    result = fixed_game(exercise).finish(answer)
                    self.assertEqual((result.won, result.title), (wrong <= 50, title))
                    self.assertIn(f"{500 - wrong} of 500 rows are right. A win needs at least 450.", result.detail)

    def test_answers_without_the_idea_get_the_scores_of_the_fixture(self):
        truth, right = fixed("departments").truth, FIXTURE["right_rows"]
        result = fixed_game("departments").finish(["Finance"] * 500)
        self.assertFalse(result.won)
        self.assertEqual(right["departments_most_common_name_everywhere"], 260)
        self.assertEqual(result.detail, "260 of 500 rows are right. A win needs at least 450. Right rows for each value: Support (0 of 70), Finance (260 of 260), Research (0 of 20), Sales (0 of 150).")
        swap = {"Support": "Research", "Research": "Support"}
        result = fixed_game("departments").finish([swap.get(name, name) for name in truth])
        self.assertFalse(result.won)
        self.assertIn(f"{right['departments_two_rarest_names_swapped']} of 500", result.detail)
        result = fixed_game("salaries").finish([31] * 500)
        self.assertFalse(result.won)
        self.assertIn(f"{right['salaries_lowest_band_everywhere']} of 500", result.detail)
        self.assertIn("You left 499 rows empty (None).", fixed_game("salaries").finish([31] + [None] * 499).detail)
        self.assertIn("You left 1 row empty (None).", fixed_game("salaries").finish([None] + [31] * 499).detail)

    def test_plain_sorting_without_the_public_rule_is_rarely_right(self):
        # The eight salaries separate at 7 places in their bits. At each place the digit of the
        # larger one is one more modulo 3, so plain sorting is right there unless it goes from 2 to 0.
        games, right = 2000, 0
        for _ in range(games):
            key = oracle.secrets.token_bytes(32)
            sealed = [oracle.ore_encrypt(key, salary) for salary in oracle.SALARIES]
            right += sorted(sealed) == sealed
        self.assertLess(abs(right / games - (2 / 3) ** 7), 0.032)  # six standard deviations

    def test_wrong_answers_are_errors(self):
        for wrong in (None, 7, "Sales", b"\0" * 500, {"0": "Sales"}):
            with self.assertRaisesRegex(TypeError, "must return a list with 500 items"):
                fixed_game("departments").finish(wrong)
        names, salaries = fixed("departments").truth, fixed("salaries").truth
        with self.assertRaisesRegex(ValueError, "Your list has 499 items. Return exactly 500 items"):
            fixed_game("departments").finish(names[1:])
        for wrong in ("sales", "", "Sales   ", 31, True, b"Sales", ["Sales"], {}):
            with self.assertRaisesRegex(ValueError, "The item at index 7 of your list is not in the public table. Each item must be one of these texts: Support, Finance, Research, Sales. Use None"):
                fixed_game("departments").finish(names[:7] + [wrong] + names[8:])
        for wrong in ("31", 32, 31.5, True, False, "Sales"):
            with self.assertRaisesRegex(ValueError, "The item at index 499 of your list is not in the public table. Each item must be one of these numbers: 31, 34"):
                fixed_game("salaries").finish(salaries[:499] + [wrong])
        # The page receives 31.0 as the number 31, so both accept it.
        self.assertTrue(fixed_game("salaries").finish([float(value) for value in salaries]).won)

    def test_wrong_arguments_and_too_many_calls_are_errors(self):
        for arguments in (("please",), (7,), (1, 2)):
            with self.assertRaisesRegex(ValueError, "nothing between the parentheses"):
                fixed_game("departments").info(*arguments)
        for arguments in ((), (None,), ("order-revealing",), ("Deterministic",), (["deterministic"],), ("deterministic", 1)):
            with self.assertRaisesRegex(ValueError, r'Call oracle.column\("deterministic"\) or oracle.column\("randomized"\)'):
                fixed_game("departments").column(*arguments)
        with self.assertRaisesRegex(ValueError, r'Call oracle.column\("order-revealing"\)'):
            fixed_game("salaries").column("deterministic")
        game = fixed_game("departments")
        for number in range(oracle.CALL_LIMIT):
            game.column("deterministic") if number % 2 else game.info()
        with self.assertRaisesRegex(RuntimeError, "at most 8 calls"):
            game.info()

    def test_the_same_column_comes_back_and_a_program_cannot_change_it(self):
        game = fixed_game("departments")
        for scheme in ("deterministic", "randomized"):
            first = game.column(scheme)
            again = list(first)
            first.clear()
            self.assertEqual(game.column(scheme), again)
        names = [name for name in dir(game) if not name.startswith("_")]
        self.assertEqual(names, ["column", "finish", "info"])


class ProgramTests(unittest.TestCase):
    def test_solutions_win_and_lose_on_the_randomized_column(self):
        for exercise in oracle.EXERCISES:
            path = f"solutions/{exercise}.py"
            start = program(path)
            for _ in range(10):
                self.assertTrue(run_game.play(start(), exercise).won, exercise)
            control = program(path, (f'"{oracle.LEAKY_SCHEME[exercise]}"', '"randomized"'))
            for _ in range(2):
                result = run_game.play(control(), exercise)
                self.assertEqual((result.won, result.title), (False, "Too few rows are right"))
                self.assertIn(f"You left {500 - len(oracle.public_values(exercise))} rows empty", result.detail)

    def test_a_program_that_awaits_its_oracle_calls_also_wins(self):
        # The quick reference on the page says that "async def" programs work, so they must work here too.
        source = (ROOT / "solutions" / "departments.py").read_text(encoding="utf-8")
        for before, after in (
            ("def recover", "async def recover"),
            ("oracle.info()", "(await oracle.info())"),
            ('oracle.column("deterministic")', 'await oracle.column("deterministic")'),
        ):
            self.assertEqual(source.count(before), 1, before)
            source = source.replace(before, after)
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "departments.py"
            path.write_text(source, encoding="utf-8")
            self.assertTrue(run_game.play(run_game.load_program(path)(), "departments").won)

    def test_the_command_line_picks_the_exercise_and_counts(self):
        for folder, name, line in (
            ("solutions", "departments.py", "departments: 2/2 wins"),
            ("solutions", "salaries.py", "salaries: 2/2 wins"),
            ("starters", "departments.py", "departments: 0/2 wins"),
            ("starters", "salaries.py", "salaries: 0/2 wins"),
        ):
            command = [sys.executable, "-B", str(ROOT / "run_game.py"), str(ROOT / folder / name), "--trials", "2"]
            done = subprocess.run(command, capture_output=True, text=True, check=True)
            self.assertIn(line, done.stdout)


if __name__ == "__main__":
    unittest.main()
