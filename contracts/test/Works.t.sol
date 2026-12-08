// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Base} from "./Base.sol";
import {TollgateWorks} from "../src/TollgateWorks.sol";

contract WorksTest is Base {
    uint256 internal id;
    bytes internal pk;

    function setUp() public override {
        super.setUp();
        id = _register(_termsWithSplit(uint96(USD / 50), uint96(5 * USD), 2_000));
        pk = _pqPublicKey(SEED);
    }

    // ---------------------------------------------------------------- registration

    function test_Register() public view {
        assertEq(works.ownerOf(id), publisher);
        TollgateWorks.Work memory w = works.workOf(id);
        assertEq(w.version, 1);
        assertEq(w.price[0], USD / 50);
        assertEq(w.duration[0], 30 days);
        assertEq(works.splitsOf(id).length, 1);
        (uint96 price,, bytes32 h, address owner, bool paused) = works.quote(id, 0);
        assertEq(price, USD / 50);
        assertEq(h, works.termsHash(id));
        assertEq(owner, publisher);
        assertFalse(paused);
    }

    function test_RevertWhen_SplitsTooLarge() public {
        TollgateWorks.Terms memory t = _termsWithSplit(1, 0, 10_001);
        vm.expectRevert(TollgateWorks.BadSplits.selector);
        _register(t);
    }

    function test_RevertWhen_TooManySplits() public {
        TollgateWorks.Terms memory t = _terms(1, 0);
        t.splits = new TollgateWorks.Split[](5);
        for (uint256 i; i < 5; ++i) {
            t.splits[i] = TollgateWorks.Split(address(uint160(i + 1)), 100);
        }
        vm.expectRevert(TollgateWorks.BadSplits.selector);
        _register(t);
    }

    function test_RevertWhen_NothingOffered() public {
        TollgateWorks.Terms memory t = _terms(0, 0);
        t.duration[0] = 0;
        vm.expectRevert(TollgateWorks.BadScopeConfig.selector);
        _register(t);
    }

    function test_RevertWhen_DurationOnUnofferedScope() public {
        TollgateWorks.Terms memory t = _terms(1, 0);
        t.duration[2] = 1 days;
        vm.expectRevert(TollgateWorks.BadScopeConfig.selector);
        _register(t);
    }

    // ---------------------------------------------------------------- unsealed

    function test_UpdateTermsChangesHash() public {
        bytes32 before = works.termsHash(id);
        vm.prank(publisher);
        works.updateTerms(id, _terms(uint96(USD / 10), 0));
        assertTrue(works.termsHash(id) != before);
        assertEq(works.workOf(id).version, 2);
        assertEq(works.splitsOf(id).length, 0);
    }

    function test_RevertWhen_StrangerUpdates() public {
        vm.expectRevert(TollgateWorks.NotOwner.selector);
        works.updateTerms(id, _terms(1, 0));
    }

    function test_UnsealedTransfersNormally() public {
        vm.prank(publisher);
        works.transferFrom(publisher, coauthor, id);
        assertEq(works.ownerOf(id), coauthor);
    }

    // ---------------------------------------------------------------- sealing

    function _seal() internal {
        bytes memory sig = _pqSign(SEED, works.sealDigest(id, keccak256(pk)));
        vm.prank(publisher);
        works.seal(id, pk, sig);
    }

    function test_Seal() public {
        _seal();
        assertTrue(works.isSealed(id));
        assertEq(works.workOf(id).pqKeyHash, keccak256(pk));
    }

    function test_RevertWhen_SealWithWrongKeySignature() public {
        bytes memory sig = _pqSign(OTHER_SEED, works.sealDigest(id, keccak256(pk)));
        vm.prank(publisher);
        vm.expectRevert(TollgateWorks.BadPqSignature.selector);
        works.seal(id, pk, sig);
    }

    function test_RevertWhen_SealTwice() public {
        _seal();
        bytes memory sig = _pqSign(SEED, works.sealDigest(id, keccak256(pk)));
        vm.prank(publisher);
        vm.expectRevert(TollgateWorks.AlreadySealed.selector);
        works.seal(id, pk, sig);
    }

    /// The point of sealing: the owner's ECDSA key alone can no longer change terms.
    function test_RevertWhen_EcdsaOnlyUpdatesSealedTerms() public {
        _seal();
        vm.prank(publisher);
        vm.expectRevert(TollgateWorks.WorkIsSealed.selector);
        works.updateTerms(id, _terms(uint96(100 * USD), 0));
    }

    function test_RevertWhen_EcdsaOnlyTransfersSealedWork() public {
        _seal();
        vm.prank(publisher);
        vm.expectRevert(TollgateWorks.WorkIsSealed.selector);
        works.transferFrom(publisher, relayer, id);
    }

    function test_SealedUpdateWithPqSignature() public {
        _seal();
        TollgateWorks.Terms memory t = _terms(uint96(USD / 20), 0);
        bytes32 newHash = works.previewTermsHash(id, t);
        bytes memory sig = _pqSign(SEED, works.updateDigest(id, newHash));
        vm.prank(relayer); // anyone may submit; the PQ signature is the authority
        works.updateTermsSealed(id, t, pk, sig);
        assertEq(works.termsHash(id), newHash);
        assertEq(works.workOf(id).price[0], USD / 20);
    }

    function test_RevertWhen_SealedUpdateSignatureReplayed() public {
        _seal();
        TollgateWorks.Terms memory t = _terms(uint96(USD / 20), 0);
        bytes memory sig = _pqSign(SEED, works.updateDigest(id, works.previewTermsHash(id, t)));
        works.updateTermsSealed(id, t, pk, sig);
        vm.expectRevert(TollgateWorks.BadPqSignature.selector);
        works.updateTermsSealed(id, t, pk, sig);
    }

    function test_RevertWhen_SealedUpdateSignedForOtherTerms() public {
        _seal();
        TollgateWorks.Terms memory signed = _terms(uint96(USD / 20), 0);
        TollgateWorks.Terms memory sent = _terms(uint96(100 * USD), 0);
        bytes memory sig = _pqSign(SEED, works.updateDigest(id, works.previewTermsHash(id, signed)));
        vm.expectRevert(TollgateWorks.BadPqSignature.selector);
        works.updateTermsSealed(id, sent, pk, sig);
    }

    function test_RevertWhen_SealedUpdateWithOtherKey() public {
        _seal();
        TollgateWorks.Terms memory t = _terms(1, 0);
        bytes memory otherPk = _pqPublicKey(OTHER_SEED);
        bytes memory sig = _pqSign(OTHER_SEED, works.updateDigest(id, works.previewTermsHash(id, t)));
        vm.expectRevert(TollgateWorks.BadPqKey.selector);
        works.updateTermsSealed(id, t, otherPk, sig);
    }

    /// Rescue: the publisher's ECDSA key is stolen. The thief pauses the work; the publisher moves it
    /// to a fresh wallet with the ML-DSA key alone, and the thief's signature can't be replayed.
    function test_RescueSealedWorkWithPqKey() public {
        _seal();
        address fresh = makeAddr("fresh");
        vm.prank(publisher); // the thief, holding the publisher's ECDSA key
        works.setPaused(id, true);

        bytes32 newKeyHash = keccak256(_pqPublicKey(OTHER_SEED));
        bytes memory sig = _pqSign(SEED, works.transferDigest(id, fresh, newKeyHash));
        vm.prank(fresh);
        works.transferSealed(id, fresh, newKeyHash, pk, sig);

        assertEq(works.ownerOf(id), fresh);
        assertFalse(works.workOf(id).paused);
        assertEq(works.workOf(id).pqKeyHash, newKeyHash);

        vm.expectRevert(TollgateWorks.BadPqKey.selector); // old key no longer controls the work
        works.transferSealed(id, fresh, newKeyHash, pk, sig);
    }

    function test_RevertWhen_TransferSignedForOtherReceiver() public {
        _seal();
        bytes memory sig = _pqSign(SEED, works.transferDigest(id, coauthor, bytes32(0)));
        vm.expectRevert(TollgateWorks.BadPqSignature.selector);
        works.transferSealed(id, relayer, bytes32(0), pk, sig);
    }

    function test_SealDigestBindsChainAndContract() public {
        bytes32 d = works.sealDigest(id, keccak256(pk));
        vm.chainId(1);
        assertTrue(works.sealDigest(id, keccak256(pk)) != d);
        TollgateWorks other = new TollgateWorks(verifier);
        vm.prank(publisher);
        uint256 otherId = other.register(_termsWithSplit(uint96(USD / 50), uint96(5 * USD), 2_000));
        assertEq(otherId, id);
        assertTrue(other.sealDigest(otherId, keccak256(pk)) != works.sealDigest(id, keccak256(pk)));
    }
}
