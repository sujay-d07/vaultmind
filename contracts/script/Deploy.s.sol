// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentVault} from "../src/AgentVault.sol";
import {MockUSDC} from "../src/MockUSDC.sol";

/// @notice Deploys MockUSDC + AgentVault, funds the vault, sets the agent and rotator keys and queues the four demo
///         merchants (they become payable after the merchant delay; run Activate.s.sol then).
///
/// Env (all addresses; no private keys except PRIVATE_KEY for the deployer):
///   PRIVATE_KEY                       deployer, becomes owner during setup
///   OWNER                             optional final owner (2-step transfer; must call acceptOwnership)
///   AGENT, ROTATOR                    agent hot key and rotator key addresses
///   <M>_WALLET, <M>_SIGNER, <M>_ORIGIN for M in PRICES, NEWS, REPORT, TRADE
///   MERCHANT_DELAY (default 3600), AGENT_TTL (default 6h), VAULT_FUND_USDC (default 500), VAULT_FUND_ETH_WEI
contract Deploy is Script {
    // anvil default account 0 (public test key) must never deploy to a real network
    address internal constant ANVIL_0 = 0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266;

    struct M {
        bytes32 id;
        string key;
        uint256 perCall;
        uint256 daily;
        string defaultOrigin;
    }

    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        address deployer = vm.addr(pk);
        if (block.chainid != 31337) require(deployer != ANVIL_0, "refusing anvil default key on a public chain");

        address agent = vm.envAddress("AGENT");
        address rotator = vm.envAddress("ROTATOR");
        address finalOwner = vm.envOr("OWNER", deployer);
        uint64 delay = uint64(vm.envOr("MERCHANT_DELAY", uint256(3600)));
        uint64 agentTtl = uint64(vm.envOr("AGENT_TTL", uint256(6 hours)));
        uint256 fundUsdc = vm.envOr("VAULT_FUND_USDC", uint256(500)) * 1e6;
        uint256 fundEth = vm.envOr("VAULT_FUND_ETH_WEI", uint256(0.05 ether));

        M[4] memory ms = [
            M("prices", "PRICES", 1e6, 10e6, "http://localhost:4101"),
            M("news", "NEWS", 1e6, 10e6, "http://localhost:4102"),
            M("report", "REPORT", 25e6, 40e6, "http://localhost:4103"),
            M("trade", "TRADE", 2e6, 20e6, "http://localhost:4104")
        ];

        vm.startBroadcast(pk);
        MockUSDC usdc = new MockUSDC();
        AgentVault vault = new AgentVault(
            usdc,
            deployer,
            AgentVault.Rules({
                approvalThreshold: 5e6, // auto-pay up to 5 USDC (~₹425 at the demo rate)
                hardCap: 50e6,
                dailyCap: 100e6,
                approvalTtl: 1 hours,
                maxOpenRequests: 3
            }),
            delay,
            1 days, // max agent key lifetime
            0.002 ether, // gas top-up target per key
            0.02 ether // gas top-up daily cap
        );

        usdc.mint(deployer, fundUsdc + 1_000e6);
        usdc.approve(address(vault), fundUsdc);
        vault.deposit(fundUsdc);
        if (fundEth > 0) {
            (bool ok,) = address(vault).call{value: fundEth}("");
            require(ok, "eth fund failed");
        }

        vault.setRotator(rotator, 2 minutes, 1 days);
        vault.setAgent(agent, uint64(block.timestamp) + agentTtl);

        for (uint256 i; i < ms.length; i++) {
            vault.queueMerchant(
                ms[i].id,
                vm.envAddress(string.concat(ms[i].key, "_WALLET")),
                vm.envAddress(string.concat(ms[i].key, "_SIGNER")),
                ms[i].perCall,
                ms[i].daily,
                vm.envOr(string.concat(ms[i].key, "_ORIGIN"), ms[i].defaultOrigin)
            );
        }
        if (finalOwner != deployer) vault.transferOwnership(finalOwner);
        uint256 deployBlock = block.number;
        vm.stopBroadcast();

        string memory obj = "d";
        vm.serializeAddress(obj, "MockUSDC", address(usdc));
        vm.serializeAddress(obj, "AgentVault", address(vault));
        vm.serializeUint(obj, "chainId", block.chainid);
        string memory json = vm.serializeUint(obj, "deployBlock", deployBlock > 0 ? deployBlock - 1 : 0);
        string memory path = string.concat(vm.projectRoot(), "/../deployments/", vm.toString(block.chainid), ".json");
        vm.writeJson(json, path);
        console2.log("AgentVault", address(vault));
        console2.log("MockUSDC", address(usdc));
    }
}
