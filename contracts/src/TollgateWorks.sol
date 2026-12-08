// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";

/// @title TollgateWorks
/// @notice Each work is an NFT. Its owner collects the work's license revenue, under terms
///         (prices, durations, splits) that every license records by hash.
/// @dev A work can be sealed with an ML-DSA-65 (FIPS 204) key. After that, changing its terms or
///      moving it needs a post-quantum signature checked on-chain. The owner's ECDSA key alone can
///      only pause it, so a stolen or quantum-broken ECDSA key cannot reprice the work, redirect its
///      revenue or take it.
contract TollgateWorks is ERC721 {
    uint8 public constant SCOPES = 3; // 0 READ, 1 QUOTE, 2 TRAIN
    uint256 public constant MAX_SPLITS = 4;
    uint256 public constant BPS = 10_000;
    uint256 public constant PQ_PUBLIC_KEY_BYTES = 1952;
    uint256 public constant PQ_SIGNATURE_BYTES = 3309;

    bytes32 private constant TERMS_TAG = keccak256("TOLLGATE/v1/terms");
    bytes32 private constant SEAL_TAG = keccak256("TOLLGATE/v1/seal");
    bytes32 private constant UPDATE_TAG = keccak256("TOLLGATE/v1/update");
    bytes32 private constant TRANSFER_TAG = keccak256("TOLLGATE/v1/transfer");

    struct Split {
        address recipient;
        uint16 bps;
    }

    struct Terms {
        bytes32 contentHash; // keccak256 of the content the publisher serves
        uint96[3] price; // per scope, tUSD8 base units; 0 = scope not offered
        uint32[3] duration; // per scope, seconds; 0 = perpetual
        Split[] splits; // fixed shares; the rest goes to ownerOf(workId)
        string uri; // metadata: title, canonical URL
    }

    struct Work {
        bytes32 contentHash;
        uint96[3] price;
        uint32[3] duration;
        uint32 version;
        bool paused;
        bytes32 pqKeyHash; // keccak256 of the ML-DSA-65 public key; zero = not sealed
        string uri;
    }

    /// @notice ML-DSA-65 verifier: calldata `pk ‖ sig ‖ msg`, returns 1 if valid (EIP-8355 style).
    address public immutable pqVerifier;
    uint256 public totalWorks;

    mapping(uint256 workId => Work) private _works;
    mapping(uint256 workId => Split[]) private _splits;
    bool private _pqTransfer;

    event WorkRegistered(uint256 indexed workId, address indexed owner, bytes32 termsHash);
    event TermsUpdated(uint256 indexed workId, uint32 version, bytes32 termsHash, bool pqSigned);
    event Sealed(uint256 indexed workId, bytes32 pqKeyHash, bytes32 termsHash);
    event SealedTransfer(uint256 indexed workId, address indexed from, address indexed to, bytes32 newPqKeyHash);
    event PausedSet(uint256 indexed workId, bool paused);

    error NotOwner();
    error NoSuchWork();
    error BadSplits();
    error BadScopeConfig();
    error AlreadySealed();
    error NotSealed();
    error WorkIsSealed();
    error BadPqKey();
    error BadPqSignature();
    error ZeroAddress();

    constructor(address pqVerifier_) ERC721("Tollgate Work", "TGW") {
        if (pqVerifier_ == address(0)) revert ZeroAddress();
        pqVerifier = pqVerifier_;
    }

    // ---------------------------------------------------------------- publisher actions

    function register(Terms calldata terms) external returns (uint256 workId) {
        workId = ++totalWorks;
        _writeTerms(workId, terms);
        _works[workId].version = 1;
        _mint(msg.sender, workId);
        emit WorkRegistered(workId, msg.sender, termsHash(workId));
    }

    /// @notice Change the terms of an unsealed work. Any in-flight license request signed against
    ///         the old terms will be refused, because the terms hash changes with the version.
    function updateTerms(uint256 workId, Terms calldata terms) external {
        _onlyOwner(workId);
        if (_works[workId].pqKeyHash != bytes32(0)) revert WorkIsSealed();
        _writeTerms(workId, terms);
        uint32 version = ++_works[workId].version;
        emit TermsUpdated(workId, version, termsHash(workId), false);
    }

    /// @notice Bind the work to an ML-DSA-65 key. The key signs `sealDigest(workId, keccak(pk))`,
    ///         which commits to the current terms.
    function seal(uint256 workId, bytes calldata pqPublicKey, bytes calldata pqSignature) external {
        _onlyOwner(workId);
        Work storage w = _works[workId];
        if (w.pqKeyHash != bytes32(0)) revert AlreadySealed();
        if (pqPublicKey.length != PQ_PUBLIC_KEY_BYTES) revert BadPqKey();
        bytes32 keyHash = keccak256(pqPublicKey);
        _verifyPq(pqPublicKey, pqSignature, sealDigest(workId, keyHash));
        w.pqKeyHash = keyHash;
        emit Sealed(workId, keyHash, termsHash(workId));
    }

    /// @notice Change the terms of a sealed work. Anyone may submit; the ML-DSA-65 signature over
    ///         `updateDigest(workId, newTermsHash)` is the authority.
    function updateTermsSealed(
        uint256 workId,
        Terms calldata terms,
        bytes calldata pqPublicKey,
        bytes calldata pqSignature
    ) external {
        _sealedKey(workId, pqPublicKey);
        _writeTerms(workId, terms);
        uint32 version = ++_works[workId].version;
        bytes32 newHash = termsHash(workId);
        // The digest binds the version the signer saw (version - 1) and the new terms.
        _verifyPq(pqPublicKey, pqSignature, _digest(UPDATE_TAG, workId, version - 1, newHash));
        emit TermsUpdated(workId, version, newHash, true);
    }

    /// @notice Move a sealed work. Plain ERC-721 transfers revert for sealed works.
    /// @param newPqKeyHash The receiver's ML-DSA-65 key hash, or zero to hand over an unsealed work.
    function transferSealed(
        uint256 workId,
        address to,
        bytes32 newPqKeyHash,
        bytes calldata pqPublicKey,
        bytes calldata pqSignature
    ) external {
        if (to == address(0)) revert ZeroAddress();
        _sealedKey(workId, pqPublicKey);
        Work storage w = _works[workId];
        _verifyPq(pqPublicKey, pqSignature, transferDigest(workId, to, newPqKeyHash));
        address from = ownerOf(workId);
        w.pqKeyHash = newPqKeyHash;
        w.paused = false;
        ++w.version; // invalidates this signature and any request signed against the old version
        _pqTransfer = true;
        _transfer(from, to, workId);
        _pqTransfer = false;
        emit SealedTransfer(workId, from, to, newPqKeyHash);
    }

    /// @notice Stop or resume new licenses. ECDSA is enough: pausing only ever stops revenue.
    function setPaused(uint256 workId, bool paused) external {
        _onlyOwner(workId);
        _works[workId].paused = paused;
        emit PausedSet(workId, paused);
    }

    // ---------------------------------------------------------------- views

    function workOf(uint256 workId) external view returns (Work memory) {
        _exists(workId);
        return _works[workId];
    }

    function splitsOf(uint256 workId) external view returns (Split[] memory) {
        return _splits[workId];
    }

    /// @notice Everything a licensee needs to price a license, in one call.
    function quote(uint256 workId, uint8 scope)
        external
        view
        returns (uint96 price, uint32 duration, bytes32 hash, address owner, bool paused)
    {
        _exists(workId);
        if (scope >= SCOPES) revert BadScopeConfig();
        Work storage w = _works[workId];
        return (w.price[scope], w.duration[scope], termsHash(workId), ownerOf(workId), w.paused);
    }

    /// @notice Hash of the current terms and version. Licenses record it; ML-DSA seals sign it.
    function termsHash(uint256 workId) public view returns (bytes32) {
        Work storage w = _works[workId];
        return keccak256(
            abi.encode(
                TERMS_TAG,
                block.chainid,
                address(this),
                workId,
                w.version,
                w.contentHash,
                keccak256(abi.encode(w.price)),
                keccak256(abi.encode(w.duration)),
                keccak256(abi.encode(_splits[workId])),
                keccak256(bytes(w.uri))
            )
        );
    }

    function sealDigest(uint256 workId, bytes32 pqKeyHash) public view returns (bytes32) {
        return keccak256(abi.encode(SEAL_TAG, block.chainid, address(this), workId, termsHash(workId), pqKeyHash));
    }

    /// @notice What the ML-DSA key signs to change terms: the current version and the new terms hash.
    function updateDigest(uint256 workId, bytes32 newTermsHash) external view returns (bytes32) {
        return _digest(UPDATE_TAG, workId, _works[workId].version, newTermsHash);
    }

    /// @notice The terms hash `terms` would have after an update, so a signer can sign it in advance.
    function previewTermsHash(uint256 workId, Terms calldata terms) external view returns (bytes32) {
        return keccak256(
            abi.encode(
                TERMS_TAG,
                block.chainid,
                address(this),
                workId,
                _works[workId].version + 1,
                terms.contentHash,
                keccak256(abi.encode(terms.price)),
                keccak256(abi.encode(terms.duration)),
                keccak256(abi.encode(terms.splits)),
                keccak256(bytes(terms.uri))
            )
        );
    }

    function transferDigest(uint256 workId, address to, bytes32 newPqKeyHash) public view returns (bytes32) {
        return _digest(TRANSFER_TAG, workId, _works[workId].version, keccak256(abi.encode(to, newPqKeyHash)));
    }

    function isSealed(uint256 workId) external view returns (bool) {
        return _works[workId].pqKeyHash != bytes32(0);
    }

    // ---------------------------------------------------------------- internals

    function _update(address to, uint256 tokenId, address auth) internal override returns (address from) {
        from = _ownerOf(tokenId);
        if (from != address(0) && _works[tokenId].pqKeyHash != bytes32(0) && !_pqTransfer) {
            revert WorkIsSealed();
        }
        return super._update(to, tokenId, auth);
    }

    function _writeTerms(uint256 workId, Terms calldata t) private {
        if (t.splits.length > MAX_SPLITS) revert BadSplits();
        uint256 total;
        for (uint256 i; i < t.splits.length; ++i) {
            if (t.splits[i].recipient == address(0) || t.splits[i].bps == 0) revert BadSplits();
            total += t.splits[i].bps;
        }
        if (total > BPS) revert BadSplits();

        bool offered;
        for (uint256 s; s < SCOPES; ++s) {
            if (t.price[s] != 0) offered = true;
            else if (t.duration[s] != 0) revert BadScopeConfig();
        }
        if (!offered) revert BadScopeConfig();

        Work storage w = _works[workId];
        w.contentHash = t.contentHash;
        w.price = t.price;
        w.duration = t.duration;
        w.uri = t.uri;
        delete _splits[workId];
        for (uint256 i; i < t.splits.length; ++i) {
            _splits[workId].push(t.splits[i]);
        }
    }

    function _sealedKey(uint256 workId, bytes calldata pqPublicKey) private view {
        _exists(workId);
        bytes32 keyHash = _works[workId].pqKeyHash;
        if (keyHash == bytes32(0)) revert NotSealed();
        if (keccak256(pqPublicKey) != keyHash) revert BadPqKey();
    }

    function _verifyPq(bytes calldata pk, bytes calldata sig, bytes32 message) private view {
        if (sig.length != PQ_SIGNATURE_BYTES) revert BadPqSignature();
        (bool ok, bytes memory out) = pqVerifier.staticcall(abi.encodePacked(pk, sig, message));
        if (!ok || out.length != 32 || abi.decode(out, (uint256)) != 1) revert BadPqSignature();
    }

    function _digest(bytes32 tag, uint256 workId, uint32 version, bytes32 payload) private view returns (bytes32) {
        return keccak256(abi.encode(tag, block.chainid, address(this), workId, version, payload));
    }

    function _onlyOwner(uint256 workId) private view {
        if (ownerOf(workId) != msg.sender) revert NotOwner();
    }

    function _exists(uint256 workId) private view {
        if (_ownerOf(workId) == address(0)) revert NoSuchWork();
    }
}
