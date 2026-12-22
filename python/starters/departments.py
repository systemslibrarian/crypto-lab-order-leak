def recover(oracle) -> list:
    shares = oracle.info()["public_shares"]
    column = oracle.column("deterministic")

    print("public shares in percent:", shares)
    print("number of rows:", len(column))
    for row in range(5):
        print("row", row, "sealed value:", column[row].hex())

    # TODO: use the sealed values to find the department in each row.
    # For now every row gets the most common department. This uses only the
    # public table, so about half of the rows are right. You need 450 of 500.
    most_common = max(shares, key=shares.get)
    return [most_common for sealed in column]
