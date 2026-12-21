import {useCallback, useEffect, useMemo, useState} from 'react';
import {useWallet} from '../utils/WalletContext.js';
import {
    addTokenToMetaMask,
    advanceChainTime,
    connectWalletMetamask,
    FACTORY_ADDRESS,
    getAllAuctions,
    getBalance,
    getChainTime,
    getErrorMessage,
    getMaxTxCost,
    getPastEvents,
    getSignerFor,
    getTokenBalance,
    getTokenInfo,
    IS_LOCAL_CHAIN,
    setMaxTxCost,
    setupMetaMaskListeners,
    subscribeToEvents,
    TOKEN_ADDRESS
} from '../utils/EthersUtils.js';
import {formatAddress, formatEth, formatToken} from '../utils/format.js';
import {AuctionCard} from './AuctionCard.jsx';
import {CreateAuction} from './CreateAuction.jsx';
import {EventFeed} from './EventFeed.jsx';
import '../styles/Common.css';
import '../styles/Auction.css';

const MAX_EVENTS = 50;

/** Adaugă evenimente noi în jurnal, fără duplicate, cel mai nou primul. */
const mergeEvents = (current, incoming) => {
    const byKey = new Map(current.map((e) => [e.key, e]));
    incoming.forEach((e) => byKey.set(e.key, e));
    return [...byKey.values()]
        .sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex)
        .slice(0, MAX_EVENTS);
};

/** Pagina aplicației: butonul de conectare sau lista de licitații. */
export const Home = () => {
    const {wallet, initializeWallet} = useWallet();
    const [connecting, setConnecting] = useState(false);
    const [error, setError] = useState(null);

    // Alt cont selectat în MetaMask: se schimbă signer-ul.
    // Altă rețea: utilizatorul trebuie să se conecteze din nou.
    useEffect(() => {
        const handleAccountChanged = (account) => {
            if (!account) {
                initializeWallet(null);
                return;
            }
            getSignerFor(account).then(initializeWallet).catch(() => initializeWallet(null));
        };
        return setupMetaMaskListeners(handleAccountChanged, () => initializeWallet(null));
    }, [initializeWallet]);

    const handleConnect = async () => {
        setError(null);
        setConnecting(true);
        try {
            initializeWallet(await connectWalletMetamask());
        } catch (err) {
            console.error("Failed to connect wallet:", err);
            setError(getErrorMessage(err));
        } finally {
            setConnecting(false);
        }
    };

    if (!wallet) {
        return (
            <div className="connect-container">
                <div className="connect-card">
                    <h1>Licitații sigilate</h1>
                    <p className="subtitle">
                        Ofertele rămân secrete până la închidere: întâi trimiți hash-ul ofertei,
                        apoi o dezvălui.
                    </p>
                    <button className="primary-button" onClick={handleConnect} disabled={connecting}>
                        {connecting ? 'Se conectează…' : 'Conectare cu MetaMask'}
                    </button>
                    {error && <div className="error-box">{error}</div>}
                </div>
            </div>
        );
    }

    // key: la schimbarea contului, dashboard-ul pornește cu stare nouă.
    return <Dashboard key={wallet.address} signer={wallet}/>;
};

const Dashboard = ({signer}) => {
    const account = signer.address;
    const [auctions, setAuctions] = useState([]);
    const [balance, setBalance] = useState(null);
    const [token, setToken] = useState(null);
    const [tokenBalance, setTokenBalance] = useState(null);
    const [events, setEvents] = useState([]);
    const [version, setVersion] = useState(0);
    const [chainOffset, setChainOffset] = useState(0);
    const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
    const [error, setError] = useState(null);

    const refresh = useCallback(() =>
        Promise.all([getAllAuctions(), getBalance(account), getChainTime(), getTokenInfo(), getTokenBalance(account)])
            .then(([list, accountBalance, chainTime, tokenInfo, accountTokens]) => {
                setAuctions(list);
                setBalance(accountBalance);
                setToken(tokenInfo);
                setTokenBalance(accountTokens);
                // Pe Anvil, timpul lanțului poate fi avansat față de ceasul local.
                setChainOffset(Math.max(0, chainTime - Math.floor(Date.now() / 1000)));
                setVersion((v) => v + 1);
                setError(null);
            })
            .catch((err) => setError(getErrorMessage(err))),
    [account]);

    useEffect(() => {
        refresh();
    }, [refresh]);

    // Ceasul paginii, aliniat cu timpul lanțului: fazele se schimbă fără reîncărcare.
    useEffect(() => {
        const update = () => setNow(Math.floor(Date.now() / 1000) + chainOffset);
        update();
        const id = setInterval(update, 1000);
        return () => clearInterval(id);
    }, [chainOffset]);

    // Observer: istoricul evenimentelor și abonarea la cele noi, pentru factory,
    // token și toate licitațiile. La fiecare eveniment, starea se recitește.
    const addressesKey = [FACTORY_ADDRESS, TOKEN_ADDRESS, ...auctions.map((a) => a.address)].join(',');
    useEffect(() => {
        const addresses = addressesKey.split(',');
        let active = true;

        getPastEvents(addresses)
            .then((past) => active && setEvents((current) => mergeEvents(current, past)))
            .catch((err) => active && setError(getErrorMessage(err)));

        const unsubscribe = subscribeToEvents(addresses, (event) => {
            setEvents((current) => mergeEvents(current, [event]));
            refresh();
        });

        return () => {
            active = false;
            unsubscribe();
        };
    }, [addressesKey, refresh]);

    const itemsByAddress = useMemo(
        () => Object.fromEntries(auctions.map((a) => [a.address.toLowerCase(), a.item])),
        [auctions]
    );
    const newestFirst = useMemo(() => [...auctions].reverse(), [auctions]);

    return (
        <div className="app">
            <AccountBar account={account} balance={balance} token={token} tokenBalance={tokenBalance}
                        onTimeAdvanced={refresh}/>
            {error && <div className="error-box">{error}</div>}

            <div className="layout">
                <main>
                    <CreateAuction signer={signer}/>
                    <h2 className="section-title">Licitații ({auctions.length})</h2>
                    {auctions.length === 0 && <p className="hint">Nu există încă nicio licitație.</p>}
                    <div className="auction-list">
                        {newestFirst.map((auction) => (
                            <AuctionCard key={auction.address} auction={auction} signer={signer}
                                         now={now} version={version} token={token}/>
                        ))}
                    </div>
                </main>
                <aside>
                    <EventFeed events={events} itemsByAddress={itemsByAddress} token={token}/>
                </aside>
            </div>

            <p className="footer">
                Factory <code>{FACTORY_ADDRESS}</code> · Token <code>{TOKEN_ADDRESS}</code>
            </p>
        </div>
    );
};

/**
 * Contul conectat, soldul în ETH și în tokeni, limita de cost pentru tranzacții
 * și, pe Anvil, avansarea timpului.
 */
const AccountBar = ({account, balance, token, tokenBalance, onTimeAdvanced}) => {
    const [maxCost, setMaxCost] = useState(getMaxTxCost);
    const [costError, setCostError] = useState(false);
    const [timeError, setTimeError] = useState(null);

    const watchToken = () => {
        setTimeError(null);
        addTokenToMetaMask().catch((err) => setTimeError(getErrorMessage(err)));
    };

    const handleMaxCost = (value) => {
        setMaxCost(value);
        try {
            setMaxTxCost(value);
            setCostError(false);
        } catch {
            setCostError(true);
        }
    };

    const advance = async (seconds) => {
        setTimeError(null);
        try {
            await advanceChainTime(seconds);
            await onTimeAdvanced();
        } catch (err) {
            setTimeError(`Nu s-a putut avansa timpul pe Anvil: ${getErrorMessage(err)}`);
        }
    };

    return (
        <header className="account-bar">
            <h1>Licitații sigilate</h1>
            <div className="account-info">
                <span><code title={account}>{formatAddress(account)}</code></span>
                <span className="balance">{balance === null ? '…' : formatEth(balance)}</span>
                <span className="balance">{tokenBalance === null ? '…' : formatToken(tokenBalance, token)}</span>
                <button className="bar-button" onClick={watchToken} title="wallet_watchAsset (EIP-747)">
                    + MetaMask
                </button>
            </div>
            <label className="max-cost">
                Limită cost/tranzacție
                <input type="text" inputMode="decimal" value={maxCost}
                       className={costError ? 'invalid' : ''}
                       onChange={(e) => handleMaxCost(e.target.value)}/>
                ETH
            </label>
            {IS_LOCAL_CHAIN && (
                <div className="time-controls" title="Doar pe Anvil: evm_increaseTime + evm_mine">
                    Timp Anvil:
                    <button className="bar-button" onClick={() => advance(60)}>+1 min</button>
                    <button className="bar-button" onClick={() => advance(300)}>+5 min</button>
                </div>
            )}
            {timeError && <div className="error-box">{timeError}</div>}
        </header>
    );
};
