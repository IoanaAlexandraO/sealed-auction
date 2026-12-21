// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

/// Recompense pentru participanții la licitații. O licitație apelează aceste
/// funcții; implementarea (AuctionFactory) decide ce token și ce sumă se dau.
interface IAuctionRewards {
    /// Apelată când un participant își dezvăluie o ofertă validă.
    function rewardReveal(address bidder) external;

    /// Apelată la încheierea licitației, pentru câștigător.
    function rewardWinner(address winner) external;
}
