// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {SealedAuction} from "./SealedAuction.sol";
import {AuctionToken} from "./AuctionToken.sol";
import {IAuctionRewards} from "./IAuctionRewards.sol";

/// Creează și ține evidența licitațiilor SealedAuction.
///
/// Interacțiunea dintre contracte:
///  - createAuction() deployează un contract nou (new SealedAuction);
///  - getAuctionDetails() apelează funcțiile view ale licitației, ca frontend-ul
///    să obțină toată starea unei licitații dintr-un singur apel;
///  - licitațiile apelează înapoi factory-ul (IAuctionRewards), care emite
///    tokeni de fidelitate AuctionToken (ERC-20).
contract AuctionFactory is IAuctionRewards {
    /// Recompense în APT (18 zecimale, ca ETH).
    uint256 public constant REVEAL_REWARD = 10 ether;
    uint256 public constant WINNER_REWARD = 50 ether;

    AuctionToken public immutable token;

    struct AuctionInfo {
        address seller;
        uint256 createdAt;
        bool exists;
    }

    /// Starea unei licitații, citită din contractul SealedAuction.
    struct AuctionDetails {
        address auction;
        address seller;
        string item;
        uint256 commitEnd;
        uint256 revealEnd;
        SealedAuction.Phase phase;
        uint256 bidderCount;
        address highestBidder;
        uint256 highestBid;
        bool ended;
        uint256 balance;
    }

    address[] public allAuctions;
    mapping(address => address[]) internal auctionsBySeller;
    mapping(address => AuctionInfo) public auctionInfo;

    event AuctionCreated(
        address indexed auction, address indexed seller, string item, uint256 commitEnd, uint256 revealEnd
    );

    event RewardMinted(address indexed auction, address indexed to, uint256 amount, bool winner);

    error UnknownAuction(address auction);
    error EmptyItem();
    error NotAnAuction(address caller);

    modifier onlyExistingAuction(address auction) {
        if (!auctionInfo[auction].exists) revert UnknownAuction(auction);
        _;
    }

    /// Recompensele pot fi cerute doar de licitațiile create de acest factory.
    modifier onlyAuction() {
        if (!auctionInfo[msg.sender].exists) revert NotAnAuction(msg.sender);
        _;
    }

    /// Factory-ul își deployează tokenul și devine owner-ul lui.
    constructor() {
        token = new AuctionToken(address(this));
    }

    /// Creează o licitație în care msg.sender este vânzătorul.
    function createAuction(string calldata item, uint256 commitDuration, uint256 revealDuration)
        external
        returns (address)
    {
        if (bytes(item).length == 0) revert EmptyItem();

        SealedAuction auction = new SealedAuction(msg.sender, item, commitDuration, revealDuration, this);
        address auctionAddress = address(auction);

        allAuctions.push(auctionAddress);
        auctionsBySeller[msg.sender].push(auctionAddress);
        auctionInfo[auctionAddress] = AuctionInfo({seller: msg.sender, createdAt: block.timestamp, exists: true});

        emit AuctionCreated(auctionAddress, msg.sender, item, auction.commitEnd(), auction.revealEnd());
        return auctionAddress;
    }

    // ---------------------------------------------------------- recompense

    function rewardReveal(address bidder) external onlyAuction {
        _reward(bidder, REVEAL_REWARD, false);
    }

    function rewardWinner(address winner) external onlyAuction {
        _reward(winner, WINNER_REWARD, true);
    }

    function _reward(address to, uint256 amount, bool winner) private {
        emit RewardMinted(msg.sender, to, amount, winner);
        token.mint(to, amount);
    }

    // ---------------------------------------------------------------- view

    function getAllAuctions() external view returns (address[] memory) {
        return allAuctions;
    }

    function getAuctionsBySeller(address seller) external view returns (address[] memory) {
        return auctionsBySeller[seller];
    }

    function getAuctionCount() external view returns (uint256) {
        return allAuctions.length;
    }

    function getAuctionDetails(address auction)
        public
        view
        onlyExistingAuction(auction)
        returns (AuctionDetails memory)
    {
        SealedAuction a = SealedAuction(auction);
        return AuctionDetails({
            auction: auction,
            seller: a.seller(),
            item: a.item(),
            commitEnd: a.commitEnd(),
            revealEnd: a.revealEnd(),
            phase: a.currentPhase(),
            bidderCount: a.bidderCount(),
            highestBidder: a.highestBidder(),
            highestBid: a.highestBid(),
            ended: a.ended(),
            balance: a.contractBalance()
        });
    }

    /// Detaliile tuturor licitațiilor, pentru lista din frontend.
    function getAllAuctionDetails() external view returns (AuctionDetails[] memory details) {
        details = new AuctionDetails[](allAuctions.length);
        for (uint256 i = 0; i < allAuctions.length; i++) {
            details[i] = getAuctionDetails(allAuctions[i]);
        }
    }
}
