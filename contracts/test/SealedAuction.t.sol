// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {Test} from "forge-std/Test.sol";
import {SealedAuction} from "../src/SealedAuction.sol";
import {IAuctionRewards} from "../src/IAuctionRewards.sol";

/// Încearcă să reintre în withdraw() când primește ETH.
contract ReentrantBidder {
    SealedAuction internal auction;
    uint256 public reentryAttempts;

    constructor(SealedAuction _auction) {
        auction = _auction;
    }

    function commit(bytes32 commitment) external payable {
        auction.commitBid{value: msg.value}(commitment);
    }

    function reveal(uint256 amount, bytes32 secret) external {
        auction.revealBid(amount, secret);
    }

    function attack() external {
        auction.withdraw();
    }

    receive() external payable {
        if (reentryAttempts == 0) {
            reentryAttempts++;
            try auction.withdraw() {} catch {}
        }
    }
}

/// Refuză orice transfer de ETH.
contract RejectingBidder {
    SealedAuction internal auction;

    constructor(SealedAuction _auction) {
        auction = _auction;
    }

    function commit(bytes32 commitment) external payable {
        auction.commitBid{value: msg.value}(commitment);
    }

    function reveal(uint256 amount, bytes32 secret) external {
        auction.revealBid(amount, secret);
    }

    function withdraw() external {
        auction.withdraw();
    }
}

contract SealedAuctionTest is Test {
    SealedAuction internal auction;

    address internal seller = makeAddr("seller");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    uint256 internal constant COMMIT_DURATION = 1 days;
    uint256 internal constant REVEAL_DURATION = 1 days;

    bytes32 internal constant ALICE_SECRET = keccak256("alice-secret");
    bytes32 internal constant BOB_SECRET = keccak256("bob-secret");
    bytes32 internal constant CAROL_SECRET = keccak256("carol-secret");

    function setUp() public {
        auction = new SealedAuction(seller, "Tablou", COMMIT_DURATION, REVEAL_DURATION, IAuctionRewards(address(0)));
        vm.deal(alice, 100 ether);
        vm.deal(bob, 100 ether);
        vm.deal(carol, 100 ether);
    }

    // ------------------------------------------------------------- helpers

    function _commit(address bidder, uint256 amount, bytes32 secret, uint256 deposit) internal {
        bytes32 commitment = auction.getHash(amount, secret, bidder);
        vm.prank(bidder);
        auction.commitBid{value: deposit}(commitment);
    }

    function _reveal(address bidder, uint256 amount, bytes32 secret) internal {
        vm.prank(bidder);
        auction.revealBid(amount, secret);
    }

    function _toReveal() internal {
        vm.warp(auction.commitEnd());
    }

    function _toEnd() internal {
        vm.warp(auction.revealEnd());
    }

    function _withdraw(address account) internal returns (uint256 received) {
        uint256 before = account.balance;
        vm.prank(account);
        auction.withdraw();
        received = account.balance - before;
    }

    // ---------------------------------------------------------- constructor

    function test_ConstructorSetsState() public view {
        assertEq(auction.seller(), seller);
        assertEq(auction.item(), "Tablou");
        assertEq(auction.commitEnd(), block.timestamp + COMMIT_DURATION);
        assertEq(auction.revealEnd(), block.timestamp + COMMIT_DURATION + REVEAL_DURATION);
        assertEq(uint256(auction.currentPhase()), uint256(SealedAuction.Phase.Commit));
    }

    function test_ConstructorRevertsOnZeroSeller() public {
        vm.expectRevert(SealedAuction.InvalidSeller.selector);
        new SealedAuction(address(0), "x", 1, 1, IAuctionRewards(address(0)));
    }

    function test_ConstructorRevertsOnZeroDuration() public {
        vm.expectRevert(SealedAuction.InvalidDuration.selector);
        new SealedAuction(seller, "x", 0, 1, IAuctionRewards(address(0)));
        vm.expectRevert(SealedAuction.InvalidDuration.selector);
        new SealedAuction(seller, "x", 1, 0, IAuctionRewards(address(0)));
    }

    // --------------------------------------------------------------- commit

    function test_CommitStoresHashAndDeposit() public {
        bytes32 commitment = auction.getHash(1 ether, ALICE_SECRET, alice);

        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.BidCommitted(alice, commitment, 3 ether);
        _commit(alice, 1 ether, ALICE_SECRET, 3 ether);

        assertEq(auction.commitments(alice), commitment);
        assertEq(auction.deposits(alice), 3 ether);
        assertEq(auction.unrevealedDeposits(), 3 ether);
        assertEq(auction.bidderCount(), 1);
        assertEq(auction.contractBalance(), 3 ether);
    }

    function test_CommitRevertsWithoutDeposit() public {
        vm.prank(alice);
        vm.expectRevert(SealedAuction.NoDeposit.selector);
        auction.commitBid(bytes32(uint256(1)));
    }

    /// Un hash zero ar lăsa participantul neînregistrat: ar putea trimite din nou
    /// și prima garanție s-ar pierde.
    function test_CommitRevertsWithZeroCommitment() public {
        vm.prank(alice);
        vm.expectRevert(SealedAuction.InvalidCommitment.selector);
        auction.commitBid{value: 1 ether}(bytes32(0));

        assertEq(auction.bidderCount(), 0);
        assertEq(auction.contractBalance(), 0);

        // Poate licita apoi normal, cu un hash valid.
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        assertEq(auction.bidderCount(), 1);
        assertEq(auction.deposits(alice), 1 ether);
    }

    function test_CommitRevertsTwice() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        vm.prank(alice);
        vm.expectRevert(SealedAuction.AlreadyCommitted.selector);
        auction.commitBid{value: 1 ether}(bytes32(uint256(1)));
    }

    function test_CommitRevertsForSeller() public {
        vm.deal(seller, 1 ether);
        vm.prank(seller);
        vm.expectRevert(SealedAuction.SellerCannotBid.selector);
        auction.commitBid{value: 1 ether}(bytes32(uint256(1)));
    }

    function test_CommitRevertsAfterCommitPhase() public {
        _toReveal();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SealedAuction.TooLate.selector, auction.commitEnd()));
        auction.commitBid{value: 1 ether}(bytes32(uint256(1)));
    }

    // --------------------------------------------------------------- reveal

    function test_RevealRevertsDuringCommitPhase() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SealedAuction.TooEarly.selector, auction.commitEnd()));
        auction.revealBid(1 ether, ALICE_SECRET);
    }

    function test_RevealRevertsAfterRevealPhase() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        _toEnd();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(SealedAuction.TooLate.selector, auction.revealEnd()));
        auction.revealBid(1 ether, ALICE_SECRET);
    }

    function test_RevealRevertsWithWrongSecret() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        _toReveal();
        vm.prank(alice);
        vm.expectRevert(SealedAuction.InvalidReveal.selector);
        auction.revealBid(1 ether, BOB_SECRET);
    }

    function test_RevealRevertsWithWrongAmount() public {
        _commit(alice, 1 ether, ALICE_SECRET, 2 ether);
        _toReveal();
        vm.prank(alice);
        vm.expectRevert(SealedAuction.InvalidReveal.selector);
        auction.revealBid(2 ether, ALICE_SECRET);
    }

    function test_RevealRevertsWithoutCommit() public {
        _toReveal();
        vm.prank(alice);
        vm.expectRevert(SealedAuction.NotCommitted.selector);
        auction.revealBid(1 ether, ALICE_SECRET);
    }

    function test_RevealRevertsTwice() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        _toReveal();
        _reveal(alice, 1 ether, ALICE_SECRET);
        vm.prank(alice);
        vm.expectRevert(SealedAuction.AlreadyRevealed.selector);
        auction.revealBid(1 ether, ALICE_SECRET);
    }

    /// Nimeni nu poate dezvălui commitment-ul altcuiva: hash-ul include adresa.
    function test_CopiedCommitmentCannotBeRevealedByOthers() public {
        bytes32 aliceCommitment = auction.getHash(1 ether, ALICE_SECRET, alice);
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        vm.prank(bob);
        auction.commitBid{value: 1 ether}(aliceCommitment);

        _toReveal();
        vm.prank(bob);
        vm.expectRevert(SealedAuction.InvalidReveal.selector);
        auction.revealBid(1 ether, ALICE_SECRET);
    }

    function test_RevealSetsHighestBidAndRefundsExcess() public {
        _commit(alice, 1 ether, ALICE_SECRET, 3 ether);
        _toReveal();

        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.HighestBidIncreased(alice, 1 ether);
        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.BidRevealed(alice, 1 ether, true);
        _reveal(alice, 1 ether, ALICE_SECRET);

        assertEq(auction.highestBidder(), alice);
        assertEq(auction.highestBid(), 1 ether);
        assertEq(auction.pendingReturns(alice), 2 ether);
        assertEq(auction.unrevealedDeposits(), 0);
    }

    function test_HigherBidOutbidsPrevious() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        _commit(bob, 2 ether, BOB_SECRET, 5 ether);
        _toReveal();
        _reveal(alice, 1 ether, ALICE_SECRET);
        _reveal(bob, 2 ether, BOB_SECRET);

        assertEq(auction.highestBidder(), bob);
        assertEq(auction.highestBid(), 2 ether);
        assertEq(auction.pendingReturns(alice), 1 ether); // oferta ei e eliberată
        assertEq(auction.pendingReturns(bob), 3 ether); // garanția minus oferta
    }

    function test_LowerBidIsFullyRefunded() public {
        _commit(alice, 2 ether, ALICE_SECRET, 2 ether);
        _commit(bob, 1 ether, BOB_SECRET, 4 ether);
        _toReveal();
        _reveal(alice, 2 ether, ALICE_SECRET);
        _reveal(bob, 1 ether, BOB_SECRET);

        assertEq(auction.highestBidder(), alice);
        assertEq(auction.pendingReturns(bob), 4 ether);
    }

    /// La egalitate câștigă cine a dezvăluit primul.
    function test_TieKeepsFirstRevealer() public {
        _commit(alice, 1 ether, ALICE_SECRET, 1 ether);
        _commit(bob, 1 ether, BOB_SECRET, 1 ether);
        _toReveal();
        _reveal(alice, 1 ether, ALICE_SECRET);
        _reveal(bob, 1 ether, BOB_SECRET);

        assertEq(auction.highestBidder(), alice);
        assertEq(auction.pendingReturns(bob), 1 ether);
    }

    /// Ofertă mai mare decât garanția: invalidă, garanția se returnează integral.
    function test_BidAboveDepositIsInvalid() public {
        _commit(alice, 5 ether, ALICE_SECRET, 1 ether);
        _toReveal();

        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.BidRevealed(alice, 5 ether, false);
        _reveal(alice, 5 ether, ALICE_SECRET);

        assertEq(auction.highestBidder(), address(0));
        assertEq(auction.pendingReturns(alice), 1 ether);
    }

    // ------------------------------------------------------------------ end

    function test_EndAuctionRevertsBeforeRevealEnd() public {
        _toReveal();
        vm.expectRevert(abi.encodeWithSelector(SealedAuction.TooEarly.selector, auction.revealEnd()));
        auction.endAuction();
    }

    function test_EndAuctionRevertsTwice() public {
        _toEnd();
        auction.endAuction();
        vm.expectRevert(SealedAuction.AuctionAlreadyEnded.selector);
        auction.endAuction();
    }

    function test_EndAuctionWithoutBids() public {
        _toEnd();
        auction.endAuction();
        assertTrue(auction.ended());
        assertEq(auction.highestBidder(), address(0));
        assertEq(auction.pendingReturns(seller), 0);
    }

    /// Garanțiile celor care nu dezvăluie ajung la vânzător.
    function test_UnrevealedDepositsAreForfeitedToSeller() public {
        _commit(alice, 1 ether, ALICE_SECRET, 2 ether);
        _commit(bob, 3 ether, BOB_SECRET, 3 ether); // bob nu dezvăluie
        _toReveal();
        _reveal(alice, 1 ether, ALICE_SECRET);
        _toEnd();

        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.AuctionEnded(alice, 1 ether, 3 ether);
        auction.endAuction();

        assertEq(auction.pendingReturns(seller), 4 ether);
        assertEq(auction.pendingReturns(bob), 0);
    }

    // ------------------------------------------------------------- withdraw

    function test_WithdrawRevertsWithNothingPending() public {
        vm.prank(alice);
        vm.expectRevert(SealedAuction.NothingToWithdraw.selector);
        auction.withdraw();
    }

    function test_WithdrawCanHappenDuringReveal() public {
        _commit(alice, 1 ether, ALICE_SECRET, 3 ether);
        _toReveal();
        _reveal(alice, 1 ether, ALICE_SECRET);

        vm.expectEmit(true, false, false, true, address(auction));
        emit SealedAuction.Withdrawn(alice, 2 ether);
        assertEq(_withdraw(alice), 2 ether);
        assertEq(auction.pendingReturns(alice), 0);
    }

    /// Scenariu complet: la final contractul rămâne cu sold 0.
    function test_FullAuctionFlow() public {
        _commit(alice, 1 ether, ALICE_SECRET, 2 ether);
        _commit(bob, 3 ether, BOB_SECRET, 4 ether);
        _commit(carol, 2 ether, CAROL_SECRET, 2 ether);
        assertEq(auction.contractBalance(), 8 ether);

        _toReveal();
        assertEq(uint256(auction.currentPhase()), uint256(SealedAuction.Phase.Reveal));
        _reveal(alice, 1 ether, ALICE_SECRET);
        _reveal(bob, 3 ether, BOB_SECRET);
        _reveal(carol, 2 ether, CAROL_SECRET);

        _toEnd();
        assertEq(uint256(auction.currentPhase()), uint256(SealedAuction.Phase.Ended));
        auction.endAuction();

        assertEq(auction.highestBidder(), bob);
        assertEq(_withdraw(alice), 2 ether);
        assertEq(_withdraw(bob), 1 ether);
        assertEq(_withdraw(carol), 2 ether);
        assertEq(_withdraw(seller), 3 ether);
        assertEq(auction.contractBalance(), 0);
    }

    function test_WithdrawIsNotReentrant() public {
        ReentrantBidder attacker = new ReentrantBidder(auction);
        vm.deal(address(attacker), 0);
        bytes32 commitment = auction.getHash(1 ether, ALICE_SECRET, address(attacker));
        attacker.commit{value: 2 ether}(commitment);
        _commit(bob, 1 ether, BOB_SECRET, 5 ether);

        _toReveal();
        attacker.reveal(1 ether, ALICE_SECRET);

        attacker.attack();

        assertEq(attacker.reentryAttempts(), 1);
        assertEq(address(attacker).balance, 1 ether); // doar surplusul, o singură dată
        assertEq(auction.contractBalance(), 6 ether);
    }

    function test_WithdrawRevertsWhenTransferFails() public {
        RejectingBidder rejecting = new RejectingBidder(auction);
        bytes32 commitment = auction.getHash(1 ether, ALICE_SECRET, address(rejecting));
        rejecting.commit{value: 2 ether}(commitment);

        _toReveal();
        rejecting.reveal(1 ether, ALICE_SECRET);

        vm.expectRevert(SealedAuction.TransferFailed.selector);
        rejecting.withdraw();
        assertEq(auction.pendingReturns(address(rejecting)), 1 ether); // suma nu se pierde
    }

    // ----------------------------------------------------------------- fuzz

    /// Pentru orice oferte și garanții, ETH-ul din contract se împarte exact
    /// între participanți și vânzător.
    function testFuzz_FundsAreConserved(uint96 aliceBid, uint96 aliceExtra, uint96 bobBid, uint96 bobExtra)
        public
    {
        aliceBid = uint96(bound(aliceBid, 1, 10 ether));
        bobBid = uint96(bound(bobBid, 1, 10 ether));
        aliceExtra = uint96(bound(aliceExtra, 0, 10 ether));
        bobExtra = uint96(bound(bobExtra, 0, 10 ether));

        _commit(alice, aliceBid, ALICE_SECRET, uint256(aliceBid) + aliceExtra);
        _commit(bob, bobBid, BOB_SECRET, uint256(bobBid) + bobExtra);
        uint256 total = auction.contractBalance();

        _toReveal();
        _reveal(alice, aliceBid, ALICE_SECRET);
        _reveal(bob, bobBid, BOB_SECRET);
        _toEnd();
        auction.endAuction();

        uint256 paidOut = _withdraw(seller);
        assertEq(paidOut, auction.highestBid());
        if (auction.pendingReturns(alice) > 0) paidOut += _withdraw(alice);
        if (auction.pendingReturns(bob) > 0) paidOut += _withdraw(bob);

        assertEq(paidOut, total);
        assertEq(auction.contractBalance(), 0);
        assertEq(auction.highestBid(), aliceBid >= bobBid ? aliceBid : bobBid);
    }
}
