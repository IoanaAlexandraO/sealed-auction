import {ethers} from 'ethers';
import {formatAddress, formatEth, formatToken} from '../utils/format.js';

const describe = (event, token) => {
    const a = event.args;
    switch (event.name) {
        case 'AuctionCreated':
            return <>Licitație nouă: <b>{a.item}</b>, vânzător <code>{formatAddress(a.seller)}</code></>;
        case 'BidCommitted':
            return <><code>{formatAddress(a.bidder)}</code> a trimis o ofertă sigilată (garanție {formatEth(a.deposit)})</>;
        case 'BidRevealed':
            return <><code>{formatAddress(a.bidder)}</code> a dezvăluit {formatEth(a.amount)}{!a.valid && ' (invalidă)'}</>;
        case 'HighestBidIncreased':
            return <>Ofertă maximă nouă: {formatEth(a.amount)} de la <code>{formatAddress(a.bidder)}</code></>;
        case 'AuctionEnded':
            return <>Licitație încheiată: câștigă <code>{formatAddress(a.winner)}</code> cu {formatEth(a.amount)}
                {a.forfeited > 0n && <>, garanții pierdute {formatEth(a.forfeited)}</>}</>;
        case 'RewardMinted':
            return <><code>{formatAddress(a.to)}</code> a primit {formatToken(a.amount, token)}
                {a.winner ? ' (câștigător)' : ' (ofertă dezvăluită)'}</>;
        case 'Transfer':
            return <><code>{formatAddress(a.from)}</code> a transferat {formatToken(a.value, token)} către <code>{formatAddress(a.to)}</code></>;
        case 'OwnershipTransferred':
            return <>Token {token?.symbol ?? 'APT'} creat; owner (singurul care poate emite) <code>{formatAddress(a.newOwner)}</code></>;
        case 'Withdrawn':
            return <><code>{formatAddress(a.account)}</code> a retras {formatEth(a.amount)}</>;
        default:
            return event.name;
    }
};

// Emiterile de tokeni (Transfer de la adresa 0) apar deja ca RewardMinted;
// Approval nu schimbă solduri.
const isShown = (event) =>
    event.name !== 'Approval' && !(event.name === 'Transfer' && event.args.from === ethers.ZeroAddress);

/** Jurnalul evenimentelor, cel mai nou primul. */
export const EventFeed = ({events, itemsByAddress, token}) => {
    const shown = events.filter(isShown);
    return (
    <section className="panel event-feed">
        <h2>Evenimente</h2>
        {shown.length === 0 && <p className="hint">Niciun eveniment încă.</p>}
        <ol>
            {shown.map((event) => (
                <li key={event.key}>
                    <span className="event-meta">
                        bloc {event.blockNumber}
                        {itemsByAddress[event.address.toLowerCase()] && <> · {itemsByAddress[event.address.toLowerCase()]}</>}
                    </span>
                    <span className="event-name">{event.name}</span>
                    <span>{describe(event, token)}</span>
                </li>
            ))}
        </ol>
    </section>
    );
};
