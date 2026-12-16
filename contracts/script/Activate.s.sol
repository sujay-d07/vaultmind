// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AgentVault} from "../src/AgentVault.sol";

/// @notice Owner activates every queued merchant whose timelock has passed. Env: PRIVATE_KEY (owner), VAULT.
contract Activate is Script {
    function run() external {
        uint256 pk = vm.envUint("PRIVATE_KEY");
        AgentVault vault = AgentVault(payable(vm.envAddress("VAULT")));
        bytes32[4] memory ids = [bytes32("prices"), bytes32("news"), bytes32("report"), bytes32("trade")];
        vm.startBroadcast(pk);
        for (uint256 i; i < ids.length; i++) {
            AgentVault.MerchantChange memory c = vault.queuedChange(ids[i]);
            if (c.eta != 0 && block.timestamp >= c.eta) {
                vault.activateMerchant(ids[i]);
                console2.log("activated", string(abi.encodePacked(ids[i])));
            }
        }
        vm.stopBroadcast();
    }
}
