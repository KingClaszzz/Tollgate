// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";
import {Tollgate} from "../src/Tollgate.sol";
import {TollgateWorks} from "../src/TollgateWorks.sol";

abstract contract Base is Test {
    bytes32 internal constant SEED = bytes32(uint256(0x5eed));
    bytes32 internal constant OTHER_SEED = bytes32(uint256(0xbad5eed));
    uint256 internal constant USD = 1e6;

    MockUSD8 internal usd;
    TollgateWorks internal works;
    Tollgate internal gate;
    address internal verifier;

    uint256 internal publisherKey = 0xA11CE;
    uint256 internal licenseeKey = 0xB0B;
    uint256 internal agentKey = 0xA6E7;
    address internal publisher;
    address internal licensee;
    address internal agent;
    address internal coauthor = makeAddr("coauthor");
    address internal relayer = makeAddr("relayer");

    function setUp() public virtual {
        publisher = vm.addr(publisherKey);
        licensee = vm.addr(licenseeKey);
        agent = vm.addr(agentKey);
        vm.warp(1_765_000_000);

        verifier = _deployVerifier();
        usd = new MockUSD8();
        works = new TollgateWorks(verifier);
        gate = new Tollgate(IERC20(address(usd)), works);
    }

    // ---------------------------------------------------------------- verifier

    /// @dev Deploys the pinned eth-act/ml-dsa-fv v3 runtime bytecode with a 10-byte constructor.
    function _deployVerifier() internal returns (address v) {
        bytes memory runtime = vm.parseBytes(string.concat("0x", vm.trim(vm.readFile("verifier/mldsa65-v3.hex"))));
        bytes memory init = abi.encodePacked(
            hex"61", uint16(runtime.length), hex"80600a3d393df3", runtime
        );
        assembly {
            v := create(0, add(init, 0x20), mload(init))
        }
        require(v != address(0) && v.code.length == runtime.length, "verifier deploy failed");
    }

    function _pqPublicKey(bytes32 seed) internal returns (bytes memory) {
        string[] memory cmd = new string[](4);
        cmd[0] = "node";
        cmd[1] = "test/ffi/pq.mjs";
        cmd[2] = "pk";
        cmd[3] = vm.toString(seed);
        return vm.ffi(cmd);
    }

    function _pqSign(bytes32 seed, bytes32 message) internal returns (bytes memory) {
        string[] memory cmd = new string[](5);
        cmd[0] = "node";
        cmd[1] = "test/ffi/pq.mjs";
        cmd[2] = "sign";
        cmd[3] = vm.toString(seed);
        cmd[4] = vm.toString(message);
        return vm.ffi(cmd);
    }

    // ---------------------------------------------------------------- works

    function _terms(uint96 readPrice, uint96 trainPrice) internal pure returns (TollgateWorks.Terms memory t) {
        t.contentHash = keccak256("The day the keys broke");
        t.price = [readPrice, uint96(0), trainPrice];
        t.duration = [uint32(30 days), uint32(0), uint32(0)];
        t.uri = "https://ledger.example/q-day";
    }

    function _termsWithSplit(uint96 readPrice, uint96 trainPrice, uint16 coauthorBps)
        internal
        view
        returns (TollgateWorks.Terms memory t)
    {
        t = _terms(readPrice, trainPrice);
        t.splits = new TollgateWorks.Split[](1);
        t.splits[0] = TollgateWorks.Split({recipient: coauthor, bps: coauthorBps});
    }

    function _register(TollgateWorks.Terms memory t) internal returns (uint256 id) {
        vm.prank(publisher);
        id = works.register(t);
    }

    // ---------------------------------------------------------------- licensee

    function _fund(address who, uint256 amount) internal {
        usd.mint(who, amount);
        vm.startPrank(who);
        usd.approve(address(gate), amount);
        gate.deposit(amount);
        vm.stopPrank();
    }

    function _limits() internal view returns (Tollgate.Limits memory) {
        return Tollgate.Limits({
            maxPrice: uint96(1 * USD),
            dailyCap: uint96(3 * USD),
            totalCap: uint96(10 * USD),
            expiresAt: uint64(block.timestamp + 7 days),
            scopes: 1 // READ only
        });
    }

    function _grant(Tollgate.Limits memory l) internal {
        vm.prank(licensee);
        gate.grantSession(agent, l);
    }

    function _request(uint256 workId, uint8 scope, uint96 maxPrice, bytes32 requestId)
        internal
        view
        returns (Tollgate.LicenseRequest memory r)
    {
        r = Tollgate.LicenseRequest({
            licensee: licensee,
            agent: agent,
            workId: workId,
            scope: scope,
            maxPrice: maxPrice,
            termsHash: works.termsHash(workId),
            requestId: requestId,
            deadline: uint64(block.timestamp + 5 minutes)
        });
    }

    function _sign(uint256 key, Tollgate.LicenseRequest memory r) internal view returns (bytes memory) {
        (uint8 v, bytes32 rr, bytes32 s) = vm.sign(key, gate.requestDigest(r));
        return abi.encodePacked(rr, s, v);
    }
}
