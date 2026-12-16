// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Vm} from "forge-std/Vm.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {BaseTest} from "./BaseTest.sol";

contract AgentVaultTest is BaseTest {
    bytes32 internal constant REASON = keccak256("reason");

    /* ------------------------------------------------------------ auto-pay */

    function test_autoPay_underThreshold_paysRegisteredWallet() public {
        vm.expectEmit(false, true, true, true);
        emit AgentVault.Paid(bytes32(0), PRICES, pricesWallet, 1e6, REASON, false);
        (, AgentVault.Outcome out) = agentPay(PRICES, 1e6);
        assertEq(uint8(out), uint8(AgentVault.Outcome.Paid));
        assertEq(usdc.balanceOf(pricesWallet), 1e6);
        assertEq(vault.spentToday(), 1e6);
    }

    function test_requestId_singleUse() public {
        (bytes32 id,) = agentPay(PRICES, 1e6);
        vm.prank(agentKey);
        vm.expectRevert(AgentVault.RequestIdUsed.selector);
        vault.pay(PRICES, 1e6, id, REASON);
    }

    function test_onlyAgentCanPay() public {
        vm.prank(stranger);
        vm.expectRevert(AgentVault.NotAgent.selector);
        vault.pay(PRICES, 1e6, nextReq(), REASON);
        vm.prank(owner);
        vm.expectRevert(AgentVault.NotAgent.selector);
        vault.pay(PRICES, 1e6, nextReq(), REASON);
    }

    /* -------------------------------------------------------------- blocks */

    function _expectBlocked(bytes32 merchantId, uint256 amount, AgentVault.BlockReason reason) internal {
        vm.recordLogs();
        (bytes32 id, AgentVault.Outcome out) = agentPay(merchantId, amount);
        assertEq(uint8(out), uint8(AgentVault.Outcome.Blocked), "not blocked");
        Vm.Log[] memory logs = vm.getRecordedLogs();
        bool found;
        for (uint256 i; i < logs.length; i++) {
            if (logs[i].topics[0] == AgentVault.PaymentBlocked.selector) {
                assertEq(logs[i].topics[1], id);
                (uint256 amt, AgentVault.BlockReason r) = abi.decode(logs[i].data, (uint256, AgentVault.BlockReason));
                assertEq(amt, amount);
                assertEq(uint8(r), uint8(reason), "wrong reason");
                found = true;
            }
        }
        assertTrue(found, "no PaymentBlocked event");
        assertTrue(vault.requestIdUsed(id));
    }

    function test_unknownMerchant_blockedAndLogged() public {
        _expectBlocked("free-premium-data", 1e6, AgentVault.BlockReason.UnknownMerchant);
    }

    function test_merchantPerCallCap_blocks() public {
        _expectBlocked(PRICES, 3e6, AgentVault.BlockReason.OverMerchantPerCall);
    }

    function test_hardCap_blocks_evenBeforeApproval() public {
        _expectBlocked(REPORT, HARD_CAP + 1, AgentVault.BlockReason.OverHardCap);
    }

    function test_zeroAmount_blocks() public {
        _expectBlocked(PRICES, 0, AgentVault.BlockReason.ZeroAmount);
    }

    function test_merchantDailyCap_blocks() public {
        for (uint256 i; i < 10; i++) agentPay(PRICES, 2e6); // 20 USDC = merchant daily cap
        _expectBlocked(PRICES, 1, AgentVault.BlockReason.OverMerchantDaily);
    }

    function test_merchantDailyCap_resetsNextDay() public {
        for (uint256 i; i < 10; i++) agentPay(PRICES, 2e6);
        vm.warp(block.timestamp + 1 days);
        vm.prank(owner);
        vault.setAgent(agentKey, uint64(block.timestamp + 1 hours)); // renew the expiring key
        (, AgentVault.Outcome out) = agentPay(PRICES, 2e6);
        assertEq(uint8(out), uint8(AgentVault.Outcome.Paid));
    }

    function test_vaultDailyCap_countsPendingReservations() public {
        vm.prank(owner);
        vault.queueMerchant(REPORT, reportWallet, reportSigner, 50e6, 100e6, REPORT_ORIGIN);
        vm.warp(block.timestamp + DELAY);
        vm.prank(owner);
        vault.activateMerchant(REPORT);
        agentPay(REPORT, 40e6); // pending, reserved
        agentPay(REPORT, 40e6); // pending, reserved -> committed 80
        assertEq(vault.committedToday(), 80e6);
        _expectBlocked(REPORT, 25e6, AgentVault.BlockReason.OverDailyCap);
    }

    function test_paused_blocksPayments() public {
        vm.prank(owner);
        vault.pause();
        _expectBlocked(PRICES, 1e6, AgentVault.BlockReason.VaultPaused);
        vm.prank(owner);
        vault.unpause();
        (, AgentVault.Outcome out) = agentPay(PRICES, 1e6);
        assertEq(uint8(out), uint8(AgentVault.Outcome.Paid));
    }

    function test_merchantPaused_blocks() public {
        vm.prank(owner);
        vault.setMerchantPaused(PRICES, true);
        _expectBlocked(PRICES, 1e6, AgentVault.BlockReason.MerchantPaused);
    }

    function test_insufficientFunds_blocks() public {
        vm.prank(owner);
        vault.withdraw(owner, 499e6);
        _expectBlocked(PRICES, 2e6, AgentVault.BlockReason.InsufficientFunds);
    }

    /* ----------------------------------------------------------- approvals */

    function test_overThreshold_goesPending_andEscrows() public {
        uint256 availBefore = vault.available();
        (bytes32 id, AgentVault.Outcome out) = agentPay(REPORT, 18e6);
        assertEq(uint8(out), uint8(AgentVault.Outcome.Pending));
        assertEq(usdc.balanceOf(reportWallet), 0);
        assertEq(vault.reservedTotal(), 18e6);
        assertEq(vault.available(), availBefore - 18e6);
        (,,,,, AgentVault.RequestStatus st) = vault.requests(id);
        assertEq(uint8(st), uint8(AgentVault.RequestStatus.Pending));
    }

    function test_approve_exactMatch_pays() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.expectEmit(true, true, true, true);
        emit AgentVault.Paid(id, REPORT, reportWallet, 18e6, REASON, true);
        vm.prank(owner);
        vault.approve(id, REPORT, 18e6, REASON);
        assertEq(usdc.balanceOf(reportWallet), 18e6);
        assertEq(vault.reservedTotal(), 0);
        assertEq(vault.openRequests(), 0);
        assertEq(vault.spentToday(), 18e6);
    }

    function test_approve_mismatch_reverts() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.startPrank(owner);
        vm.expectRevert(AgentVault.ApprovalMismatch.selector);
        vault.approve(id, REPORT, 19e6, REASON);
        vm.expectRevert(AgentVault.ApprovalMismatch.selector);
        vault.approve(id, PRICES, 18e6, REASON);
        vm.expectRevert(AgentVault.ApprovalMismatch.selector);
        vault.approve(id, REPORT, 18e6, keccak256("other"));
        vm.stopPrank();
    }

    function test_approve_onlyOwner() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agentKey));
        vault.approve(id, REPORT, 18e6, REASON);
    }

    function test_approve_afterExpiry_reverts_andExpireReleases() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.warp(block.timestamp + TTL);
        vm.prank(owner);
        vm.expectRevert(AgentVault.RequestExpired.selector);
        vault.approve(id, REPORT, 18e6, REASON);
        vm.prank(stranger);
        vault.expire(id);
        assertEq(vault.reservedTotal(), 0);
        assertEq(vault.openRequests(), 0);
    }

    function test_expire_beforeTtl_reverts() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.expectRevert(AgentVault.RequestNotExpired.selector);
        vault.expire(id);
    }

    function test_reject_releases() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.prank(owner);
        vault.reject(id);
        assertEq(vault.reservedTotal(), 0);
        vm.prank(owner);
        vm.expectRevert(AgentVault.RequestNotPending.selector);
        vault.approve(id, REPORT, 18e6, REASON);
    }

    function test_maxThreeOpenRequests() public {
        agentPay(REPORT, 6e6);
        agentPay(REPORT, 6e6);
        agentPay(REPORT, 6e6);
        _expectBlocked(REPORT, 6e6, AgentVault.BlockReason.TooManyOpenRequests);
    }

    function test_approve_whenMerchantPausedSince_reverts() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.startPrank(owner);
        vault.setMerchantPaused(REPORT, true);
        vm.expectRevert(abi.encodeWithSelector(AgentVault.ApprovalNowViolates.selector, AgentVault.BlockReason.MerchantPaused));
        vault.approve(id, REPORT, 18e6, REASON);
        vm.stopPrank();
    }

    function test_approve_whenVaultPaused_reverts() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.startPrank(owner);
        vault.pause();
        vm.expectRevert(Pausable.EnforcedPause.selector);
        vault.approve(id, REPORT, 18e6, REASON);
        vm.stopPrank();
    }

    function test_withdraw_cannotTouchEscrow() public {
        agentPay(REPORT, 18e6);
        uint256 avail = vault.available();
        vm.prank(owner);
        vm.expectRevert(AgentVault.InsufficientAvailable.selector);
        vault.withdraw(owner, avail + 1);
    }

    /* ---------------------------------------------------------- agent keys */

    function test_expiredKey_reverts() public {
        vm.warp(block.timestamp + 12 hours);
        vm.prank(agentKey);
        vm.expectRevert(AgentVault.AgentKeyExpired.selector);
        vault.pay(PRICES, 1e6, nextReq(), REASON);
    }

    function test_revoke_isInstant() public {
        vm.prank(owner);
        vault.revokeAgent();
        vm.prank(agentKey);
        vm.expectRevert(AgentVault.NotAgent.selector);
        vault.pay(PRICES, 1e6, nextReq(), REASON);
    }

    function test_rotate_byRotator_only() public {
        address next = makeAddr("next");
        vm.prank(agentKey);
        vm.expectRevert(AgentVault.NotRotator.selector);
        vault.rotateAgent(next, uint64(block.timestamp + 1 hours));

        vm.expectEmit(true, true, true, true);
        emit AgentVault.KeyRotated(agentKey, next, uint64(block.timestamp + 1 hours), rotatorKey);
        vm.prank(rotatorKey);
        vault.rotateAgent(next, uint64(block.timestamp + 1 hours));
        assertEq(vault.agent(), next);

        // old key is dead immediately
        vm.prank(agentKey);
        vm.expectRevert(AgentVault.NotAgent.selector);
        vault.pay(PRICES, 1e6, nextReq(), REASON);
    }

    function test_rotate_rateLimited() public {
        vm.startPrank(rotatorKey);
        vault.rotateAgent(makeAddr("a1"), uint64(block.timestamp + 1 hours));
        vm.expectRevert(AgentVault.RotationTooSoon.selector);
        vault.rotateAgent(makeAddr("a2"), uint64(block.timestamp + 1 hours));
        vm.warp(block.timestamp + 2 minutes);
        vault.rotateAgent(makeAddr("a2"), uint64(block.timestamp + 1 hours));
        vm.stopPrank();
    }

    function test_rotate_cannotExceedMaxLifetime() public {
        vm.prank(rotatorKey);
        vm.expectRevert(AgentVault.ExpiryTooLong.selector);
        vault.rotateAgent(makeAddr("a1"), uint64(block.timestamp + 1 days + 1));
    }

    function test_rotate_cannotMakeOwnerOrRotatorTheAgent() public {
        vm.startPrank(rotatorKey);
        vm.expectRevert(AgentVault.BadAgentAddress.selector);
        vault.rotateAgent(owner, uint64(block.timestamp + 1 hours));
        vm.expectRevert(AgentVault.BadAgentAddress.selector);
        vault.rotateAgent(rotatorKey, uint64(block.timestamp + 1 hours));
        vm.stopPrank();
    }

    function test_rotate_topsUpGas_capped() public {
        address next = makeAddr("next");
        vm.prank(rotatorKey);
        vault.rotateAgent(next, uint64(block.timestamp + 1 hours));
        assertEq(next.balance, 0.01 ether);
        // daily gas cap 0.05 ether: five fresh keys get filled, the sixth gets nothing
        for (uint256 i = 1; i < 6; i++) {
            vm.warp(block.timestamp + 2 minutes);
            vm.prank(rotatorKey);
            vault.rotateAgent(makeAddr(string(abi.encode(i))), uint64(block.timestamp + 1 hours));
        }
        assertEq(vault.gasSentToday(), 0.05 ether);
    }

    function test_pendingSurvivesRotation() public {
        (bytes32 id,) = agentPay(REPORT, 18e6);
        vm.prank(rotatorKey);
        vault.rotateAgent(makeAddr("next"), uint64(block.timestamp + 1 hours));
        vm.prank(owner);
        vault.approve(id, REPORT, 18e6, REASON);
        assertEq(usdc.balanceOf(reportWallet), 18e6);
    }

    function test_rotatorRevocable() public {
        vm.prank(owner);
        vault.setRotator(address(0), 2 minutes, 1 days);
        vm.prank(rotatorKey);
        vm.expectRevert(AgentVault.NotRotator.selector);
        vault.rotateAgent(makeAddr("x"), uint64(block.timestamp + 1 hours));
    }

    /* ----------------------------------------------------------- merchants */

    function test_merchant_timelock() public {
        bytes32 news = "news";
        vm.startPrank(owner);
        vault.queueMerchant(news, makeAddr("nw"), makeAddr("ns"), 1e6, 5e6, "http://localhost:4102");
        vm.expectRevert(AgentVault.ChangeNotReady.selector);
        vault.activateMerchant(news);
        vm.warp(block.timestamp + DELAY);
        vault.activateMerchant(news);
        vm.stopPrank();
        assertTrue(vault.merchant(news).active);
        assertEq(vault.merchantCount(), 3);
    }

    function test_walletChange_isDelayed_oldWalletKeepsBeingPaid() public {
        address attacker = makeAddr("attacker");
        vm.prank(owner);
        vault.queueMerchant(PRICES, attacker, pricesSigner, 2e6, 20e6, PRICES_ORIGIN);
        agentPay(PRICES, 1e6);
        assertEq(usdc.balanceOf(pricesWallet), 1e6);
        assertEq(usdc.balanceOf(attacker), 0);
        vm.prank(owner);
        vault.cancelMerchantChange(PRICES);
        assertEq(vault.queuedChange(PRICES).eta, 0);
    }

    function test_merchantAdmin_onlyOwner() public {
        vm.startPrank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agentKey));
        vault.queueMerchant("evil", agentKey, agentKey, 1e6, 1e6, "http://evil");
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agentKey));
        vault.setMerchantPaused(PRICES, false);
        vm.stopPrank();
    }

    function test_lowerCaps_onlyLowers() public {
        vm.startPrank(owner);
        vault.lowerMerchantCaps(PRICES, 1e6, 10e6);
        vm.expectRevert(AgentVault.OnlyLowering.selector);
        vault.lowerMerchantCaps(PRICES, 3e6, 10e6);
        vm.stopPrank();
    }

    function test_requestMerchant_byAgent_rateLimited() public {
        vm.startPrank(agentKey);
        vm.expectEmit(true, false, true, true);
        emit AgentVault.MerchantRequested("weather", "http://localhost:4199", agentKey);
        vault.requestMerchant("weather", "http://localhost:4199");
        vm.expectRevert(AgentVault.MerchantRequestTooSoon.selector);
        vault.requestMerchant("weather2", "http://localhost:4198");
        vm.stopPrank();
        assertFalse(vault.merchant("weather").active);
    }

    function test_flagMerchant_mismatchPauses() public {
        bytes32 good = vault.computeFingerprint(PRICES_ORIGIN, pricesWallet, pricesSigner);
        bytes32 bad = vault.computeFingerprint(PRICES_ORIGIN, makeAddr("evil"), pricesSigner);
        vm.startPrank(agentKey);
        assertFalse(vault.flagMerchant(PRICES, good));
        assertTrue(vault.flagMerchant(PRICES, bad));
        vm.stopPrank();
        assertTrue(vault.merchant(PRICES).paused);
        _expectBlocked(PRICES, 1e6, AgentVault.BlockReason.MerchantPaused);
    }

    function test_rules_validation() public {
        vm.startPrank(owner);
        vm.expectRevert(AgentVault.InvalidRules.selector);
        vault.setRules(AgentVault.Rules(60e6, 50e6, 100e6, 1 hours, 3)); // threshold > hardCap
        vm.expectRevert(AgentVault.InvalidRules.selector);
        vault.setRules(AgentVault.Rules(5e6, 200e6, 100e6, 1 hours, 3)); // hardCap > daily
        vm.expectRevert(AgentVault.InvalidRules.selector);
        vault.setRules(AgentVault.Rules(5e6, 50e6, 100e6, 1 minutes, 3)); // ttl too short
        vm.expectRevert(AgentVault.InvalidRules.selector);
        vault.setRules(AgentVault.Rules(5e6, 50e6, 100e6, 1 hours, 0));
        vm.stopPrank();
        vm.prank(agentKey);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, agentKey));
        vault.setRules(AgentVault.Rules(50e6, 50e6, 100e6, 1 hours, 3));
    }

    /* ---------------------------------------------------------------- fuzz */

    /// Whatever the amount, the vault either pays (<= threshold & caps), escrows (<= hardCap) or blocks.
    function testFuzz_payOutcomeMatchesRules(uint256 amount) public {
        amount = bound(amount, 0, 200e6);
        uint256 before = usdc.balanceOf(reportWallet);
        (, AgentVault.Outcome out) = agentPay(REPORT, amount);
        if (amount == 0 || amount > 25e6) {
            assertEq(uint8(out), uint8(AgentVault.Outcome.Blocked));
        } else if (amount <= THRESHOLD) {
            assertEq(uint8(out), uint8(AgentVault.Outcome.Paid));
            assertEq(usdc.balanceOf(reportWallet), before + amount);
        } else {
            assertEq(uint8(out), uint8(AgentVault.Outcome.Pending));
            assertEq(usdc.balanceOf(reportWallet), before);
        }
    }

    /// Never more than the daily cap leaves the vault in one day, however the agent splits its calls.
    function testFuzz_dailyCapNeverExceeded(uint256[12] memory amounts) public {
        vm.prank(owner);
        vault.queueMerchant(REPORT, reportWallet, reportSigner, 50e6, 100e6, REPORT_ORIGIN);
        vm.warp(block.timestamp + DELAY);
        vm.prank(owner);
        vault.activateMerchant(REPORT);
        uint256 vaultBefore = usdc.balanceOf(address(vault));
        for (uint256 i; i < amounts.length; i++) {
            uint256 a = bound(amounts[i], 1, HARD_CAP);
            (bytes32 id, AgentVault.Outcome out) = agentPay(REPORT, a);
            if (out == AgentVault.Outcome.Pending) {
                vm.prank(owner);
                vault.approve(id, REPORT, a, keccak256("reason"));
            }
            assertLe(vault.committedToday(), DAILY_CAP);
        }
        assertLe(vaultBefore - usdc.balanceOf(address(vault)), DAILY_CAP);
    }

    /// A stranger can never move funds or change the agent.
    function testFuzz_strangerCannotPayOrRotate(address who, uint256 amount) public {
        vm.assume(who != agentKey && who != rotatorKey);
        vm.startPrank(who);
        vm.expectRevert(AgentVault.NotAgent.selector);
        vault.pay(PRICES, amount, nextReq(), REASON);
        vm.expectRevert(AgentVault.NotRotator.selector);
        vault.rotateAgent(who, uint64(block.timestamp + 1 hours));
        vm.stopPrank();
    }
}
