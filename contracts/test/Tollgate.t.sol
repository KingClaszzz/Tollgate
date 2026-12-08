// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.sol";
import {Signing} from "./Signing.sol";
import {MockUSD8} from "./mocks/MockUSD8.sol";
import {Tollgate} from "../src/Tollgate.sol";
import {TollgateWorks} from "../src/TollgateWorks.sol";

contract TollgateTest is Base {
    uint96 internal constant READ_PRICE = uint96(USD / 50); // 0.02 tUSD8
    uint96 internal constant TRAIN_PRICE = uint96(5 * USD / 10); // 0.5 tUSD8
    uint256 internal id;

    function setUp() public override {
        super.setUp();
        id = _register(_termsWithSplit(READ_PRICE, TRAIN_PRICE, 2_000)); // co-author gets 20%
        _fund(licensee, 5 * USD);
        _grant(_limits());
    }

    function _grantLong() internal {
        Tollgate.Limits memory l = _limits();
        l.expiresAt = uint64(block.timestamp + 90 days);
        _grant(l);
    }

    function _license(Tollgate.LicenseRequest memory r) internal returns (uint64) {
        bytes memory sig = _sign(agentKey, r);
        vm.prank(relayer);
        return gate.license(r, sig);
    }

    function _expect(bytes4 err, Tollgate.LicenseRequest memory r) internal {
        bytes memory sig = _sign(agentKey, r);
        vm.prank(relayer);
        vm.expectRevert(err);
        gate.license(r, sig);
    }

    // ---------------------------------------------------------------- happy path

    function test_LicenseRead() public {
        uint64 exp = _license(_request(id, 0, READ_PRICE, "r1"));
        assertEq(exp, block.timestamp + 30 days);
        assertTrue(gate.isLicensed(licensee, id, 0));
        assertFalse(gate.isLicensed(licensee, id, 2));
        assertEq(gate.balanceOf(licensee), 5 * USD - READ_PRICE);
        assertEq(usd.balanceOf(coauthor), READ_PRICE * 2 / 10);
        assertEq(usd.balanceOf(publisher), READ_PRICE * 8 / 10);
        assertEq(usd.balanceOf(address(gate)), 5 * USD - READ_PRICE);
        Tollgate.Session memory s = gate.sessionOf(licensee, agent);
        assertEq(s.spentToday, READ_PRICE);
        assertEq(s.spentTotal, READ_PRICE);
    }

    function test_EmitsLicensed() public {
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        vm.expectEmit(address(gate));
        emit Tollgate.Licensed(
            licensee, id, agent, 0, READ_PRICE, uint64(block.timestamp + 30 days), r.termsHash, "r1"
        );
        _license(r);
    }

    function test_RenewAfterExpiry() public {
        _grantLong();
        _license(_request(id, 0, READ_PRICE, "r1"));
        vm.warp(block.timestamp + 30 days);
        assertFalse(gate.isLicensed(licensee, id, 0));
        _license(_request(id, 0, READ_PRICE, "r2"));
        assertTrue(gate.isLicensed(licensee, id, 0));
    }

    function test_PerpetualTrainLicense() public {
        Tollgate.Limits memory l = _limits();
        l.scopes = 5; // READ + TRAIN
        _grant(l);
        uint64 exp = _license(_request(id, 2, TRAIN_PRICE, "t1"));
        assertEq(exp, type(uint64).max);
        vm.warp(block.timestamp + 3650 days);
        assertTrue(gate.isLicensed(licensee, id, 2));
    }

    function test_PriceBelowMaxChargesActualPrice() public {
        _license(_request(id, 0, uint96(USD), "r1"));
        assertEq(gate.balanceOf(licensee), 5 * USD - READ_PRICE);
    }

    // ---------------------------------------------------------------- refusals (one per threat)

    /// T1: a prompt-injected agent tries to buy a TRAIN license its session doesn't allow.
    function test_RevertWhen_ScopeNotInSession() public {
        _expect(Tollgate.ScopeNotAllowed.selector, _request(id, 2, TRAIN_PRICE, "t1"));
    }

    function test_RevertWhen_PriceAboveSessionMax() public {
        Tollgate.Limits memory l = _limits();
        l.maxPrice = READ_PRICE - 1;
        l.dailyCap = READ_PRICE;
        _grant(l);
        _expect(Tollgate.PriceAboveSessionMax.selector, _request(id, 0, READ_PRICE, "r1"));
    }

    /// T2: the agent is lured to a work from a publisher the licensee never allowed.
    function test_RevertWhen_PublisherNotAllowed() public {
        address[] memory none = new address[](0);
        vm.prank(licensee);
        gate.setAllowlist(true, none, true);
        _expect(Tollgate.PublisherNotAllowed.selector, _request(id, 0, READ_PRICE, "r1"));

        address[] memory pubs = new address[](1);
        pubs[0] = publisher;
        vm.prank(licensee);
        gate.setAllowlist(true, pubs, true);
        _license(_request(id, 0, READ_PRICE, "r1"));
    }

    function test_RevertWhen_DailyCapExceeded() public {
        Tollgate.Limits memory l = _limits();
        l.maxPrice = READ_PRICE;
        l.dailyCap = READ_PRICE;
        _grant(l);
        uint256 id2 = _register(_terms(READ_PRICE, 0));
        _license(_request(id, 0, READ_PRICE, "r1"));
        _expect(Tollgate.DailyCapExceeded.selector, _request(id2, 0, READ_PRICE, "r2"));
        vm.warp(block.timestamp + 1 days);
        _license(_request(id2, 0, READ_PRICE, "r3"));
    }

    function test_RevertWhen_TotalCapExceeded() public {
        Tollgate.Limits memory l = _limits();
        l.maxPrice = READ_PRICE;
        l.dailyCap = READ_PRICE;
        l.totalCap = READ_PRICE;
        _grant(l);
        uint256 id2 = _register(_terms(READ_PRICE, 0));
        _license(_request(id, 0, READ_PRICE, "r1"));
        vm.warp(block.timestamp + 1 days);
        _expect(Tollgate.TotalCapExceeded.selector, _request(id2, 0, READ_PRICE, "r2"));
    }

    /// T3: a stolen session key stops working the moment it is revoked, or the licensee pauses.
    function test_RevertWhen_SessionRevoked() public {
        vm.prank(licensee);
        gate.revokeSession(agent);
        _expect(Tollgate.NoSession.selector, _request(id, 0, READ_PRICE, "r1"));
    }

    function test_RevertWhen_LicenseePaused() public {
        vm.prank(licensee);
        gate.setPaused(true);
        _expect(Tollgate.LicenseePausedErr.selector, _request(id, 0, READ_PRICE, "r1"));
        assertFalse(gate.isSessionActive(licensee, agent));
    }

    function test_RevertWhen_SessionExpired() public {
        vm.warp(block.timestamp + 8 days);
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        _expect(Tollgate.SessionExpired.selector, r);
    }

    function test_RevertWhen_SignedByOtherKey() public {
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        bytes memory sig = _sign(0xBAD, r);
        vm.expectRevert(Tollgate.BadSignature.selector);
        gate.license(r, sig);
    }

    /// T4: the publisher changes the price between the quote and settlement.
    function test_RevertWhen_TermsChangedAfterQuote() public {
        Tollgate.LicenseRequest memory r = _request(id, 0, uint96(USD), "r1");
        vm.prank(publisher);
        works.updateTerms(id, _terms(uint96(USD / 2), 0));
        _expect(Tollgate.TermsChanged.selector, r);
    }

    function test_RevertWhen_PriceAboveSignedMax() public {
        _expect(Tollgate.PriceAboveMax.selector, _request(id, 0, READ_PRICE - 1, "r1"));
    }

    /// T5: a relayer replays or edits a signed request.
    function test_RevertWhen_RequestReplayed() public {
        _grantLong();
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        bytes memory sig = _sign(agentKey, r);
        gate.license(r, sig);
        vm.warp(block.timestamp + 31 days); // even after the license lapses
        r.deadline = uint64(block.timestamp + 1);
        sig = _sign(agentKey, r);
        vm.expectRevert(Tollgate.RequestUsed.selector);
        gate.license(r, sig);
    }

    function test_RevertWhen_RequestEdited() public {
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        bytes memory sig = _sign(agentKey, r);
        r.maxPrice = uint96(USD);
        vm.expectRevert(Tollgate.BadSignature.selector);
        gate.license(r, sig);
    }

    function test_RevertWhen_DeadlinePassed() public {
        Tollgate.LicenseRequest memory r = _request(id, 0, READ_PRICE, "r1");
        bytes memory sig = _sign(agentKey, r);
        vm.warp(r.deadline + 1);
        vm.expectRevert(Tollgate.Expired.selector);
        gate.license(r, sig);
    }

    /// T11: never pay twice for a right already held.
    function test_RevertWhen_AlreadyLicensed() public {
        _license(_request(id, 0, READ_PRICE, "r1"));
        _expect(Tollgate.AlreadyLicensed.selector, _request(id, 0, READ_PRICE, "r2"));
    }

    function test_RevertWhen_WorkPaused() public {
        vm.prank(publisher);
        works.setPaused(id, true);
        _expect(Tollgate.WorkPaused.selector, _request(id, 0, READ_PRICE, "r1"));
    }

    function test_RevertWhen_ScopeNotOffered() public {
        Tollgate.Limits memory l = _limits();
        l.scopes = 7;
        _grant(l);
        _expect(Tollgate.ScopeNotOffered.selector, _request(id, 1, READ_PRICE, "q1"));
    }

    function test_RevertWhen_InsufficientBalance() public {
        vm.prank(licensee);
        gate.withdraw(5 * USD);
        _expect(Tollgate.InsufficientBalance.selector, _request(id, 0, READ_PRICE, "r1"));
    }

    // ---------------------------------------------------------------- funding and controls

    function test_WithdrawReturnsFunds() public {
        vm.prank(licensee);
        gate.withdraw(2 * USD);
        assertEq(usd.balanceOf(licensee), 2 * USD);
        assertEq(gate.balanceOf(licensee), 3 * USD);
    }

    function test_RevertWhen_WithdrawTooMuch() public {
        vm.prank(licensee);
        vm.expectRevert(Tollgate.InsufficientBalance.selector);
        gate.withdraw(6 * USD);
    }

    function test_AgentCannotWithdrawLicenseeFunds() public {
        vm.prank(agent);
        vm.expectRevert(Tollgate.InsufficientBalance.selector);
        gate.withdraw(1);
    }

    function test_DepositWithAuthorization() public {
        address payer = vm.addr(0xC0FFEE);
        usd.mint(payer, USD);
        Signing.Auth memory a = Signing.Auth(payer, address(gate), USD, 0, block.timestamp + 1 hours, "n1");
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, 0xC0FFEE, usd.DOMAIN_SEPARATOR(), a);
        vm.prank(relayer);
        gate.depositWithAuthorization(payer, USD, 0, a.validBefore, "n1", v, r, s);
        assertEq(gate.balanceOf(payer), USD);
        assertEq(gate.balanceOf(relayer), 0);
    }

    function test_RevertWhen_BadLimits() public {
        Tollgate.Limits memory l = _limits();
        l.dailyCap = l.maxPrice - 1;
        vm.prank(licensee);
        vm.expectRevert(Tollgate.BadLimits.selector);
        gate.grantSession(agent, l);

        l = _limits();
        l.expiresAt = uint64(block.timestamp);
        vm.prank(licensee);
        vm.expectRevert(Tollgate.BadLimits.selector);
        gate.grantSession(agent, l);

        l = _limits();
        l.scopes = 8;
        vm.prank(licensee);
        vm.expectRevert(Tollgate.BadLimits.selector);
        gate.grantSession(agent, l);
    }

    function test_RegrantResetsCounters() public {
        _license(_request(id, 0, READ_PRICE, "r1"));
        _grant(_limits());
        assertEq(gate.sessionOf(licensee, agent).spentTotal, 0);
    }

    // ---------------------------------------------------------------- direct path (EIP-3009)

    function _direct(address from, uint256 key, bytes32 requestId, uint256 value)
        internal
        view
        returns (Tollgate.Authorization memory auth)
    {
        bytes32 th = works.termsHash(id);
        Signing.Auth memory a = Signing.Auth(
            from, address(gate), value, 0, block.timestamp + 1 hours, gate.directNonce(id, 0, th, requestId, from)
        );
        (uint8 v, bytes32 r, bytes32 s) = Signing.signReceive(vm, key, usd.DOMAIN_SEPARATOR(), a);
        auth = Tollgate.Authorization(0, a.validBefore, v, r, s);
    }

    function test_DirectLicense() public {
        address reader = vm.addr(0xD1);
        usd.mint(reader, USD);
        Tollgate.Authorization memory auth = _direct(reader, 0xD1, "d1", READ_PRICE);
        bytes32 th = works.termsHash(id);
        vm.prank(relayer);
        gate.licenseWithAuthorization(id, 0, th, "d1", reader, auth);
        assertTrue(gate.isLicensed(reader, id, 0));
        assertEq(usd.balanceOf(reader), USD - READ_PRICE);
        assertEq(usd.balanceOf(publisher), READ_PRICE * 8 / 10);
    }

    function test_RevertWhen_DirectSignatureUsedForOtherWork() public {
        address reader = vm.addr(0xD1);
        usd.mint(reader, USD);
        uint256 id2 = _register(_terms(READ_PRICE, 0));
        Tollgate.Authorization memory auth = _direct(reader, 0xD1, "d1", READ_PRICE); // signed for `id`
        bytes32 th2 = works.termsHash(id2);
        vm.expectRevert(MockUSD8.InvalidSignature.selector);
        gate.licenseWithAuthorization(id2, 0, th2, "d1", reader, auth);
    }

    // ---------------------------------------------------------------- fuzz

    /// Splits never pay more or less than the price, whatever the shares.
    function testFuzz_PayoutsSumToPrice(uint96 price, uint16 a, uint16 b) public {
        price = uint96(bound(price, 1, USD));
        a = uint16(bound(a, 1, 5_000));
        b = uint16(bound(b, 1, 5_000));
        TollgateWorks.Terms memory t = _terms(price, 0);
        t.splits = new TollgateWorks.Split[](2);
        t.splits[0] = TollgateWorks.Split(coauthor, a);
        t.splits[1] = TollgateWorks.Split(relayer, b);
        uint256 w = _register(t);
        uint256 before = usd.balanceOf(publisher) + usd.balanceOf(coauthor) + usd.balanceOf(relayer);
        _license(_request(w, 0, price, "f1"));
        uint256 afterBal = usd.balanceOf(publisher) + usd.balanceOf(coauthor) + usd.balanceOf(relayer);
        assertEq(afterBal - before, price);
        assertEq(gate.balanceOf(licensee), 5 * USD - price);
    }

    /// Whatever an agent tries, total spend never passes the daily cap within a day.
    function testFuzz_DailyCapHolds(uint8 attempts, uint96 price) public {
        price = uint96(bound(price, 1, USD));
        attempts = uint8(bound(attempts, 1, 40));
        Tollgate.Limits memory l = _limits();
        l.maxPrice = uint96(USD);
        l.dailyCap = uint96(USD);
        _grant(l);
        for (uint256 i; i < attempts; ++i) {
            uint256 w = _register(_terms(price, 0));
            Tollgate.LicenseRequest memory r = _request(w, 0, price, bytes32(i + 1));
            bytes memory sig = _sign(agentKey, r);
            try gate.license(r, sig) {} catch {}
        }
        assertLe(gate.sessionOf(licensee, agent).spentToday, USD);
        assertEq(5 * USD - gate.balanceOf(licensee), gate.sessionOf(licensee, agent).spentToday);
    }
}

