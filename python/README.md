# Order Leak Python kit

This kit plays the same games as the
[Challenge on the page](https://systemslibrarian.github.io/crypto-lab-order-leak/#challenge),
on your own computer. You need Python 3.10 or newer. There is nothing to install.

## Start here

1. Open `starters/departments.py` and read it. It already reads the public table and the sealed
   column for you.
2. Run it. It writes the most common department in every row, so about half of the rows are right.
   This is not enough to win.

   ```sh
   python3 run_game.py starters/departments.py
   ```

3. Change the program until it wins. Then do the same with `starters/salaries.py`.

On Windows, type `py` instead of `python3`.

## The two exercises

A sealed value is an encrypted value, also called a ciphertext. Your program never receives the key.

| File | Your program receives | It must return |
| --- | --- | --- |
| `departments.py` | `oracle.info()["public_shares"]`, the share of each department in percent, and `oracle.column("deterministic")`, 500 sealed values | a list with the department in each row |
| `salaries.py` | `oracle.info()["public_salaries"]`, the eight salaries from low to high, and `oracle.column("order-revealing")`, 500 sealed values | a list with the salary in each row |

Every game makes 500 new rows and new keys. You win when at least 450 of the 500 rows are right.
Write `None` for a row that you cannot name. It does not count as right. A list of the wrong length,
or a value that is not in the public table, stops the program with an error.

`oracle.column("randomized")` gives the same rows under the randomized control: AES-GCM with
a new nonce (a fresh random value) for every row. Run your finished program on this column too, and
explain what happens.

You may call `oracle.info()` and `oracle.column()` up to 8 times together in each game.

`run_game.py` prints what happened in each game, then your success rate with a 95% interval.
Add `--trials 20` to play more games.

As on the page, your program runs in its own Python process and gets only the methods of the oracle.
The secret values stay in the other process. Your program may use 4 seconds for each game. An error, a
broken rule or more time than that ends the whole run, and the stopped game is not a win and not a loss.

## What is in the kit

- `starters/`: programs for you to finish.
- `solutions/`: one worked answer for each exercise. Try it yourself first.
- `oracle.py`: the game, the order-revealing scheme and the rules.
- `run_game.py`: plays the games and counts the wins.
- `labkit/separate_process.py`: runs your program in its own process.
- `labkit/`: AES-GCM, AES-GCM-SIV and small helper functions. You do not need to read it.
- `tests/` and `fixtures/`: checks for the kit itself. Run them with
  `python3 -m unittest discover -s tests`.

The encryption code here is slow teaching code. Never use it for real data.
