// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {TollgateWorks} from "./TollgateWorks.sol";

/// @notice EIP-3009 (USDC-style) signed transfers. tUSD8 on Aevum implements this.
interface IERC3009 {
    function receiveWithAuthorization(
        address from,
        address to,
        uint256 value,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
}

/// @title Tollgate
/// @notice Licenses to read, quote or train on registered works, paid in tUSD8.
///         A licensee funds a balance and gives its AI agents capped, expiring, revocable sessions.
///         An agent signs a license request; anyone (normally the publisher's gateway) submits it.
///         The contract checks every limit, records the license and pays the work's splits.
contract Tollgate is EIP712, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint64 public constant PERPETUAL = type(uint64).max;

    bytes32 public constant LICENSE_REQUEST_TYPEHASH = keccak256(
        "LicenseRequest(address licensee,address agent,uint256 workId,uint8 scope,uint96 maxPrice,bytes32 termsHash,bytes32 requestId,uint64 deadline)"
    );

    struct Limits {
        uint96 maxPrice; // most the agent may pay for one license
        uint96 dailyCap; // most per UTC day
        uint96 totalCap; // most over the session's life
        uint64 expiresAt; // unix seconds
        uint8 scopes; // bitmask: 1 READ, 2 QUOTE, 4 TRAIN
    }

    struct Session {
        Limits limits;
        uint96 spentToday;
        uint96 spentTotal;
        uint32 day;
        bool active;
    }

    struct LicenseRequest {
        address licensee;
        address agent;
        uint256 workId;
        uint8 scope;
        uint96 maxPrice;
        bytes32 termsHash;
        bytes32 requestId;
        uint64 deadline;
    }

    /// @notice The parts of an EIP-3009 authorization the caller supplies; the rest is derived.
    struct Authorization {
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    IERC20 public immutable token;
    TollgateWorks public immutable works;

    mapping(address licensee => uint256) public balanceOf;
    mapping(address licensee => bool) public paused;
    mapping(address licensee => bool) public allowlistOn;
    mapping(address licensee => mapping(address publisher => bool)) public publisherAllowed;
    mapping(address licensee => mapping(address agent => Session)) private _sessions;
    mapping(address licensee => mapping(bytes32 requestId => bool)) public requestUsed;
    mapping(bytes32 key => uint64 expiresAt) private _licenses;

    event Deposited(address indexed licensee, uint256 amount);
    event Withdrawn(address indexed licensee, uint256 amount);
    event SessionGranted(address indexed licensee, address indexed agent, Limits limits);
    event SessionRevoked(address indexed licensee, address indexed agent);
    event LicenseePaused(address indexed licensee, bool paused);
    event AllowlistSet(address indexed licensee, bool on);
    event PublisherAllowed(address indexed licensee, address indexed publisher, bool allowed);
    event Licensed(
        address indexed licensee,
        uint256 indexed workId,
        address indexed agent, // zero for the direct path
        uint8 scope,
        uint256 price,
        uint64 expiresAt,
        bytes32 termsHash,
        bytes32 requestId
    );

    error ZeroAmount();
    error ZeroAddress();
    error InsufficientBalance();
    error Expired();
    error BadSignature();
    error LicenseePausedErr();
    error NoSession();
    error SessionExpired();
    error ScopeNotAllowed();
    error RequestUsed();
    error WorkPaused();
    error TermsChanged();
    error ScopeNotOffered();
    error PriceAboveMax();
    error PriceAboveSessionMax();
    error DailyCapExceeded();
    error TotalCapExceeded();
    error PublisherNotAllowed();
    error AlreadyLicensed();
    error BadLimits();

    constructor(IERC20 token_, TollgateWorks works_) EIP712("Tollgate", "1") {
        if (address(token_) == address(0) || address(works_) == address(0)) revert ZeroAddress();
        token = token_;
        works = works_;
    }

    // ---------------------------------------------------------------- funding

    function deposit(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        balanceOf[msg.sender] += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    /// @notice Gasless deposit: `from` signs an EIP-3009 `ReceiveWithAuthorization` to this contract.
    ///         The deposit always credits `from`, so whoever submits it cannot redirect it.
    function depositWithAuthorization(
        address from,
        uint256 amount,
        uint256 validAfter,
        uint256 validBefore,
        bytes32 nonce,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        balanceOf[from] += amount;
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), amount, validAfter, validBefore, nonce, v, r, s
        );
        emit Deposited(from, amount);
    }

    /// @notice The licensee can take its money back at any time. Agents never can.
    function withdraw(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (balanceOf[msg.sender] < amount) revert InsufficientBalance();
        balanceOf[msg.sender] -= amount;
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    // ---------------------------------------------------------------- controls

    /// @notice Give `agent` a session, or replace its session (counters reset).
    function grantSession(address agent, Limits calldata limits) external {
        if (agent == address(0)) revert ZeroAddress();
        if (
            limits.maxPrice == 0 || limits.dailyCap < limits.maxPrice || limits.totalCap < limits.dailyCap
                || limits.expiresAt <= block.timestamp || limits.scopes == 0 || limits.scopes > 7
        ) revert BadLimits();
        _sessions[msg.sender][agent] =
            Session({limits: limits, spentToday: 0, spentTotal: 0, day: _today(), active: true});
        emit SessionGranted(msg.sender, agent, limits);
    }

    function revokeSession(address agent) external {
        delete _sessions[msg.sender][agent];
        emit SessionRevoked(msg.sender, agent);
    }

    /// @notice Stop every agent of the caller at once.
    function setPaused(bool on) external {
        paused[msg.sender] = on;
        emit LicenseePaused(msg.sender, on);
    }

    /// @notice When on, agents may only license works owned by allowed publishers.
    function setAllowlist(bool on, address[] calldata publishers, bool allowed) external {
        allowlistOn[msg.sender] = on;
        emit AllowlistSet(msg.sender, on);
        for (uint256 i; i < publishers.length; ++i) {
            publisherAllowed[msg.sender][publishers[i]] = allowed;
            emit PublisherAllowed(msg.sender, publishers[i], allowed);
        }
    }

    // ---------------------------------------------------------------- licensing

    /// @notice Settle a license request signed by an agent. Anyone may submit it.
    function license(LicenseRequest calldata req, bytes calldata agentSignature)
        external
        nonReentrant
        returns (uint64 expiresAt)
    {
        if (block.timestamp > req.deadline) revert Expired();
        if (ECDSA.recover(requestDigest(req), agentSignature) != req.agent) revert BadSignature();
        Session storage s = _checkSession(req);
        (uint96 price, uint32 duration, address publisher) = _price(req.workId, req.scope, req.termsHash);
        _spend(req, s, price, publisher);
        expiresAt = _record(req.licensee, req.workId, req.scope, duration);
        _emitLicensed(req, price, expiresAt);
        _payout(req.workId, publisher, price);
    }

    /// @notice Direct path: `from` pays the exact price with an EIP-3009 `ReceiveWithAuthorization`.
    /// @dev The signed nonce must be `directNonce(...)`, which binds the signature to this work, scope,
    ///      terms and request, so a relayer cannot spend it on anything else.
    function licenseWithAuthorization(
        uint256 workId,
        uint8 scope,
        bytes32 termsHash_,
        bytes32 requestId,
        address from,
        Authorization calldata auth
    ) external nonReentrant returns (uint64 expiresAt) {
        if (requestUsed[from][requestId]) revert RequestUsed();
        (uint96 price, uint32 duration, address publisher) = _price(workId, scope, termsHash_);
        requestUsed[from][requestId] = true;
        expiresAt = _record(from, workId, scope, duration);
        _pull(from, price, directNonce(workId, scope, termsHash_, requestId, from), auth);
        emit Licensed(from, workId, address(0), scope, price, expiresAt, termsHash_, requestId);
        _payout(workId, publisher, price);
    }

    // ---------------------------------------------------------------- views

    function requestDigest(LicenseRequest calldata req) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(
                abi.encode(
                    LICENSE_REQUEST_TYPEHASH,
                    req.licensee,
                    req.agent,
                    req.workId,
                    req.scope,
                    req.maxPrice,
                    req.termsHash,
                    req.requestId,
                    req.deadline
                )
            )
        );
    }

    function directNonce(uint256 workId, uint8 scope, bytes32 termsHash_, bytes32 requestId, address from)
        public
        view
        returns (bytes32)
    {
        return keccak256(abi.encode(address(this), workId, scope, termsHash_, requestId, from));
    }

    function licenseExpiry(address licensee, uint256 workId, uint8 scope) public view returns (uint64) {
        return _licenses[_key(licensee, workId, scope)];
    }

    function isLicensed(address licensee, uint256 workId, uint8 scope) external view returns (bool) {
        return licenseExpiry(licensee, workId, scope) > block.timestamp;
    }

    function sessionOf(address licensee, address agent) external view returns (Session memory) {
        return _sessions[licensee][agent];
    }

    /// @notice True if `agent` can act for `licensee` right now (used by gateways for free re-reads).
    function isSessionActive(address licensee, address agent) external view returns (bool) {
        Session storage s = _sessions[licensee][agent];
        return s.active && block.timestamp < s.limits.expiresAt && !paused[licensee];
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ---------------------------------------------------------------- internals

    function _checkSession(LicenseRequest calldata req) private view returns (Session storage s) {
        if (paused[req.licensee]) revert LicenseePausedErr();
        s = _sessions[req.licensee][req.agent];
        if (!s.active) revert NoSession();
        if (block.timestamp >= s.limits.expiresAt) revert SessionExpired();
        if (req.scope >= 3 || s.limits.scopes & (uint8(1) << req.scope) == 0) revert ScopeNotAllowed();
        if (requestUsed[req.licensee][req.requestId]) revert RequestUsed();
    }

    function _spend(LicenseRequest calldata req, Session storage s, uint96 price, address publisher) private {
        if (price > req.maxPrice) revert PriceAboveMax();
        if (price > s.limits.maxPrice) revert PriceAboveSessionMax();
        if (allowlistOn[req.licensee] && !publisherAllowed[req.licensee][publisher]) revert PublisherNotAllowed();

        uint32 today = _today();
        if (s.day != today) {
            s.day = today;
            s.spentToday = 0;
        }
        if (s.spentToday + price > s.limits.dailyCap) revert DailyCapExceeded();
        if (s.spentTotal + price > s.limits.totalCap) revert TotalCapExceeded();
        if (balanceOf[req.licensee] < price) revert InsufficientBalance();

        requestUsed[req.licensee][req.requestId] = true;
        s.spentToday += price;
        s.spentTotal += price;
        balanceOf[req.licensee] -= price;
    }

    function _pull(address from, uint256 amount, bytes32 nonce, Authorization calldata a) private {
        IERC3009(address(token)).receiveWithAuthorization(
            from, address(this), amount, a.validAfter, a.validBefore, nonce, a.v, a.r, a.s
        );
    }

    function _emitLicensed(LicenseRequest calldata req, uint96 price, uint64 expiresAt) private {
        emit Licensed(req.licensee, req.workId, req.agent, req.scope, price, expiresAt, req.termsHash, req.requestId);
    }

    function _price(uint256 workId, uint8 scope, bytes32 expectedTerms)
        private
        view
        returns (uint96 price, uint32 duration, address publisher)
    {
        bytes32 current;
        bool workPaused;
        (price, duration, current, publisher, workPaused) = works.quote(workId, scope);
        if (workPaused) revert WorkPaused();
        if (current != expectedTerms) revert TermsChanged();
        if (price == 0) revert ScopeNotOffered();
    }

    function _record(address licensee, uint256 workId, uint8 scope, uint32 duration)
        private
        returns (uint64 expiresAt)
    {
        bytes32 key = _key(licensee, workId, scope);
        if (_licenses[key] > block.timestamp) revert AlreadyLicensed();
        expiresAt = duration == 0 ? PERPETUAL : uint64(block.timestamp) + duration;
        _licenses[key] = expiresAt;
    }

    function _payout(uint256 workId, address owner, uint256 price) private {
        TollgateWorks.Split[] memory splits = works.splitsOf(workId);
        uint256 paid;
        for (uint256 i; i < splits.length; ++i) {
            uint256 share = price * splits[i].bps / 10_000;
            if (share != 0) {
                paid += share;
                token.safeTransfer(splits[i].recipient, share);
            }
        }
        if (price > paid) token.safeTransfer(owner, price - paid);
    }

    function _key(address licensee, uint256 workId, uint8 scope) private pure returns (bytes32) {
        return keccak256(abi.encode(licensee, workId, scope));
    }

    function _today() private view returns (uint32) {
        return uint32(block.timestamp / 1 days);
    }
}
