// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// Token de fidelitate (ERC-20) pentru participanții la licitații.
/// Owner-ul este AuctionFactory: doar el poate emite tokeni, la cererea
/// licitațiilor pe care le-a creat.
contract AuctionToken is ERC20, Ownable {
    constructor(address initialOwner) ERC20("Auction Points", "APT") Ownable(initialOwner) {}

    function mint(address to, uint256 amount) external onlyOwner {
        _mint(to, amount);
    }
}
