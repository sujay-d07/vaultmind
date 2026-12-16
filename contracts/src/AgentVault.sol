// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title AgentVault
/// @notice Holds an AI agent's spending money (USDC) and enforces the owner's rules onchain.
///
/// Roles:
/// - owner:   the human (MetaMask). Only role that can approve, change rules or merchants, pause, withdraw.
/// - agent:   an expiring hot key used by the agent server. Can only `pay` registered merchants by ID,
///            `requestMerchant` (a suggestion for the owner), `flagMerchant` (pause on fingerprint mismatch,
///            tightening only) and ask for a capped gas top-up.
/// - rotator: a separate key that can only `rotateAgent`, rate-limited and capped by `maxKeyLifetime`.
///
/// Money rules, all per vault (not per key, so they survive rotation):
/// - amount <= approvalThreshold  -> paid immediately (if every cap passes)
/// - approvalThreshold < amount <= hardCap -> escrowed as a pending request that the owner approves or rejects,
///   which expires after `approvalTtl`. Pending amounts are reserved and count against the daily cap.
/// - amount > hardCap -> blocked, even the owner cannot approve it.
/// Policy failures do not revert: they emit `PaymentBlocked` so every attempt is in the onchain log.
contract AgentVault is Ownable2Step, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /* ------------------------------------------------------------------ types */

    enum Outcome {
        Paid,
        Pending,
        Blocked
    }

    enum BlockReason {
        None,
        UnknownMerchant,
        MerchantPaused,
        ZeroAmount,
        OverHardCap,
        OverMerchantPerCall,
        OverMerchantDaily,
        OverDailyCap,
        TooManyOpenRequests,
        InsufficientFunds,
        VaultPaused
    }

    enum RequestStatus {
        None,
        Pending,
        Approved,
        Rejected,
        Expired
    }

    struct Rules {
        uint256 approvalThreshold; // auto-pay ceiling per call
        uint256 hardCap; // absolute per-call ceiling (owner cannot approve above it)
        uint256 dailyCap; // spent today + reserved pending
        uint64 approvalTtl; // seconds a pending request stays approvable
        uint8 maxOpenRequests; // approval-spam guard
    }

    struct Merchant {
        address wallet; // the only address the vault ever pays for this merchant
        address signer; // key the merchant signs API responses with
        bytes32 fingerprint; // keccak256(abi.encode(origin, wallet, signer))
        uint256 perCallCap;
        uint256 dailyCap;
        uint64 day;
        uint256 spentDay;
        bool active;
        bool paused;
        string origin; // e.g. "http://localhost:4101" (display + fingerprint input)
    }

    struct MerchantChange {
        address wallet;
        address signer;
        bytes32 fingerprint;
        uint256 perCallCap;
        uint256 dailyCap;
        uint64 eta; // executable at or after
        string origin;
    }

    struct PaymentRequest {
        bytes32 merchantId;
        uint256 amount;
        bytes32 reasonHash;
        uint64 createdAt;
        uint64 expiresAt;
        RequestStatus status;
    }

    /* ---------------------------------------------------------------- storage */

    IERC20 public immutable usdc;
    uint64 public immutable merchantDelay; // timelock on adding / changing a merchant (1h by default)

    Rules public rules;

    address public agent;
    uint64 public agentExpiry;

    address public rotator;
    uint64 public rotationMinInterval;
    uint64 public lastRotation;
    uint64 public maxKeyLifetime;

    uint64 public spendDay;
    uint256 public spentToday;
    uint256 public reservedTotal;
    uint256 public openRequests;

    uint256 public gasTopUpAmount;
    uint256 public gasDailyCap;
    uint64 public gasDay;
    uint256 public gasSentToday;

    uint64 public merchantRequestInterval;
    uint64 public lastMerchantRequest;

    mapping(bytes32 => Merchant) internal _merchants;
    mapping(bytes32 => MerchantChange) internal _queued;
    bytes32[] public merchantIds;
    mapping(bytes32 => bool) internal _known;

    mapping(bytes32 => bool) public requestIdUsed;
    mapping(bytes32 => PaymentRequest) public requests;

    /* ----------------------------------------------------------------- events */

    event Deposited(address indexed from, uint256 amount);
    event Withdrawn(address indexed to, uint256 amount);
    event RulesUpdated(uint256 approvalThreshold, uint256 hardCap, uint256 dailyCap, uint64 approvalTtl, uint8 maxOpenRequests);

    event Paid(
        bytes32 indexed requestId, bytes32 indexed merchantId, address indexed to, uint256 amount, bytes32 reasonHash, bool approved
    );
    event ApprovalRequested(
        bytes32 indexed requestId, bytes32 indexed merchantId, uint256 amount, bytes32 reasonHash, uint64 expiresAt
    );
    event Approved(bytes32 indexed requestId, bytes32 indexed merchantId, uint256 amount);
    event Rejected(bytes32 indexed requestId, bytes32 indexed merchantId, uint256 amount);
    event Expired(bytes32 indexed requestId, bytes32 indexed merchantId, uint256 amount);
    event PaymentBlocked(bytes32 indexed requestId, bytes32 indexed merchantId, uint256 amount, BlockReason reason);

    event AgentSet(address indexed agent, uint64 expiry);
    event AgentRevoked(address indexed agent);
    event KeyRotated(address indexed oldAgent, address indexed newAgent, uint64 expiry, address indexed by);
    event RotatorSet(address indexed rotator, uint64 minInterval, uint64 maxKeyLifetime);
    event GasTopUp(address indexed to, uint256 amount);

    event MerchantQueued(bytes32 indexed merchantId, address wallet, address signer, bytes32 fingerprint, uint64 eta, string origin);
    event MerchantActivated(bytes32 indexed merchantId, address wallet, address signer, bytes32 fingerprint);
    event MerchantChangeCancelled(bytes32 indexed merchantId);
    event MerchantPaused(bytes32 indexed merchantId, bool paused);
    event MerchantCapsLowered(bytes32 indexed merchantId, uint256 perCallCap, uint256 dailyCap);
    event MerchantRequested(bytes32 indexed merchantId, string origin, address indexed by);
    event MerchantFlagged(bytes32 indexed merchantId, bytes32 expected, bytes32 observed);

    /* ----------------------------------------------------------------- errors */

    error NotAgent();
    error AgentKeyExpired();
    error NotRotator();
    error RotationTooSoon();
    error ExpiryTooLong();
    error ExpiryInPast();
    error BadAgentAddress();
    error RequestIdUsed();
    error RequestNotPending();
    error RequestExpired();
    error RequestNotExpired();
    error ApprovalMismatch();
    error ApprovalNowViolates(BlockReason reason);
    error NoQueuedChange();
    error ChangeNotReady();
    error UnknownMerchantId();
    error InvalidRules();
    error InvalidMerchant();
    error ZeroAddress();
    error InsufficientAvailable();
    error MerchantRequestTooSoon();
    error OnlyLowering();

    /* ------------------------------------------------------------ constructor */

    constructor(
        IERC20 usdc_,
        address owner_,
        Rules memory rules_,
        uint64 merchantDelay_,
        uint64 maxKeyLifetime_,
        uint256 gasTopUpAmount_,
        uint256 gasDailyCap_
    ) Ownable(owner_) {
        if (address(usdc_) == address(0)) revert ZeroAddress();
        usdc = usdc_;
        merchantDelay = merchantDelay_;
        maxKeyLifetime = maxKeyLifetime_;
        gasTopUpAmount = gasTopUpAmount_;
        gasDailyCap = gasDailyCap_;
        merchantRequestInterval = 10 minutes;
        _setRules(rules_);
    }

    receive() external payable {}

    /* -------------------------------------------------------------- modifiers */

    modifier onlyActiveAgent() {
        if (msg.sender != agent || agent == address(0)) revert NotAgent();
        if (block.timestamp >= agentExpiry) revert AgentKeyExpired();
        _;
    }

    /* ------------------------------------------------------------------ views */

    function today() public view returns (uint64) {
        return uint64(block.timestamp / 1 days);
    }

    /// @notice USDC the owner can withdraw (balance minus escrowed pending requests).
    function available() public view returns (uint256) {
        uint256 bal = usdc.balanceOf(address(this));
        return bal > reservedTotal ? bal - reservedTotal : 0;
    }

    /// @notice Spent today (0 if the stored day is stale) plus everything reserved for pending approvals.
    function committedToday() public view returns (uint256) {
        return (spendDay == today() ? spentToday : 0) + reservedTotal;
    }

    function merchant(bytes32 id) external view returns (Merchant memory m) {
        m = _merchants[id];
        if (m.day != today()) m.spentDay = 0;
    }

    function queuedChange(bytes32 id) external view returns (MerchantChange memory) {
        return _queued[id];
    }

    function merchantCount() external view returns (uint256) {
        return merchantIds.length;
    }

    function allMerchantIds() external view returns (bytes32[] memory) {
        return merchantIds;
    }

    function agentActive() external view returns (bool) {
        return agent != address(0) && block.timestamp < agentExpiry;
    }

    /// @notice Fingerprint formula shared with the agent, sellers and dashboard.
    function computeFingerprint(string memory origin, address wallet, address signer) public pure returns (bytes32) {
        return keccak256(abi.encode(origin, wallet, signer));
    }

    /* ------------------------------------------------------------- agent pays */

    /// @notice Pay a registered merchant by ID. The payee address is resolved from the onchain registry; any address
    ///         in a seller's 402 reply is ignored. Policy failures emit PaymentBlocked and return Blocked.
    function pay(bytes32 merchantId, uint256 amount, bytes32 requestId, bytes32 reasonHash)
        external
        nonReentrant
        onlyActiveAgent
        returns (Outcome)
    {
        if (requestIdUsed[requestId]) revert RequestIdUsed();
        requestIdUsed[requestId] = true;

        BlockReason reason = _check(merchantId, amount);
        if (reason != BlockReason.None) {
            emit PaymentBlocked(requestId, merchantId, amount, reason);
            return Outcome.Blocked;
        }

        if (amount <= rules.approvalThreshold) {
            _rollDay();
            spentToday += amount;
            _addMerchantSpend(merchantId, amount);
            address to = _merchants[merchantId].wallet;
            usdc.safeTransfer(to, amount);
            emit Paid(requestId, merchantId, to, amount, reasonHash, false);
            return Outcome.Paid;
        }

        if (openRequests >= rules.maxOpenRequests) {
            emit PaymentBlocked(requestId, merchantId, amount, BlockReason.TooManyOpenRequests);
            return Outcome.Blocked;
        }
        uint64 expiresAt = uint64(block.timestamp) + rules.approvalTtl;
        requests[requestId] = PaymentRequest({
            merchantId: merchantId,
            amount: amount,
            reasonHash: reasonHash,
            createdAt: uint64(block.timestamp),
            expiresAt: expiresAt,
            status: RequestStatus.Pending
        });
        reservedTotal += amount;
        openRequests += 1;
        emit ApprovalRequested(requestId, merchantId, amount, reasonHash, expiresAt);
        return Outcome.Pending;
    }

    /// @dev Every rule except the approval threshold / open-request limit. Pure policy, no state change.
    function _check(bytes32 merchantId, uint256 amount) internal view returns (BlockReason) {
        if (paused()) return BlockReason.VaultPaused;
        Merchant storage m = _merchants[merchantId];
        if (!m.active) return BlockReason.UnknownMerchant;
        if (m.paused) return BlockReason.MerchantPaused;
        if (amount == 0) return BlockReason.ZeroAmount;
        if (amount > rules.hardCap) return BlockReason.OverHardCap;
        if (amount > m.perCallCap) return BlockReason.OverMerchantPerCall;
        uint256 mSpent = m.day == today() ? m.spentDay : 0;
        if (mSpent + amount > m.dailyCap) return BlockReason.OverMerchantDaily;
        if (committedToday() + amount > rules.dailyCap) return BlockReason.OverDailyCap;
        if (available() < amount) return BlockReason.InsufficientFunds;
        return BlockReason.None;
    }

    /* -------------------------------------------------------- owner approvals */

    /// @notice Approve a pending request. Every field must match exactly what the agent asked for.
    function approve(bytes32 requestId, bytes32 merchantId, uint256 amount, bytes32 reasonHash)
        external
        onlyOwner
        nonReentrant
        whenNotPaused
    {
        PaymentRequest storage r = requests[requestId];
        if (r.status != RequestStatus.Pending) revert RequestNotPending();
        if (block.timestamp >= r.expiresAt) revert RequestExpired();
        if (r.merchantId != merchantId || r.amount != amount || r.reasonHash != reasonHash) revert ApprovalMismatch();

        // Release the reservation first so the re-check counts this amount once.
        reservedTotal -= amount;
        openRequests -= 1;
        BlockReason reason = _check(merchantId, amount);
        if (reason != BlockReason.None) revert ApprovalNowViolates(reason);

        r.status = RequestStatus.Approved;
        _rollDay();
        spentToday += amount;
        _addMerchantSpend(merchantId, amount);
        address to = _merchants[merchantId].wallet;
        usdc.safeTransfer(to, amount);
        emit Approved(requestId, merchantId, amount);
        emit Paid(requestId, merchantId, to, amount, reasonHash, true);
    }

    function reject(bytes32 requestId) external onlyOwner {
        PaymentRequest storage r = requests[requestId];
        if (r.status != RequestStatus.Pending) revert RequestNotPending();
        r.status = RequestStatus.Rejected;
        reservedTotal -= r.amount;
        openRequests -= 1;
        emit Rejected(requestId, r.merchantId, r.amount);
    }

    /// @notice Anyone can release an expired request's reservation.
    function expire(bytes32 requestId) external {
        PaymentRequest storage r = requests[requestId];
        if (r.status != RequestStatus.Pending) revert RequestNotPending();
        if (block.timestamp < r.expiresAt) revert RequestNotExpired();
        r.status = RequestStatus.Expired;
        reservedTotal -= r.amount;
        openRequests -= 1;
        emit Expired(requestId, r.merchantId, r.amount);
    }

    /* ------------------------------------------------------------ owner rules */

    function setRules(Rules calldata r) external onlyOwner {
        _setRules(r);
    }

    function _setRules(Rules memory r) internal {
        if (
            r.approvalThreshold > r.hardCap || r.hardCap > r.dailyCap || r.hardCap == 0 || r.approvalTtl < 5 minutes
                || r.approvalTtl > 7 days || r.maxOpenRequests == 0 || r.maxOpenRequests > 10
        ) revert InvalidRules();
        rules = r;
        emit RulesUpdated(r.approvalThreshold, r.hardCap, r.dailyCap, r.approvalTtl, r.maxOpenRequests);
    }

    /// @notice Freeze: stops every payment and approval instantly.
    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function deposit(uint256 amount) external {
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit Deposited(msg.sender, amount);
    }

    function withdraw(address to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        if (amount > available()) revert InsufficientAvailable();
        usdc.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    function withdrawEth(address payable to, uint256 amount) external onlyOwner nonReentrant {
        if (to == address(0)) revert ZeroAddress();
        (bool ok,) = to.call{value: amount}("");
        require(ok, "eth transfer failed");
    }

    function setGasTopUp(uint256 amount, uint256 dailyCap) external onlyOwner {
        gasTopUpAmount = amount;
        gasDailyCap = dailyCap;
    }

    /* ------------------------------------------------------------- agent keys */

    /// @notice Set or renew the agent key. Expiry may not exceed `maxKeyLifetime` from now.
    function setAgent(address newAgent, uint64 expiry) external onlyOwner {
        _validateAgent(newAgent, expiry);
        address old = agent;
        agent = newAgent;
        agentExpiry = expiry;
        emit AgentSet(newAgent, expiry);
        if (old != address(0) && old != newAgent) emit KeyRotated(old, newAgent, expiry, msg.sender);
        _topUp(newAgent);
    }

    /// @notice Instant revoke. The vault has no agent until the owner sets one.
    function revokeAgent() external onlyOwner {
        emit AgentRevoked(agent);
        agent = address(0);
        agentExpiry = 0;
    }

    function setRotator(address newRotator, uint64 minInterval, uint64 maxLifetime) external onlyOwner {
        if (newRotator == owner()) revert BadAgentAddress();
        rotator = newRotator;
        rotationMinInterval = minInterval;
        maxKeyLifetime = maxLifetime;
        emit RotatorSet(newRotator, minInterval, maxLifetime);
    }

    /// @notice Rotator-only: swap the agent key. The agent key itself can never call this.
    function rotateAgent(address newAgent, uint64 expiry) external {
        if (msg.sender != rotator || rotator == address(0)) revert NotRotator();
        if (lastRotation != 0 && block.timestamp < lastRotation + rotationMinInterval) revert RotationTooSoon();
        _validateAgent(newAgent, expiry);
        address old = agent;
        agent = newAgent;
        agentExpiry = expiry;
        lastRotation = uint64(block.timestamp);
        emit KeyRotated(old, newAgent, expiry, msg.sender);
        _topUp(newAgent);
    }

    function _validateAgent(address newAgent, uint64 expiry) internal view {
        if (newAgent == address(0) || newAgent == owner() || newAgent == rotator || newAgent == address(this)) {
            revert BadAgentAddress();
        }
        if (expiry <= block.timestamp) revert ExpiryInPast();
        if (expiry > block.timestamp + maxKeyLifetime) revert ExpiryTooLong();
    }

    /// @notice Agent asks for gas money; capped per day and only fills up to `gasTopUpAmount`.
    function requestGasTopUp() external onlyActiveAgent nonReentrant {
        _topUp(agent);
    }

    function _topUp(address to) internal {
        uint256 bal = to.balance;
        if (bal >= gasTopUpAmount) return;
        if (gasDay != today()) {
            gasDay = today();
            gasSentToday = 0;
        }
        uint256 want = gasTopUpAmount - bal;
        uint256 room = gasDailyCap > gasSentToday ? gasDailyCap - gasSentToday : 0;
        uint256 amt = want < room ? want : room;
        if (amt > address(this).balance) amt = address(this).balance;
        if (amt == 0) return;
        gasSentToday += amt;
        (bool ok,) = to.call{value: amt}("");
        if (ok) emit GasTopUp(to, amt);
        else gasSentToday -= amt;
    }

    /* -------------------------------------------------------------- merchants */

    /// @notice Queue adding or changing a merchant. Takes effect after `merchantDelay` via `activateMerchant`.
    function queueMerchant(
        bytes32 id,
        address wallet,
        address signer,
        uint256 perCallCap,
        uint256 dailyCap,
        string calldata origin
    ) external onlyOwner {
        if (id == bytes32(0) || wallet == address(0) || signer == address(0) || bytes(origin).length == 0) {
            revert InvalidMerchant();
        }
        if (perCallCap > dailyCap) revert InvalidMerchant();
        bytes32 fp = computeFingerprint(origin, wallet, signer);
        uint64 eta = uint64(block.timestamp) + merchantDelay;
        _queued[id] = MerchantChange(wallet, signer, fp, perCallCap, dailyCap, eta, origin);
        emit MerchantQueued(id, wallet, signer, fp, eta, origin);
    }

    function cancelMerchantChange(bytes32 id) external onlyOwner {
        if (_queued[id].eta == 0) revert NoQueuedChange();
        delete _queued[id];
        emit MerchantChangeCancelled(id);
    }

    function activateMerchant(bytes32 id) external onlyOwner {
        MerchantChange memory c = _queued[id];
        if (c.eta == 0) revert NoQueuedChange();
        if (block.timestamp < c.eta) revert ChangeNotReady();
        delete _queued[id];
        Merchant storage m = _merchants[id];
        m.wallet = c.wallet;
        m.signer = c.signer;
        m.fingerprint = c.fingerprint;
        m.perCallCap = c.perCallCap;
        m.dailyCap = c.dailyCap;
        m.origin = c.origin;
        m.active = true;
        m.paused = false;
        if (!_known[id]) {
            _known[id] = true;
            merchantIds.push(id);
        }
        emit MerchantActivated(id, c.wallet, c.signer, c.fingerprint);
    }

    /// @notice Tightening is instant: pause / unpause a merchant.
    function setMerchantPaused(bytes32 id, bool paused_) external onlyOwner {
        if (!_merchants[id].active) revert UnknownMerchantId();
        _merchants[id].paused = paused_;
        emit MerchantPaused(id, paused_);
    }

    /// @notice Tightening is instant: lower a merchant's caps without the delay.
    function lowerMerchantCaps(bytes32 id, uint256 perCallCap, uint256 dailyCap) external onlyOwner {
        Merchant storage m = _merchants[id];
        if (!m.active) revert UnknownMerchantId();
        if (perCallCap > m.perCallCap || dailyCap > m.dailyCap) revert OnlyLowering();
        m.perCallCap = perCallCap;
        m.dailyCap = dailyCap;
        emit MerchantCapsLowered(id, perCallCap, dailyCap);
    }

    function removeMerchant(bytes32 id) external onlyOwner {
        if (!_merchants[id].active) revert UnknownMerchantId();
        _merchants[id].active = false;
        emit MerchantPaused(id, true);
    }

    /// @notice Agent suggests a new merchant. Nothing changes until the owner queues and activates it.
    function requestMerchant(bytes32 id, string calldata origin) external onlyActiveAgent {
        if (lastMerchantRequest != 0 && block.timestamp < lastMerchantRequest + merchantRequestInterval) {
            revert MerchantRequestTooSoon();
        }
        lastMerchantRequest = uint64(block.timestamp);
        emit MerchantRequested(id, origin, msg.sender);
    }

    /// @notice Agent reports what it observed in the merchant's /.well-known file. A mismatch pauses the merchant.
    ///         This can only restrict spending, so the agent is allowed to call it.
    function flagMerchant(bytes32 id, bytes32 observedFingerprint) external onlyActiveAgent returns (bool paused_) {
        Merchant storage m = _merchants[id];
        if (!m.active) revert UnknownMerchantId();
        if (observedFingerprint == m.fingerprint) return false;
        m.paused = true;
        emit MerchantFlagged(id, m.fingerprint, observedFingerprint);
        emit MerchantPaused(id, true);
        return true;
    }

    /* --------------------------------------------------------------- internal */

    function _rollDay() internal {
        uint64 d = today();
        if (spendDay != d) {
            spendDay = d;
            spentToday = 0;
        }
    }

    function _addMerchantSpend(bytes32 id, uint256 amount) internal {
        Merchant storage m = _merchants[id];
        uint64 d = today();
        if (m.day != d) {
            m.day = d;
            m.spentDay = 0;
        }
        m.spentDay += amount;
    }
}
