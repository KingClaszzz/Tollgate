# Harvest now, forge later

*The Ledger Review · demo publication*

Security people talk about "harvest now, decrypt later": record encrypted traffic today, read it once quantum computers arrive. Signatures have a version of the same problem, and it is less discussed.

A signature is a claim that holds for as long as the key behind it stays secret. A payment that settled in 2026 does not care what happens to the payer's key in 2032. The money has moved and the chain has moved on.

A license is different. If a publisher signs terms that say a work may be read for thirty days at a stated price, or that a co-author receives twenty percent, that record is meant to be relied on for years. The day the publisher's elliptic-curve key can be derived from its public key, anyone can produce a new set of terms that looks exactly as valid as the real one.

So the question to ask of any long-lived record is simple: what key would have to be broken to rewrite it, and when might that become possible? If the answer is "an ECDSA key that has already signed in public", the record has an expiry date nobody chose.

The practical response is not to move everything to post-quantum signatures overnight. It is to put the slow, expensive, quantum-resistant signature on the few actions that decide ownership and terms, and to keep fast classical signatures for everything else.
