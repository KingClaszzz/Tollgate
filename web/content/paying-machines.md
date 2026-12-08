# Paying machines

*The Ledger Review · demo publication*

HTTP has had a status code for payment since 1997. Code 402, "Payment Required", was reserved for future use and then left alone for a quarter of a century, because there was no way for a program to pay another program a fraction of a cent.

Stablecoins on cheap, fast chains changed that. A server can now answer a request with 402 and a machine-readable quote: this resource, this price, this token, pay this contract. The client signs a payment, sends the request again with the signature attached, and gets the resource. The x402 convention describes exactly this exchange.

For AI agents this matters more than it does for people. An agent that reads the web on someone's behalf makes hundreds of requests. It cannot fill in a card form, and it should not hold an open-ended wallet. What it needs is a budget: a ceiling per purchase, a ceiling per day, a list of what it may buy, and an owner who can switch it off.

The hard part is not moving the money. It is deciding what the money buys. Paying per request is metering. Paying once for the right to read a work for a month, and being able to prove it later, is licensing. Publishers and the companies that build models both need the second.
