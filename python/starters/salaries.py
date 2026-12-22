def compare(left: bytes, right: bytes) -> int:
    """The public rule that the database uses to compare two sealed values without the key.

    The result is -1 when left holds the smaller salary, 1 when it holds the larger one,
    and 0 when both salaries are equal.
    """
    for a, b in zip(left, right):
        if a != b:
            return -1 if b == (a + 1) % 3 else 1
    return 0


def recover(oracle) -> list:
    salaries = oracle.info()["public_salaries"]
    column = oracle.column("order-revealing")

    print("public salaries:", salaries)
    print("number of rows:", len(column))
    for row in range(5):
        print("row", row, "sealed value:", list(column[row]))
    print("compare row 0 with row 1:", compare(column[0], column[1]))

    # TODO: use the sealed values to find the salary in each row.
    # For now every row gets the lowest salary. All eight salaries are equally
    # common, so about 1 row in 8 is right. You need 450 of 500.
    return [salaries[0] for sealed in column]
