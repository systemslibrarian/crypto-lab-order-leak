from collections import Counter


def recover(oracle) -> list:
    shares = oracle.info()["public_shares"]
    column = oracle.column("deterministic")

    # Equal departments have equal sealed values, so we can count them without the key.
    counts = Counter(column)

    # Put both sides in the same order: from the most common to the least common.
    sealed_values = [sealed for sealed, count in counts.most_common()]
    names = sorted(shares, key=shares.get, reverse=True)

    # The most common sealed value gets the most common name, and so on.
    name_of = dict(zip(sealed_values, names))

    # get() gives None for a sealed value that has no name.
    return [name_of.get(sealed) for sealed in column]
