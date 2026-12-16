// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @notice Testnet-only USDC stand-in (6 decimals) with a capped public faucet.
contract MockUSDC is ERC20, Ownable {
    uint256 public constant MAX_FAUCET = 10_000e6;

    constructor() ERC20("Mock USDC", "USDC") Ownable(msg.sender) {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    /// @notice Mint up to 10,000 USDC to the caller (testnet only).
    function faucet(uint256 amount) external {
        require(amount <= MAX_FAUCET, "faucet limit");
        _mint(msg.sender, amount);
    }

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
