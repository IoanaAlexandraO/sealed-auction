// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {IAuctionRewards} from "./IAuctionRewards.sol";

/// Licitație cu oferte sigilate (commit–reveal).
///
/// 1. Commit: fiecare participant trimite hash-ul ofertei,
///    keccak256(abi.encodePacked(amount, secret, bidder)), împreună cu o garanție
///    în ETH (deposit >= amount). Garanția poate fi mai mare decât oferta,
///    ca suma trimisă să nu dezvăluie oferta reală.
/// 2. Reveal: participantul trimite amount și secret; contractul verifică hash-ul.
/// 3. Ended: oricine apelează endAuction(). Vânzătorul primește oferta câștigătoare
///    plus garanțiile celor care nu și-au dezvăluit oferta (penalizare).
///    Toate sumele se retrag prin withdraw() (Withdrawal Pattern).
///
/// Opțional, un contract IAuctionRewards (AuctionFactory) dă recompense în
/// tokeni la fiecare reveal valid și câștigătorului.
contract SealedAuction {
    enum Phase {
        Commit,
        Reveal,
        Ended
    }

    address public immutable seller;
    string public item;
    uint256 public immutable commitEnd;
    uint256 public immutable revealEnd;
    /// address(0) dacă licitația nu dă recompense.
    IAuctionRewards public immutable rewards;

    mapping(address => bytes32) public commitments;
    mapping(address => uint256) public deposits;
    mapping(address => bool) public revealed;
    /// Sume pe care fiecare adresă le poate retrage (Withdrawal Pattern).
    mapping(address => uint256) public pendingReturns;

    address public highestBidder;
    uint256 public highestBid;
    uint256 public unrevealedDeposits;
    uint256 public bidderCount;
    bool public ended;

    event BidCommitted(address indexed bidder, bytes32 commitment, uint256 deposit);
    event BidRevealed(address indexed bidder, uint256 amount, bool valid);
    event HighestBidIncreased(address indexed bidder, uint256 amount);
    event AuctionEnded(address indexed winner, uint256 amount, uint256 forfeited);
    event Withdrawn(address indexed account, uint256 amount);

    error TooEarly(uint256 time);
    error TooLate(uint256 time);
    error SellerCannotBid();
    error AlreadyCommitted();
    error NoDeposit();
    error InvalidCommitment();
    error NotCommitted();
    error AlreadyRevealed();
    error InvalidReveal();
    error AuctionAlreadyEnded();
    error NothingToWithdraw();
    error TransferFailed();
    error InvalidDuration();
    error InvalidSeller();

    modifier onlyBefore(uint256 time) {
        if (block.timestamp >= time) revert TooLate(time);
        _;
    }

    modifier onlyAfter(uint256 time) {
        if (block.timestamp < time) revert TooEarly(time);
        _;
    }

    modifier notSeller() {
        if (msg.sender == seller) revert SellerCannotBid();
        _;
    }

    constructor(
        address _seller,
        string memory _item,
        uint256 commitDuration,
        uint256 revealDuration,
        IAuctionRewards _rewards
    ) {
        if (_seller == address(0)) revert InvalidSeller();
        if (commitDuration == 0 || revealDuration == 0) revert InvalidDuration();

        seller = _seller;
        item = _item;
        commitEnd = block.timestamp + commitDuration;
        revealEnd = commitEnd + revealDuration;
        rewards = _rewards;
    }

    // ---------------------------------------------------------------- commit

    /// Trimite hash-ul ofertei și garanția (msg.value). Hash-ul zero e refuzat:
    /// în `commitments`, zero înseamnă că participantul nu a trimis nicio ofertă.
    function commitBid(bytes32 commitment) external payable onlyBefore(commitEnd) notSeller {
        if (commitment == bytes32(0)) revert InvalidCommitment();
        if (commitments[msg.sender] != bytes32(0)) revert AlreadyCommitted();
        if (msg.value == 0) revert NoDeposit();

        commitments[msg.sender] = commitment;
        deposits[msg.sender] = msg.value;
        unrevealedDeposits += msg.value;
        bidderCount++;

        emit BidCommitted(msg.sender, commitment, msg.value);
    }

    // ---------------------------------------------------------------- reveal

    /// Dezvăluie oferta. Dacă hash-ul nu se potrivește, tranzacția eșuează
    /// (participantul poate reîncerca). O ofertă mai mare decât garanția
    /// este invalidă: garanția se returnează integral, dar oferta nu contează.
    function revealBid(uint256 amount, bytes32 secret) external onlyAfter(commitEnd) onlyBefore(revealEnd) {
        bytes32 commitment = commitments[msg.sender];
        if (commitment == bytes32(0)) revert NotCommitted();
        if (revealed[msg.sender]) revert AlreadyRevealed();
        if (getHash(amount, secret, msg.sender) != commitment) revert InvalidReveal();

        revealed[msg.sender] = true;
        uint256 deposit = deposits[msg.sender];
        unrevealedDeposits -= deposit;

        bool valid = amount > 0 && amount <= deposit;
        if (valid && _placeBid(msg.sender, amount)) {
            // câștigătorul curent: îi rămâne blocată doar oferta, restul e retragibil
            _credit(msg.sender, deposit - amount);
        } else {
            _credit(msg.sender, deposit);
        }

        emit BidRevealed(msg.sender, amount, valid);

        // Apel extern la final, după actualizarea stării (Checks-Effects-Interactions).
        if (valid && address(rewards) != address(0)) {
            rewards.rewardReveal(msg.sender);
        }
    }

    // ------------------------------------------------------------------- end

    /// Închide licitația. Vânzătorul primește oferta câștigătoare și garanțiile
    /// nedezvăluite, retragibile prin withdraw().
    function endAuction() external onlyAfter(revealEnd) {
        if (ended) revert AuctionAlreadyEnded();
        ended = true;

        uint256 forfeited = unrevealedDeposits;
        unrevealedDeposits = 0;
        _credit(seller, highestBid + forfeited);

        emit AuctionEnded(highestBidder, highestBid, forfeited);

        if (highestBidder != address(0) && address(rewards) != address(0)) {
            rewards.rewardWinner(highestBidder);
        }
    }

    /// Withdrawal Pattern: fiecare își retrage singur sumele datorate.
    /// Checks-Effects-Interactions: soldul e pus pe 0 înainte de transfer.
    function withdraw() external {
        uint256 amount = pendingReturns[msg.sender];
        if (amount == 0) revert NothingToWithdraw();

        pendingReturns[msg.sender] = 0;

        (bool success,) = payable(msg.sender).call{value: amount}("");
        if (!success) revert TransferFailed();

        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------ view / pure

    /// Hash-ul unei oferte. Include adresa participantului, ca nimeni să nu
    /// poată copia commitment-ul altcuiva. Folosită și din frontend.
    function getHash(uint256 amount, bytes32 secret, address bidder) public pure returns (bytes32) {
        return keccak256(abi.encodePacked(amount, secret, bidder));
    }

    function currentPhase() external view returns (Phase) {
        if (block.timestamp < commitEnd) return Phase.Commit;
        if (block.timestamp < revealEnd) return Phase.Reveal;
        return Phase.Ended;
    }

    function contractBalance() external view returns (uint256) {
        return address(this).balance;
    }

    // -------------------------------------------------------------- internal

    /// Actualizează oferta maximă. Fostul câștigător își poate retrage oferta.
    function _placeBid(address bidder, uint256 amount) internal returns (bool) {
        if (amount <= highestBid) return false;

        if (highestBidder != address(0)) {
            _credit(highestBidder, highestBid);
        }
        highestBidder = bidder;
        highestBid = amount;

        emit HighestBidIncreased(bidder, amount);
        return true;
    }

    function _credit(address account, uint256 amount) private {
        if (amount > 0) pendingReturns[account] += amount;
    }
}
