// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {MockUSDC} from "../src/MockUSDC.sol";
import {BaseTest} from "./BaseTest.sol";

/// Random sequences of agent payments, owner approvals/rejections, expiries and time jumps.
contract VaultHandler is Test {
    AgentVault internal vault;
    MockUSDC internal usdc;
    address internal owner;
    address internal agent;
    bytes32[] internal pending;
    uint256 internal nonce;
    bytes32[3] internal ids = [bytes32("prices"), bytes32("report"), bytes32("nope")];

    // ghost: total ever paid out per day
    mapping(uint64 => uint256) public paidOnDay;
    uint64[] public days_;

    constructor(AgentVault v, MockUSDC u, address o, address a) {
        vault = v;
        usdc = u;
        owner = o;
        agent = a;
    }

    function pay(uint256 which, uint256 amount) external {
        amount = bound(amount, 0, 60e6);
        bytes32 id = keccak256(abi.encode(++nonce));
        uint256 before = usdc.balanceOf(address(vault));
        vm.prank(agent);
        try vault.pay(ids[which % 3], amount, id, bytes32(0)) returns (AgentVault.Outcome out) {
            if (out == AgentVault.Outcome.Pending) pending.push(id);
            _track(before);
        } catch {}
    }

    function approve(uint256 i) external {
        if (pending.length == 0) return;
        bytes32 id = pending[i % pending.length];
        (bytes32 m, uint256 amt, bytes32 rh,,,) = vault.requests(id);
        uint256 before = usdc.balanceOf(address(vault));
        vm.prank(owner);
        try vault.approve(id, m, amt, rh) {
            _track(before);
        } catch {}
    }

    function reject(uint256 i) external {
        if (pending.length == 0) return;
        vm.prank(owner);
        try vault.reject(pending[i % pending.length]) {} catch {}
    }

    function expire(uint256 i) external {
        if (pending.length == 0) return;
        try vault.expire(pending[i % pending.length]) {} catch {}
    }

    function warp(uint256 secs) external {
        vm.warp(block.timestamp + bound(secs, 1, 6 hours));
        // keep the agent key alive so the run keeps exercising payments
        if (block.timestamp + 1 hours > vault.agentExpiry()) {
            vm.prank(owner);
            vault.setAgent(agent, uint64(block.timestamp + 12 hours));
        }
    }

    function _track(uint256 before) internal {
        uint256 afterBal = usdc.balanceOf(address(vault));
        if (afterBal < before) {
            uint64 d = uint64(block.timestamp / 1 days);
            if (paidOnDay[d] == 0) days_.push(d);
            paidOnDay[d] += before - afterBal;
        }
    }

    function pendingIds() external view returns (bytes32[] memory) {
        return pending;
    }

    function dayCount() external view returns (uint256) {
        return days_.length;
    }
}

contract AgentVaultInvariantTest is BaseTest {
    VaultHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new VaultHandler(vault, usdc, owner, agentKey);
        targetContract(address(handler));
    }

    /// Escrow accounting: reservedTotal equals the sum of still-pending requests, and is fully backed.
    function invariant_reservedMatchesPending() public view {
        bytes32[] memory ids = handler.pendingIds();
        uint256 sum;
        uint256 open;
        for (uint256 i; i < ids.length; i++) {
            (, uint256 amt,,,, AgentVault.RequestStatus st) = vault.requests(ids[i]);
            if (st == AgentVault.RequestStatus.Pending) {
                sum += amt;
                open++;
            }
        }
        assertEq(vault.reservedTotal(), sum);
        assertEq(vault.openRequests(), open);
        assertLe(open, 3);
        assertGe(usdc.balanceOf(address(vault)), vault.reservedTotal());
    }

    /// No calendar day ever sees more than the daily cap paid out.
    function invariant_dailyCapHolds() public view {
        for (uint256 i; i < handler.dayCount(); i++) {
            assertLe(handler.paidOnDay(handler.days_(i)), DAILY_CAP);
        }
        assertLe(vault.committedToday(), DAILY_CAP);
    }

    /// Only registered wallets ever receive money.
    function invariant_onlyRegisteredWalletsPaid() public view {
        uint256 out = 500e6 - usdc.balanceOf(address(vault));
        assertEq(out, usdc.balanceOf(pricesWallet) + usdc.balanceOf(reportWallet));
    }
}
