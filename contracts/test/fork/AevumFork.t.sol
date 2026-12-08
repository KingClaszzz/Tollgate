// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Base} from "../Base.sol";
import {Signing} from "../Signing.sol";
import {Tollgate} from "../../src/Tollgate.sol";
import {TollgateWorks} from "../../src/TollgateWorks.sol";

interface ITUSD8 is IERC20 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// @notice The whole flow against the REAL tUSD8 on a local fork of Aevum testnet.
///         `deal` writes balances into the fork only.
///         Run: forge test --match-path 'test/fork/*' --fork-url aevum
contract AevumForkTest is Base {
    ITUSD8 constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    uint96 constant PRICE = 20_000; // 0.02 tUSD8

    function setUp() public override {
        publisher = vm.addr(publisherKey);
        licensee = vm.addr(licenseeKey);
        agent = vm.addr(agentKey);
        verifier = _deployVerifier();
        works = new TollgateWorks(verifier);
        gate = new Tollgate(TUSD8, works);
    }

    function test_ChainIsAevum() public view {
        assertEq(block.chainid, 44005, "run with --fork-url aevum");
    }

    function test_AgentLicenseWithRealTusd8() public {
        uint256 id = _register(_termsWithSplit(PRICE, 0, 2_000));
        deal(address(TUSD8), licensee, 1e6);
        vm.startPrank(licensee);
        TUSD8.approve(address(gate), 1e6);
        gate.deposit(1e6);
        gate.grantSession(agent, _limits());
        vm.stopPrank();

        Tollgate.LicenseRequest memory r = _request(id, 0, PRICE, "fork-1");
        bytes memory sig = _sign(agentKey, r);
        vm.prank(relayer);
        gate.license(r, sig);

        assertTrue(gate.isLicensed(licensee, id, 0));
        assertEq(TUSD8.balanceOf(coauthor), PRICE * 2 / 10);
        assertEq(TUSD8.balanceOf(publisher), PRICE * 8 / 10);
    }

    function test_GaslessDepositAndDirectLicenseWithRealTusd8() public {
        uint256 id = _register(_terms(PRICE, 0));
        deal(address(TUSD8), licensee, 1e6);

        Signing.Auth memory a = Signing.Auth(licensee, address(gate), 5e5, 0, block.timestamp + 1 hours, "dep-1");
        (uint8 v, bytes32 rr, bytes32 s) = Signing.signReceive(vm, licenseeKey, TUSD8.DOMAIN_SEPARATOR(), a);
        vm.prank(relayer);
        gate.depositWithAuthorization(licensee, 5e5, 0, a.validBefore, "dep-1", v, rr, s);
        assertEq(gate.balanceOf(licensee), 5e5);

        bytes32 th = works.termsHash(id);
        a = Signing.Auth(
            licensee, address(gate), PRICE, 0, block.timestamp + 1 hours, gate.directNonce(id, 0, th, "d-1", licensee)
        );
        (v, rr, s) = Signing.signReceive(vm, licenseeKey, TUSD8.DOMAIN_SEPARATOR(), a);
        vm.prank(relayer);
        gate.licenseWithAuthorization(id, 0, th, "d-1", licensee, Tollgate.Authorization(0, a.validBefore, v, rr, s));

        assertTrue(gate.isLicensed(licensee, id, 0));
        assertEq(TUSD8.balanceOf(publisher), PRICE);
        assertEq(TUSD8.balanceOf(licensee), 1e6 - 5e5 - PRICE);
    }
}
