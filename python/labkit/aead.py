"""AES-256-GCM and AES-256-GCM-SIV encryption in plain Python, for this classroom game only.

You do not need to read this file to do the exercises. It seals the columns of the game.

The code is slow, and the time it takes depends on the key and the data. Never use it for real
data. There is no associated data, because the lab on the page uses none, and there is no
decryption, because the game never needs it. The kit's tests compare this file with the published
vectors of RFC 8452 (AES-GCM-SIV) and of NIST's validation program (AES-GCM).
"""


def _times2(byte):
    """Multiply by x in AES's byte field."""
    byte <<= 1
    return byte ^ 0x11B if byte & 0x100 else byte


def _make_sbox():
    """The AES S-box: the inverse of each byte in the byte field, then a fixed affine map."""
    log, power, exp = [0] * 256, 1, [0] * 255
    for i in range(255):  # 3 generates every nonzero byte
        exp[i], log[power] = power, i
        power ^= _times2(power)
    box = []
    for byte in range(256):
        inverse = 0 if byte == 0 else exp[(255 - log[byte]) % 255]
        out = inverse
        for shift in (1, 2, 3, 4):
            out ^= ((inverse << shift) | (inverse >> (8 - shift))) & 0xFF
        box.append(out ^ 0x63)
    return bytes(box)


SBOX = _make_sbox()


def _expand_key(key):
    """The 15 round keys of AES-256, each 16 bytes."""
    if len(key) != 32:
        raise ValueError("this kit uses AES-256 only: the key must be 32 bytes")
    words = [list(key[i:i + 4]) for i in range(0, 32, 4)]
    constant = 1
    for i in range(8, 60):
        word = list(words[-1])
        if i % 8 == 0:
            word = [SBOX[b] for b in word[1:] + word[:1]]
            word[0] ^= constant
            constant = _times2(constant)
        elif i % 8 == 4:
            word = [SBOX[b] for b in word]
        words.append([a ^ b for a, b in zip(words[i - 8], word)])
    return [bytes(sum(words[i:i + 4], [])) for i in range(0, 60, 4)]


def _encrypt_block(round_keys, block):
    """One AES block. The state is kept column by column, as in FIPS 197."""
    state = [a ^ b for a, b in zip(block, round_keys[0])]
    for number in range(1, 15):
        state = [SBOX[b] for b in state]
        # ShiftRows: row r of column c comes from column c + r.
        state = [state[(4 * (c + r) + r) % 16] for c in range(4) for r in range(4)]
        if number < 14:  # the last round has no MixColumns
            mixed = []
            for c in range(4):
                a = state[4 * c:4 * c + 4]
                total = a[0] ^ a[1] ^ a[2] ^ a[3]
                mixed += [a[r] ^ total ^ _times2(a[r] ^ a[(r + 1) % 4]) for r in range(4)]
            state = mixed
        state = [a ^ b for a, b in zip(state, round_keys[number])]
    return bytes(state)


def _xor(a, b):
    return bytes(x ^ y for x, y in zip(a, b))


def _multiply(x, y):
    """GHASH's multiplication. Blocks are read big-endian; the first bit is the coefficient of x^0."""
    z = 0
    for i in range(127, -1, -1):
        if (y >> i) & 1:
            z ^= x
        x = (x >> 1) ^ (0xE1 << 120) if x & 1 else x >> 1
    return z


def _pad(data):
    return data + bytes(-len(data) % 16)


def gcm_sealer(key):
    """Return a function seal(nonce, plaintext) for AES-256-GCM. The tag is at the end of its result."""
    round_keys = _expand_key(key)
    h = int.from_bytes(_encrypt_block(round_keys, bytes(16)), "big")

    def seal(nonce, plaintext):
        ciphertext = b""
        for start in range(0, len(plaintext), 16):
            counter = nonce + (start // 16 + 2).to_bytes(4, "big")
            ciphertext += _xor(plaintext[start:start + 16], _encrypt_block(round_keys, counter))
        hashed, y = _pad(ciphertext) + (8 * len(ciphertext)).to_bytes(16, "big"), 0
        for start in range(0, len(hashed), 16):
            y = _multiply(y ^ int.from_bytes(hashed[start:start + 16], "big"), h)
        mask = _encrypt_block(round_keys, nonce + (1).to_bytes(4, "big"))
        return ciphertext + _xor(y.to_bytes(16, "big"), mask)

    return seal


def _polyval(h, data):
    """POLYVAL over whole blocks, through GHASH as RFC 8452, Appendix A, describes it."""
    key = _multiply(int.from_bytes(h[::-1], "big"), 1 << 126)  # mulX_GHASH(ByteReverse(H))
    y = 0
    for start in range(0, len(data), 16):
        y = _multiply(y ^ int.from_bytes(data[start:start + 16][::-1], "big"), key)
    return y.to_bytes(16, "big")[::-1]


def gcm_siv_seal(key, nonce, plaintext):
    """AES-256-GCM-SIV, RFC 8452, section 4. The tag is at the end of the result."""
    round_keys = _expand_key(key)
    halves = [_encrypt_block(round_keys, i.to_bytes(4, "little") + nonce)[:8] for i in range(6)]
    auth_key, round_keys = b"".join(halves[:2]), _expand_key(b"".join(halves[2:]))

    lengths = bytes(8) + (8 * len(plaintext)).to_bytes(8, "little")
    tag = bytearray(_polyval(auth_key, _pad(plaintext) + lengths))
    for i in range(12):
        tag[i] ^= nonce[i]
    tag[15] &= 0x7F
    tag = _encrypt_block(round_keys, bytes(tag))

    first, rest = int.from_bytes(tag[:4], "little"), tag[4:15] + bytes([tag[15] | 0x80])
    ciphertext = b""
    for number, start in enumerate(range(0, len(plaintext), 16)):
        block = ((first + number) % 2**32).to_bytes(4, "little") + rest
        ciphertext += _xor(plaintext[start:start + 16], _encrypt_block(round_keys, block))
    return ciphertext + tag
