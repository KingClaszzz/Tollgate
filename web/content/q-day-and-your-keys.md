# Q-Day and your keys

*The Ledger Review · demo publication*

Every wallet on Ethereum, and on most chains built like it, is protected by an elliptic-curve signature. The private key signs; the public key checks. The scheme is safe because nobody can work backwards from a public key to the private key with any computer we have today.

Q-Day is the name for the day that stops being true. A large, error-corrected quantum computer running Shor's algorithm could recover a private key from its public key. Nobody can give a reliable date. Estimates have moved closer over the past two years, and the cost of being wrong is that every exposed key can be forged at once.

An address only exposes its public key after it has signed something. A wallet that has never sent a transaction is hidden behind a hash. A wallet that has sent even one is not. On an active chain, that is most of them.

The fix is a different kind of signature. In August 2024 NIST published FIPS 204, which standardizes ML-DSA, a signature scheme built on lattice problems that quantum computers are not known to speed up. ML-DSA keys and signatures are large: an ML-DSA-65 signature is 3,309 bytes, against 65 for ECDSA. Checking one inside an EVM contract costs a few million gas.

That cost decides where post-quantum signatures are worth using first: not on every coffee payment, but on records that must stay true for years. Ownership, licenses and contracts are the obvious candidates.
