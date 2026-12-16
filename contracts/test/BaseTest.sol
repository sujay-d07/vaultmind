// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

abstract contract BaseTest is Test {
    MockUSDC internal usdc;
    AgentVault internal vault;

    address internal owner = makeAddr("owner");
    address internal agentKey = makeAddr("agent");
    address internal rotatorKey = makeAddr("rotator");
    address internal stranger = makeAddr("stranger");

    address internal pricesWallet = makeAddr("pricesWallet");
    address internal pricesSigner = makeAddr("pricesSigner");
    address internal reportWallet = makeAddr("reportWallet");
    address internal reportSigner = makeAddr("reportSigner");

    bytes32 internal constant PRICES = "prices";
    bytes32 internal constant REPORT = "report";
    string internal constant PRICES_ORIGIN = "http://localhost:4101";
    string internal constant REPORT_ORIGIN = "http://localhost:4103";

    uint256 internal constant THRESHOLD = 5e6; // 5 USDC auto-pay ceiling
    uint256 internal constant HARD_CAP = 50e6;
    uint256 internal constant DAILY_CAP = 100e6;
    uint64 internal constant TTL = 1 hours;
    uint64 internal constant DELAY = 1 hours;

    uint256 internal reqNonce;

    function setUp() public virtual {
        vm.warp(1_800_000_000);
        usdc = new MockUSDC();
        AgentVault.Rules memory r = AgentVault.Rules({
            approvalThreshold: THRESHOLD,
            hardCap: HARD_CAP,
            dailyCap: DAILY_CAP,
            approvalTtl: TTL,
            maxOpenRequests: 3
        });
        vault = new AgentVault(usdc, owner, r, DELAY, 1 days, 0.01 ether, 0.05 ether);
        vm.deal(address(vault), 1 ether);

        usdc.mint(owner, 1_000e6);
        vm.startPrank(owner);
        usdc.approve(address(vault), type(uint256).max);
        vault.deposit(500e6);
        vault.setAgent(agentKey, uint64(block.timestamp + 12 hours));
        vault.setRotator(rotatorKey, 2 minutes, 1 days);
        vault.queueMerchant(PRICES, pricesWallet, pricesSigner, 2e6, 20e6, PRICES_ORIGIN);
        vault.queueMerchant(REPORT, reportWallet, reportSigner, 25e6, 40e6, REPORT_ORIGIN);
        vm.warp(block.timestamp + DELAY);
        vault.activateMerchant(PRICES);
        vault.activateMerchant(REPORT);
        vm.stopPrank();
    }

    function nextReq() internal returns (bytes32) {
        return keccak256(abi.encode("req", ++reqNonce));
    }

    function agentPay(bytes32 merchantId, uint256 amount) internal returns (bytes32 id, AgentVault.Outcome out) {
        id = nextReq();
        vm.prank(agentKey);
        out = vault.pay(merchantId, amount, id, keccak256("reason"));
    }
}
