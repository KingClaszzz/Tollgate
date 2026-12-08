// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.sol";

/// @notice The ML-DSA-65 verifier (eth-act/ml-dsa-fv v3) under Shanghai rules: pinned bytes,
///         upstream test vectors, and signatures from our own signer (noble post-quantum).
contract VerifierTest is Base {
    function test_PinnedBytecode() public view {
        assertEq(verifier.code.length, 23422);
        assertEq(sha256(verifier.code), 0x20b7b62dbeccab0b5255fb8202c37233611b10aeb7bb9dd4010d2f2817ee291a);
    }

    function test_UpstreamVectors() public {
        string memory path = "verifier/vectors-mldsa65.txt";
        uint256 valid;
        uint256 invalid;
        while (true) {
            string memory row = vm.readLine(path);
            if (bytes(row).length == 0) break;
            string[] memory fields = vm.split(row, " ");
            bytes memory input =
                bytes(fields[0]).length < 2 ? bytes("") : vm.parseBytes(string.concat("0x", fields[0]));
            bool expected = keccak256(bytes(fields[1])) == keccak256("1");
            assertEq(_accepts(input), expected, row);
            expected ? ++valid : ++invalid;
        }
        assertEq(valid, 15);
        assertEq(invalid, 42);
    }

    function test_OurSignerVerifies() public {
        bytes memory pk = _pqPublicKey(SEED);
        bytes32 message = keccak256("seal work 1");
        bytes memory sig = _pqSign(SEED, message);
        assertEq(pk.length, 1952);
        assertEq(sig.length, 3309);

        assertTrue(_accepts(abi.encodePacked(pk, sig, message)));
        assertFalse(_accepts(abi.encodePacked(pk, sig, keccak256("seal work 2"))));
        assertFalse(_accepts(abi.encodePacked(_pqPublicKey(OTHER_SEED), sig, message)));
        sig[200] ^= 0x01;
        assertFalse(_accepts(abi.encodePacked(pk, sig, message)));
    }

    function test_GasOfOneVerification() public {
        bytes32 message = bytes32(uint256(1));
        bytes memory input = abi.encodePacked(_pqPublicKey(SEED), _pqSign(SEED, message), message);
        uint256 before = gasleft();
        (bool ok,) = verifier.staticcall(input);
        emit log_named_uint("ML-DSA-65 verify gas", before - gasleft());
        assertTrue(ok);
    }

    function _accepts(bytes memory input) private view returns (bool) {
        (bool ok, bytes memory out) = verifier.staticcall(input);
        return ok && out.length == 32 && abi.decode(out, (uint256)) == 1;
    }
}
