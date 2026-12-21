import {useEffect, useState} from 'react';
import {ethers} from 'ethers';
import {
    commitBid,
    endAuction,
    getBidderState,
    getErrorMessage,
    loadBidSecret,
    revealBid,
    withdraw
} from '../utils/EthersUtils.js';
import {useTransaction} from '../utils/useTransaction.js';
import {
    formatAddress,
    formatDate,
    formatDuration,
    formatEth,
    formatToken,
    getPhase,
    PHASE,
    sameAddress
} from '../utils/format.js';
import {TxStatus} from './TxStatus.jsx';

const PHASE_LABELS = {
    [PHASE.COMMIT]: 'Commit',
    [PHASE.REVEAL]: 'Reveal',
    [PHASE.ENDED]: 'Încheiată'
};

/**
 * O licitație: starea ei și acțiunile posibile pentru contul conectat,
 * în funcție de fază și de rol (vânzător / participant).
 * `version` crește la fiecare eveniment, ca starea contului să fie recitită.
 */
export const AuctionCard = ({auction, signer, now, version, token}) => {
    const account = signer.address;
    const phase = getPhase(auction, now);
    const isSeller = sameAddress(auction.seller, account);
    const [bidder, setBidder] = useState(null);
    const [readError, setReadError] = useState(null);
    const tx = useTransaction();

    useEffect(() => {
        let active = true;
        getBidderState(auction.address, account)
            .then((state) => active && setBidder(state))
            .catch((err) => active && setReadError(getErrorMessage(err)));
        return () => {
            active = false;
        };
    }, [auction.address, account, version]);

    const deadline = phase === PHASE.COMMIT ? auction.commitEnd : auction.revealEnd;

    return (
        <article className="auction-card">
            <header className="auction-header">
                <h3>{auction.item}</h3>
                <span className={`phase-badge phase-${phase}`}>{PHASE_LABELS[phase]}</span>
            </header>

            <dl className="auction-facts">
                <dt>Vânzător</dt>
                <dd><code title={auction.seller}>{formatAddress(auction.seller)}</code>{isSeller && ' (tu)'}</dd>
                <dt>{phase === PHASE.ENDED ? 'Reveal încheiat' : 'Faza se termină'}</dt>
                <dd>
                    {formatDate(deadline)}
                    {phase !== PHASE.ENDED && <span className="countdown"> · {formatDuration(deadline - now)}</span>}
                </dd>
                <dt>Oferte sigilate</dt>
                <dd>{auction.bidderCount}</dd>
                <dt>ETH în contract</dt>
                <dd>{formatEth(auction.balance)}</dd>
                {phase !== PHASE.COMMIT && (
                    <>
                        <dt>{auction.ended ? 'Câștigător' : 'Cea mai mare ofertă'}</dt>
                        <dd>
                            {auction.highestBidder === ethers.ZeroAddress
                                ? 'nicio ofertă dezvăluită'
                                : <>{formatEth(auction.highestBid)} · <code>{formatAddress(auction.highestBidder)}</code>
                                    {sameAddress(auction.highestBidder, account) && ' (tu)'}</>}
                        </dd>
                    </>
                )}
            </dl>

            {readError && <div className="error-box">{readError}</div>}
            {bidder && (
                <AuctionActions auction={auction} signer={signer} phase={phase}
                                isSeller={isSeller} bidder={bidder} tx={tx} token={token}/>
            )}
            <TxStatus status={tx.status} error={tx.error}/>

            <p className="auction-address">Contract <code>{auction.address}</code></p>
        </article>
    );
};

const AuctionActions = ({auction, signer, phase, isSeller, bidder, tx, token}) => {
    const stored = loadBidSecret(auction.address, signer.address);
    const actions = [];

    if (phase === PHASE.COMMIT && !isSeller && !bidder.committed) {
        actions.push(<CommitForm key="commit" auction={auction} signer={signer} tx={tx} token={token}/>);
    }

    if (bidder.committed) {
        actions.push(
            <div key="my-bid" className="my-bid">
                <b>Oferta ta:</b>{' '}
                {stored ? formatEth(stored.amount) : 'suma nu e salvată în acest browser'}
                {' · '}garanție {formatEth(bidder.deposit)}
                {' · '}{bidder.revealed ? 'dezvăluită' : 'sigilată'}
            </div>
        );
    }

    if (phase === PHASE.REVEAL && bidder.committed && !bidder.revealed) {
        actions.push(<RevealForm key="reveal" auction={auction} signer={signer} stored={stored} tx={tx}/>);
    }

    if (phase === PHASE.ENDED && !auction.ended) {
        actions.push(
            <button key="end" className="secondary-button" disabled={tx.busy}
                    onClick={() => tx.run('Închidere licitație', (s) => endAuction(signer, auction.address, s))}>
                Închide licitația
            </button>
        );
    }

    if (bidder.pendingReturn > 0n) {
        actions.push(
            <button key="withdraw" className="primary-button" disabled={tx.busy}
                    onClick={() => tx.run('Retragere', (s) => withdraw(signer, auction.address, s))}>
                Retrage {formatEth(bidder.pendingReturn)}
            </button>
        );
    }

    if (phase === PHASE.COMMIT && isSeller) {
        actions.push(<p key="seller" className="hint">Ești vânzătorul: nu poți licita aici.</p>);
    }
    if (phase === PHASE.ENDED && !bidder.committed && !isSeller) {
        actions.push(<p key="missed" className="hint">Nu ai participat la această licitație.</p>);
    }

    return actions.length > 0 ? <div className="auction-actions">{actions}</div> : null;
};

const CommitForm = ({auction, signer, tx, token}) => {
    const [amount, setAmount] = useState('');
    const [deposit, setDeposit] = useState('');

    const handleSubmit = (event) => {
        event.preventDefault();
        tx.run('Ofertă sigilată', (s) => commitBid(signer, auction.address, amount, deposit || amount, s));
    };

    return (
        <form className="bid-form" onSubmit={handleSubmit}>
            <div className="row">
                <div>
                    <label>Oferta (ETH)</label>
                    <input type="text" inputMode="decimal" placeholder="1" value={amount}
                           onChange={(e) => setAmount(e.target.value)}/>
                </div>
                <div>
                    <label>Garanția trimisă (ETH)</label>
                    <input type="text" inputMode="decimal" placeholder={amount || '≥ oferta'} value={deposit}
                           onChange={(e) => setDeposit(e.target.value)}/>
                </div>
            </div>
            <p className="hint">
                Pe lanț ajung doar hash-ul ofertei și garanția. O garanție mai mare decât oferta
                ascunde suma reală; diferența se retrage după reveal.
            </p>
            {token && (
                <p className="hint reward-hint">
                    Primești {formatToken(token.revealReward, token)} când îți dezvălui oferta;
                    câștigătorul primește încă {formatToken(token.winnerReward, token)}.
                </p>
            )}
            <button type="submit" className="primary-button" disabled={tx.busy || !amount}>
                Trimite oferta sigilată
            </button>
        </form>
    );
};

/** Reveal cu secretul salvat în browser sau, dacă lipsește, introdus manual. */
const RevealForm = ({auction, signer, stored, tx}) => {
    const [amount, setAmount] = useState('');
    const [secret, setSecret] = useState('');

    if (stored) {
        return (
            <button className="primary-button" disabled={tx.busy}
                    onClick={() => tx.run('Dezvăluire ofertă',
                        (s) => revealBid(signer, auction.address, stored.amount, stored.secret, s))}>
                Dezvăluie oferta de {formatEth(stored.amount)}
            </button>
        );
    }

    const handleSubmit = (event) => {
        event.preventDefault();
        tx.run('Dezvăluire ofertă', (s) => {
            let wei;
            try {
                wei = ethers.parseEther(amount.trim());
            } catch {
                throw new Error("Introdu suma ofertei în ETH.");
            }
            return revealBid(signer, auction.address, wei, secret.trim(), s);
        });
    };

    return (
        <form className="bid-form" onSubmit={handleSubmit}>
            <p className="hint">Secretul nu e salvat în acest browser. Introdu oferta și secretul.</p>
            <label>Oferta (ETH)</label>
            <input type="text" value={amount} onChange={(e) => setAmount(e.target.value)}/>
            <label>Secret (0x…)</label>
            <input type="text" value={secret} spellCheck={false} onChange={(e) => setSecret(e.target.value)}/>
            <button type="submit" className="primary-button" disabled={tx.busy || !amount || !secret}>
                Dezvăluie oferta
            </button>
        </form>
    );
};
