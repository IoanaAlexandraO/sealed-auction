// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {Test} from "forge-std/Test.sol";
import {AuctionFactory} from "../src/AuctionFactory.sol";
import {SealedAuction} from "../src/SealedAuction.sol";
import {AuctionToken} from "../src/AuctionToken.sol";

contract AuctionFactoryTest is Test {
    AuctionFactory internal factory;

    address internal seller1 = makeAddr("seller1");
    address internal seller2 = makeAddr("seller2");
    address internal bidder = makeAddr("bidder");
    address internal bidder2 = makeAddr("bidder2");

    function setUp() public {
        factory = new AuctionFactory();
        vm.deal(bidder, 10 ether);
        vm.deal(bidder2, 10 ether);
    }

    function _commit(SealedAuction auction, address who, uint256 amount, bytes32 secret, uint256 deposit) internal {
        bytes32 commitment = auction.getHash(amount, secret, who);
        vm.prank(who);
        auction.commitBid{value: deposit}(commitment);
    }

    function _reveal(SealedAuction auction, address who, uint256 amount, bytes32 secret) internal {
        vm.prank(who);
        auction.revealBid(amount, secret);
    }

    function _create(address seller, string memory item) internal returns (SealedAuction) {
        vm.prank(seller);
        return SealedAuction(factory.createAuction(item, 1 days, 1 days));
    }

    function test_CreateAuctionDeploysAndRegisters() public {
        SealedAuction auction = _create(seller1, "Tablou");

        assertEq(factory.getAuctionCount(), 1);
        assertEq(factory.allAuctions(0), address(auction));

        (address seller, uint256 createdAt, bool exists) = factory.auctionInfo(address(auction));
        assertEq(seller, seller1);
        assertEq(createdAt, block.timestamp);
        assertTrue(exists);

        // vânzătorul este cel care a apelat factory-ul, nu factory-ul însuși
        assertEq(auction.seller(), seller1);
        assertEq(auction.item(), "Tablou");
        assertEq(auction.commitEnd(), block.timestamp + 1 days);
        assertEq(auction.revealEnd(), block.timestamp + 2 days);
    }

    function test_CreateAuctionEmitsEvent() public {
        vm.expectEmit(false, true, false, true, address(factory));
        emit AuctionFactory.AuctionCreated(
            address(0), seller1, "Tablou", block.timestamp + 1 days, block.timestamp + 2 days
        );
        _create(seller1, "Tablou");
    }

    function test_CreateAuctionRevertsOnEmptyItem() public {
        vm.prank(seller1);
        vm.expectRevert(AuctionFactory.EmptyItem.selector);
        factory.createAuction("", 1 days, 1 days);
    }

    /// Eroarea din constructorul SealedAuction ajunge până la apelant.
    function test_CreateAuctionBubblesUpInvalidDuration() public {
        vm.prank(seller1);
        vm.expectRevert(SealedAuction.InvalidDuration.selector);
        factory.createAuction("Tablou", 0, 1 days);
    }

    function test_AuctionsAreGroupedBySeller() public {
        SealedAuction a1 = _create(seller1, "A");
        SealedAuction a2 = _create(seller2, "B");
        SealedAuction a3 = _create(seller1, "C");

        address[] memory bySeller1 = factory.getAuctionsBySeller(seller1);
        assertEq(bySeller1.length, 2);
        assertEq(bySeller1[0], address(a1));
        assertEq(bySeller1[1], address(a3));

        address[] memory bySeller2 = factory.getAuctionsBySeller(seller2);
        assertEq(bySeller2.length, 1);
        assertEq(bySeller2[0], address(a2));

        assertEq(factory.getAllAuctions().length, 3);
    }

    function test_GetAuctionDetailsReadsAuctionState() public {
        SealedAuction auction = _create(seller1, "Tablou");
        bytes32 secret = keccak256("s");
        bytes32 commitment = auction.getHash(1 ether, secret, bidder);
        vm.prank(bidder);
        auction.commitBid{value: 2 ether}(commitment);

        AuctionFactory.AuctionDetails memory d = factory.getAuctionDetails(address(auction));
        assertEq(d.auction, address(auction));
        assertEq(d.seller, seller1);
        assertEq(d.item, "Tablou");
        assertEq(uint256(d.phase), uint256(SealedAuction.Phase.Commit));
        assertEq(d.bidderCount, 1);
        assertEq(d.balance, 2 ether);
        assertEq(d.highestBidder, address(0));

        vm.warp(auction.commitEnd());
        vm.prank(bidder);
        auction.revealBid(1 ether, secret);

        d = factory.getAuctionDetails(address(auction));
        assertEq(uint256(d.phase), uint256(SealedAuction.Phase.Reveal));
        assertEq(d.highestBidder, bidder);
        assertEq(d.highestBid, 1 ether);

        vm.warp(auction.revealEnd());
        auction.endAuction();

        d = factory.getAuctionDetails(address(auction));
        assertEq(uint256(d.phase), uint256(SealedAuction.Phase.Ended));
        assertTrue(d.ended);
    }

    function test_GetAuctionDetailsRevertsForUnknownAuction() public {
        address unknown = makeAddr("unknown");
        vm.expectRevert(abi.encodeWithSelector(AuctionFactory.UnknownAuction.selector, unknown));
        factory.getAuctionDetails(unknown);
    }

    function test_GetAllAuctionDetails() public {
        _create(seller1, "A");
        _create(seller2, "B");

        AuctionFactory.AuctionDetails[] memory all = factory.getAllAuctionDetails();
        assertEq(all.length, 2);
        assertEq(all[0].item, "A");
        assertEq(all[0].seller, seller1);
        assertEq(all[1].item, "B");
        assertEq(all[1].seller, seller2);
    }

    /// Licitația creată de factory funcționează complet: vânzătorul își primește banii.
    function test_CreatedAuctionFullFlow() public {
        SealedAuction auction = _create(seller1, "Tablou");
        bytes32 secret = keccak256("s");

        bytes32 commitment = auction.getHash(1 ether, secret, bidder);
        vm.prank(bidder);
        auction.commitBid{value: 3 ether}(commitment);
        vm.warp(auction.commitEnd());
        vm.prank(bidder);
        auction.revealBid(1 ether, secret);
        vm.warp(auction.revealEnd());
        auction.endAuction();

        vm.prank(seller1);
        auction.withdraw();
        vm.prank(bidder);
        auction.withdraw();

        assertEq(seller1.balance, 1 ether);
        assertEq(bidder.balance, 9 ether);
        assertEq(address(auction).balance, 0);
    }

    // ----------------------------------------------------------- recompense

    function test_FactoryOwnsTheToken() public view {
        AuctionToken token = factory.token();
        assertEq(token.owner(), address(factory));
        assertEq(token.symbol(), "APT");
    }

    function test_CreatedAuctionUsesFactoryForRewards() public {
        SealedAuction auction = _create(seller1, "Tablou");
        assertEq(address(auction.rewards()), address(factory));
    }

    /// Licitație → factory → token: fiecare reveal valid primește REVEAL_REWARD,
    /// câștigătorul primește în plus WINNER_REWARD.
    function test_RewardsForRevealAndWinner() public {
        SealedAuction auction = _create(seller1, "Tablou");
        AuctionToken token = factory.token();
        _commit(auction, bidder, 1 ether, keccak256("a"), 1 ether);
        _commit(auction, bidder2, 2 ether, keccak256("b"), 2 ether);
        vm.warp(auction.commitEnd());

        vm.expectEmit(true, true, false, true, address(factory));
        emit AuctionFactory.RewardMinted(address(auction), bidder, factory.REVEAL_REWARD(), false);
        _reveal(auction, bidder, 1 ether, keccak256("a"));
        _reveal(auction, bidder2, 2 ether, keccak256("b"));

        assertEq(token.balanceOf(bidder), factory.REVEAL_REWARD());
        assertEq(token.balanceOf(bidder2), factory.REVEAL_REWARD());

        vm.warp(auction.revealEnd());
        vm.expectEmit(true, true, false, true, address(factory));
        emit AuctionFactory.RewardMinted(address(auction), bidder2, factory.WINNER_REWARD(), true);
        auction.endAuction();

        assertEq(token.balanceOf(bidder2), factory.REVEAL_REWARD() + factory.WINNER_REWARD());
        assertEq(token.balanceOf(bidder), factory.REVEAL_REWARD());
        assertEq(token.balanceOf(seller1), 0);
    }

    function test_NoRewardForInvalidBid() public {
        SealedAuction auction = _create(seller1, "Tablou");
        _commit(auction, bidder, 5 ether, keccak256("a"), 1 ether); // oferta > garanția
        vm.warp(auction.commitEnd());
        _reveal(auction, bidder, 5 ether, keccak256("a"));

        assertEq(factory.token().balanceOf(bidder), 0);
    }

    function test_NoWinnerRewardWithoutReveals() public {
        SealedAuction auction = _create(seller1, "Tablou");
        _commit(auction, bidder, 1 ether, keccak256("a"), 1 ether); // nu dezvăluie
        vm.warp(auction.revealEnd());
        auction.endAuction();

        assertEq(factory.token().totalSupply(), 0);
    }

    /// Doar licitațiile create de factory pot cere recompense.
    function test_RewardsRevertForNonAuctionCaller() public {
        vm.prank(bidder);
        vm.expectRevert(abi.encodeWithSelector(AuctionFactory.NotAnAuction.selector, bidder));
        factory.rewardReveal(bidder);

        vm.prank(bidder);
        vm.expectRevert(abi.encodeWithSelector(AuctionFactory.NotAnAuction.selector, bidder));
        factory.rewardWinner(bidder);
    }

    /// O licitație creată în afara factory-ului, care pretinde că folosește
    /// factory-ul pentru recompense, nu poate emite tokeni: reveal-ul eșuează.
    function test_ForeignAuctionCannotMint() public {
        SealedAuction foreign = new SealedAuction(seller1, "Fals", 1 days, 1 days, factory);
        _commit(foreign, bidder, 1 ether, keccak256("a"), 1 ether);
        vm.warp(foreign.commitEnd());

        vm.prank(bidder);
        vm.expectRevert(abi.encodeWithSelector(AuctionFactory.NotAnAuction.selector, address(foreign)));
        foreign.revealBid(1 ether, keccak256("a"));
    }
}
