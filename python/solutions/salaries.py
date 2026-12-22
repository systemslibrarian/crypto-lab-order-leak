from functools import cmp_to_key


def compare(left: bytes, right: bytes) -> int:
    for a, b in zip(left, right):
        if a != b:
            return -1 if b == (a + 1) % 3 else 1
    return 0


def recover(oracle) -> list:
    salaries = oracle.info()["public_salaries"]
    column = oracle.column("order-revealing")

    # Equal salaries have equal sealed values, so only eight different ones are left.
    different = set(column)

    # Sort them with the public rule. cmp_to_key turns compare into a key for sorted().
    from_low_to_high = sorted(different, key=cmp_to_key(compare))

    # The smallest sealed value gets the lowest public salary, and so on.
    salary_of = dict(zip(from_low_to_high, salaries))

    # get() gives None for a sealed value that has no salary.
    return [salary_of.get(sealed) for sealed in column]
