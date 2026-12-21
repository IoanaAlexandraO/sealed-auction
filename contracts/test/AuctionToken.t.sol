// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {Test} from "forge-std/Test.sol";
import {IERC20Errors} from "@openzeppelin/contracts/interfaces/IERC6093.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {AuctionToken} from "../src/AuctionToken.sol";

contract AuctionTokenTest is Test {
    AuctionToken internal token;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");

    function setUp() public {
        token = new AuctionToken(owner);
        vm.prank(owner);
        token.mint(alice, 100 ether);
    }

    function test_Metadata() public view {
        assertEq(token.name(), "Auction Points");
        assertEq(token.symbol(), "APT");
        assertEq(token.decimals(), 18);
        assertEq(token.owner(), owner);
    }

    function test_MintByOwner() public {
        vm.prank(owner);
        token.mint(bob, 25 ether);

        assertEq(token.balanceOf(bob), 25 ether);
        assertEq(token.totalSupply(), 125 ether);
    }

    function test_MintRevertsForNonOwner() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        token.mint(alice, 1 ether);
    }

    function test_Transfer() public {
        vm.prank(alice);
        token.transfer(bob, 40 ether);

        assertEq(token.balanceOf(alice), 60 ether);
        assertEq(token.balanceOf(bob), 40 ether);
    }

    function test_TransferRevertsOnInsufficientBalance() public {
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(IERC20Errors.ERC20InsufficientBalance.selector, bob, 0, 1 ether));
        token.transfer(alice, 1 ether);
    }

    function test_ApproveAndTransferFrom() public {
        vm.prank(alice);
        token.approve(bob, 30 ether);
        assertEq(token.allowance(alice, bob), 30 ether);

        vm.prank(bob);
        token.transferFrom(alice, bob, 30 ether);

        assertEq(token.balanceOf(bob), 30 ether);
        assertEq(token.allowance(alice, bob), 0);
    }
}
