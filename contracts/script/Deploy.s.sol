// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Tollgate} from "../src/Tollgate.sol";
import {TollgateWorks} from "../src/TollgateWorks.sol";

/// forge script script/Deploy.s.sol --rpc-url aevum --broadcast --legacy
/// Env: DEPLOYER_KEY, TOKEN (defaults to tUSD8 on Aevum), PQ_VERIFIER (optional, reuse an existing one).
contract Deploy is Script {
    address constant TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    bytes32 constant VERIFIER_SHA256 = 0x20b7b62dbeccab0b5255fb8202c37233611b10aeb7bb9dd4010d2f2817ee291a;

    function run() external {
        address token = vm.envOr("TOKEN", TUSD8);
        address verifier = vm.envOr("PQ_VERIFIER", address(0));

        vm.startBroadcast(vm.envUint("DEPLOYER_KEY"));
        if (verifier == address(0)) verifier = _deployVerifier();
        TollgateWorks works = new TollgateWorks(verifier);
        Tollgate gate = new Tollgate(IERC20(token), works);
        vm.stopBroadcast();

        require(sha256(verifier.code) == VERIFIER_SHA256, "verifier bytecode mismatch");
        console.log("verifier", verifier);
        console.log("works   ", address(works));
        console.log("tollgate", address(gate));
    }

    function _deployVerifier() internal returns (address v) {
        bytes memory runtime = vm.parseBytes(string.concat("0x", vm.trim(vm.readFile("verifier/mldsa65-v3.hex"))));
        // PUSH2 len, DUP1, PUSH1 0x0a, RETURNDATASIZE, CODECOPY, RETURNDATASIZE, RETURN
        bytes memory init = abi.encodePacked(hex"61", uint16(runtime.length), hex"80600a3d393df3", runtime);
        assembly {
            v := create(0, add(init, 0x20), mload(init))
        }
        require(v != address(0), "verifier deploy failed");
    }
}
