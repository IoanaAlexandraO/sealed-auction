import deployment from "../contracts/deployment.json";
import AuctionFactoryArtifact from "../contracts/AuctionFactory.json";
import SealedAuctionArtifact from "../contracts/SealedAuction.json";
import AuctionTokenArtifact from "../contracts/AuctionToken.json";
import {ethers} from 'ethers';

const FACTORY_ADDRESS = deployment.auctionFactory;
const FACTORY_ABI = AuctionFactoryArtifact.abi;
const AUCTION_ABI = SealedAuctionArtifact.abi;
const TOKEN_ADDRESS = deployment.auctionToken;
const TOKEN_ABI = AuctionTokenArtifact.abi;
const EXPECTED_CHAIN_ID = BigInt(deployment.chainId);
const FROM_BLOCK = deployment.fromBlock ?? 0;

const IS_LOCAL_CHAIN = Number(EXPECTED_CHAIN_ID) === 31337;
const LOCAL_RPC_URL = 'http://127.0.0.1:8545';

const KNOWN_NETWORKS = {
    31337: {
        chainId: '0x7a69',
        chainName: 'Anvil',
        rpcUrls: [LOCAL_RPC_URL],
        nativeCurrency: {name: 'Ether', symbol: 'ETH', decimals: 18}
    }
};

const factoryInterface = new ethers.Interface(FACTORY_ABI);
const auctionInterface = new ethers.Interface(AUCTION_ABI);
const tokenInterface = new ethers.Interface(TOKEN_ABI);

// Erorile tuturor contractelor, ca să poată fi decodate și erorile care ajung
// la apelant prin alt contract (de ex. InvalidDuration din SealedAuction, prin
// factory, sau NotAnAuction din factory, printr-o licitație).
const errorInterface = new ethers.Interface(
    [...FACTORY_ABI, ...AUCTION_ABI, ...TOKEN_ABI]
        .filter((item) => item.type === 'error')
        .filter((item, i, all) => all.findIndex((other) => other.name === item.name) === i)
);

let browserProvider = null;

const getProvider = () => {
    if (!window.ethereum) {
        throw new Error("MetaMask nu este instalat. Instalează MetaMask pentru a folosi aplicația.");
    }
    if (!browserProvider) {
        // cacheTimeout: -1 dezactivează cache-ul ethers pentru cereri identice
        // (implicit 250 ms): după o tranzacție, un eveniment sau avansarea
        // timpului, citirile și estimările trebuie să vină direct de la nod.
        browserProvider = new ethers.BrowserProvider(window.ethereum, undefined, {cacheTimeout: -1});
    }
    return browserProvider;
};

// Fără signer, contractul poate fi doar citit (funcții view, events).
// Cu signer, poate trimite și tranzacții.
const getFactory = (runner = getProvider()) => new ethers.Contract(FACTORY_ADDRESS, FACTORY_ABI, runner);
const getAuction = (address, runner = getProvider()) => new ethers.Contract(address, AUCTION_ABI, runner);
const getToken = (runner = getProvider()) => new ethers.Contract(TOKEN_ADDRESS, TOKEN_ABI, runner);

// ---------------------------------------------------------------------------
// Wallet și rețea
// ---------------------------------------------------------------------------

const getWalletChainId = async () => BigInt(await window.ethereum.request({method: 'eth_chainId'}));

const switchToExpectedChain = () => window.ethereum.request({
    method: 'wallet_switchEthereumChain',
    params: [{chainId: ethers.toQuantity(EXPECTED_CHAIN_ID)}]
});

const ensureCorrectNetwork = async () => {
    if (await getWalletChainId() === EXPECTED_CHAIN_ID) {
        return;
    }

    try {
        await switchToExpectedChain();
    } catch (error) {
        const code = error?.code ?? error?.data?.originalError?.code;
        const network = KNOWN_NETWORKS[Number(EXPECTED_CHAIN_ID)];
        if (code === 4902 && network) {
            // Rețeaua nu exista în MetaMask: o adăugăm, apoi cerem explicit
            // comutarea, pentru că unele versiuni o adaugă fără să comute.
            await window.ethereum.request({method: 'wallet_addEthereumChain', params: [network]});
            if (await getWalletChainId() !== EXPECTED_CHAIN_ID) {
                await switchToExpectedChain();
            }
        } else if (code === 4001) {
            throw new Error(`Schimbă rețeaua din MetaMask pe cea cu chain ID ${EXPECTED_CHAIN_ID}.`);
        } else {
            throw error;
        }
    }
    browserProvider = null;

    // Verificare finală: fără ea, aplicația ar continua pe rețeaua greșită
    // (de ex. mainnet), unde adresele contractelor nu înseamnă nimic.
    const chainId = await getWalletChainId();
    if (chainId !== EXPECTED_CHAIN_ID) {
        throw new Error(
            `MetaMask e conectat la rețeaua ${chainId}, nu la Anvil (chain ID ${EXPECTED_CHAIN_ID}). ` +
            `Selectează rețeaua Anvil în MetaMask pentru acest site și reîncarcă pagina.`
        );
    }
};

const assertContractDeployed = async () => {
    const code = await getProvider().getCode(FACTORY_ADDRESS);
    if (code === '0x') {
        throw new Error(
            `Nu există niciun AuctionFactory la ${FACTORY_ADDRESS} pe rețeaua ${EXPECTED_CHAIN_ID}. ` +
            `Rulează scriptul de deploy și reîncarcă pagina.`
        );
    }
};

const connectWalletMetamask = async () => {
    if (!window.ethereum) {
        throw new Error("MetaMask nu este instalat. Instalează MetaMask pentru a folosi aplicația.");
    }
    await window.ethereum.request({method: 'eth_requestAccounts'});
    await ensureCorrectNetwork();
    // MetaMask aprobă un site pentru anumite rețele. Dacă site-ul a fost
    // conectat pe altă rețea, cererea repetată pe Anvil acordă și permisiunea
    // pentru Anvil; fără ea, eth_sendTransaction e refuzat (eroarea 4100).
    await window.ethereum.request({method: 'eth_requestAccounts'});
    await assertContractDeployed();
    return getProvider().getSigner();
};

const getSignerFor = (address) => getProvider().getSigner(address);

const setupMetaMaskListeners = (onAccountChanged, onNetworkChanged) => {
    if (!window.ethereum) {
        return () => {};
    }

    const handleAccountsChanged = (accounts) => {
        onAccountChanged(accounts.length === 0 ? null : accounts[0]);
    };

    const handleChainChanged = (chainId) => {
        browserProvider = null;
        onNetworkChanged(chainId);
    };

    window.ethereum.on('accountsChanged', handleAccountsChanged);
    window.ethereum.on('chainChanged', handleChainChanged);

    return () => {
        window.ethereum.removeListener('accountsChanged', handleAccountsChanged);
        window.ethereum.removeListener('chainChanged', handleChainChanged);
    };
};

// ---------------------------------------------------------------------------
// Erori (control al stării tranzacțiilor)
// ---------------------------------------------------------------------------

const formatTime = (seconds) => new Date(Number(seconds) * 1000).toLocaleString('ro-RO');

const ERROR_MESSAGES = {
    TooEarly: (args) => `Prea devreme: acțiunea e permisă abia după ${formatTime(args[0])}.`,
    TooLate: (args) => `Prea târziu: termenul a expirat la ${formatTime(args[0])}.`,
    SellerCannotBid: () => "Vânzătorul nu poate licita la propria licitație.",
    AlreadyCommitted: () => "Ai trimis deja o ofertă la această licitație.",
    NoDeposit: () => "Garanția trebuie să fie mai mare decât 0.",
    InvalidCommitment: () => "Hash-ul ofertei nu poate fi zero.",
    NotCommitted: () => "Nu ai trimis nicio ofertă în faza de commit.",
    AlreadyRevealed: () => "Ți-ai dezvăluit deja oferta.",
    InvalidReveal: () => "Suma sau secretul nu se potrivesc cu oferta sigilată.",
    AuctionAlreadyEnded: () => "Licitația a fost deja închisă.",
    NothingToWithdraw: () => "Nu ai nimic de retras.",
    TransferFailed: () => "Transferul de ETH a eșuat.",
    InvalidDuration: () => "Duratele fazelor trebuie să fie mai mari decât 0.",
    InvalidSeller: () => "Adresa vânzătorului nu este validă.",
    EmptyItem: () => "Completează numele obiectului licitat.",
    UnknownAuction: (args) => `Licitația ${args[0]} nu a fost creată de acest factory.`,
    NotAnAuction: (args) => `Doar licitațiile create de factory pot primi recompense (apelant: ${args[0]}).`,
    OwnableUnauthorizedAccount: (args) => `Doar owner-ul tokenului poate emite APT (apelant: ${args[0]}).`,
    ERC20InsufficientBalance: () => "Nu ai destui tokeni APT."
};

const findRevertData = (error) => {
    const candidates = [
        error?.data,
        error?.info?.error?.data,
        error?.info?.error?.data?.data,
        error?.error?.data,
        error?.error?.data?.data
    ];
    return candidates.find((data) => typeof data === 'string' && data.startsWith('0x') && data.length >= 10);
};

const decodeContractError = (error) => {
    if (error?.revert?.name) {
        return error.revert;
    }
    const data = findRevertData(error);
    if (!data) return null;
    try {
        return errorInterface.parseError(data);
    } catch {
        return null;
    }
};

const getErrorMessage = (error) => {
    if (error?.code === 'ACTION_REJECTED') {
        return "Ai respins cererea în MetaMask.";
    }
    const walletCode = error?.error?.code ?? error?.info?.error?.code ?? error?.code;
    if (walletCode === 4100) {
        return "MetaMask nu a autorizat acest site să trimită tranzacții din contul curent pe rețeaua Anvil. " +
            "În MetaMask deschide conexiunea site-ului (iconița de sus), apasă Disconnect, " +
            "apoi reîncarcă pagina și conectează-te din nou cu rețeaua Anvil selectată.";
    }
    if (error?.code === 'INSUFFICIENT_FUNDS') {
        return "Fonduri insuficiente pentru valoarea trimisă și gas.";
    }
    // eth_call a întors "0x": la adresa apelată nu există contract pe nodul
    // la care e conectat MetaMask (deploy lipsă, Anvil repornit, alt RPC).
    if (error?.code === 'BAD_DATA' && error?.value === '0x') {
        return "Contractul nu există pe rețeaua la care e conectat MetaMask. Verifică că Anvil rulează, " +
            "că ai rulat scriptul de deploy după ultima pornire și că rețeaua din MetaMask are RPC-ul " +
            "http://127.0.0.1:8545. Apoi reîncarcă pagina.";
    }
    if (error?.code === 'TRANSACTION_REPLACED') {
        return error.cancelled
            ? "Tranzacția a fost anulată (înlocuită în MetaMask)."
            : "Tranzacția a fost înlocuită de alta (speed up în MetaMask).";
    }
    const decoded = decodeContractError(error);
    if (decoded && ERROR_MESSAGES[decoded.name]) {
        return ERROR_MESSAGES[decoded.name](decoded.args ?? []);
    }
    if (error?.code === 'CALL_EXCEPTION' && error?.receipt) {
        return `Tranzacția a fost inclusă în blocul ${error.receipt.blockNumber}, dar a eșuat (revert).`;
    }
    // "could not coalesce error": MetaMask a întors o eroare pe care ethers nu o
    // recunoaște. Mesajul util e în eroarea interioară.
    if (error?.code === 'UNKNOWN_ERROR' && error?.error) {
        const inner = error.error;
        const detail = inner.data?.message || inner.data?.originalError?.message || inner.message;
        const method = error.payload?.method ? ` (${error.payload.method})` : '';
        return `MetaMask a refuzat cererea${method}: ${detail || 'eroare necunoscută'}`;
    }
    return error?.shortMessage || error?.reason || error?.message || "Eroare necunoscută";
};

// ---------------------------------------------------------------------------
// Analiza gas-cost și trimiterea tranzacțiilor
// ---------------------------------------------------------------------------

// Marjă peste estimare, pentru gasLimit: o tranzacție poate consuma puțin mai
// mult decât la estimare dacă starea se schimbă între timp.
const GAS_LIMIT_MARGIN_PERCENT = 120n;

// Limita de cost a unei tranzacții (gas), stabilită de utilizator în pagină.
let maxTxCostWei = ethers.parseEther('0.05');

const getMaxTxCost = () => ethers.formatEther(maxTxCostWei);

const setMaxTxCost = (eth) => {
    maxTxCostWei = ethers.parseEther(eth);
};

/**
 * Trimite o tranzacție în pași, raportând fiecare pas prin onStatus:
 *  1. estimating: estimateGas simulează tranzacția (un revert apare deja aici,
 *     fără să se plătească gas);
 *  2. signing: gasLimit = estimare + 20%; costul maxim = gasLimit * maxFeePerGas
 *     trebuie să fie sub limita setată în pagină;
 *  3. pending: tranzacția a fost trimisă, se așteaptă includerea într-un bloc;
 *  4. confirmed: gas-ul folosit efectiv și costul real, din receipt.
 */
const sendTransaction = async (contract, method, args, {value = 0n} = {}, onStatus = () => {}) => {
    const fn = contract.getFunction(method);

    onStatus({stage: 'estimating'});
    const gasEstimate = await fn.estimateGas(...args, {value});
    const gasLimit = gasEstimate * GAS_LIMIT_MARGIN_PERCENT / 100n;

    const feeData = await contract.runner.provider.getFeeData();
    const pricePerGas = feeData.maxFeePerGas ?? feeData.gasPrice ?? 0n;
    const maxCost = gasLimit * pricePerGas;
    if (maxCost > maxTxCostWei) {
        throw new Error(
            `Costul maxim estimat (${ethers.formatEther(maxCost)} ETH) depășește ` +
            `limita setată (${ethers.formatEther(maxTxCostWei)} ETH).`
        );
    }

    const gas = {gasEstimate, gasLimit, pricePerGas, maxCost};
    onStatus({stage: 'signing', ...gas});
    const tx = await fn.send(...args, {value, gasLimit});

    onStatus({stage: 'pending', hash: tx.hash, ...gas});
    const receipt = await tx.wait();

    onStatus({
        stage: 'confirmed',
        hash: tx.hash,
        blockNumber: receipt.blockNumber,
        gasUsed: receipt.gasUsed,
        actualCost: receipt.fee,
        ...gas
    });
    return receipt;
};

// ---------------------------------------------------------------------------
// Citiri
// ---------------------------------------------------------------------------

const toAuctionDetails = (d) => ({
    address: d.auction,
    seller: d.seller,
    item: d.item,
    commitEnd: Number(d.commitEnd),
    revealEnd: Number(d.revealEnd),
    bidderCount: Number(d.bidderCount),
    highestBidder: d.highestBidder,
    highestBid: d.highestBid,
    ended: d.ended,
    balance: d.balance
});

/** Toate licitațiile, citite printr-un singur apel la factory. */
const getAllAuctions = async () => {
    const details = await getFactory().getAllAuctionDetails();
    return details.map(toAuctionDetails);
};

/** Starea contului conectat într-o licitație (citiri din mapping-uri publice). */
const getBidderState = async (auctionAddress, account) => {
    const auction = getAuction(auctionAddress);
    const [commitment, deposit, revealed, pendingReturn] = await Promise.all([
        auction.commitments(account),
        auction.deposits(account),
        auction.revealed(account),
        auction.pendingReturns(account)
    ]);
    return {committed: commitment !== ethers.ZeroHash, commitment, deposit, revealed, pendingReturn};
};

const getBalance = (account) => getProvider().getBalance(account);

// ---------------------------------------------------------------------------
// Token de fidelitate (ERC-20)
// ---------------------------------------------------------------------------

const getTokenBalance = (account) => getToken().balanceOf(account);

let tokenInfoPromise = null;

/** Simbolul, zecimalele și recompensele: nu se schimbă, deci se citesc o singură dată. */
const getTokenInfo = () => {
    if (!tokenInfoPromise) {
        const token = getToken();
        const factory = getFactory();
        tokenInfoPromise = Promise.all([
            token.symbol(),
            token.decimals(),
            factory.REVEAL_REWARD(),
            factory.WINNER_REWARD()
        ]).then(([symbol, decimals, revealReward, winnerReward]) => ({
            address: TOKEN_ADDRESS,
            symbol,
            decimals: Number(decimals),
            revealReward,
            winnerReward
        }));
        tokenInfoPromise.catch(() => {
            tokenInfoPromise = null;
        });
    }
    return tokenInfoPromise;
};

/** Cere MetaMask să afișeze tokenul APT în lista de active (EIP-747). */
const addTokenToMetaMask = async () => {
    const {symbol, decimals} = await getTokenInfo();
    return window.ethereum.request({
        method: 'wallet_watchAsset',
        params: {type: 'ERC20', options: {address: TOKEN_ADDRESS, symbol, decimals}}
    });
};

/** Timestamp-ul ultimului bloc: timpul "de pe lanț" după care se schimbă fazele. */
const getChainTime = async () => {
    const block = await getProvider().getBlock('latest');
    return block.timestamp;
};

// ---------------------------------------------------------------------------
// Oferte sigilate
// ---------------------------------------------------------------------------

/** Același hash ca SealedAuction.getHash, calculat local. */
const computeCommitment = (amountWei, secret, bidder) =>
    ethers.solidityPackedKeccak256(['uint256', 'bytes32', 'address'], [amountWei, secret, bidder]);

// Secretul e necesar în faza de reveal, deci se păstrează în browser.
const secretKey = (auctionAddress, account) =>
    `sealed-bid:${deployment.chainId}:${auctionAddress.toLowerCase()}:${account.toLowerCase()}`;

const saveBidSecret = (auctionAddress, account, bid) =>
    localStorage.setItem(secretKey(auctionAddress, account), JSON.stringify(bid));

const loadBidSecret = (auctionAddress, account) => {
    const raw = localStorage.getItem(secretKey(auctionAddress, account));
    if (!raw) return null;
    const {amount, secret} = JSON.parse(raw);
    return {amount: BigInt(amount), secret};
};

const parseEthAmount = (value, label) => {
    let wei;
    try {
        wei = ethers.parseEther(String(value).trim());
    } catch {
        throw new Error(`${label}: introdu o sumă validă în ETH.`);
    }
    if (wei <= 0n) throw new Error(`${label} trebuie să fie mai mare decât 0.`);
    return wei;
};

// ---------------------------------------------------------------------------
// Tranzacții
// ---------------------------------------------------------------------------

const createAuction = (signer, item, commitSeconds, revealSeconds, onStatus) => {
    if (!item.trim()) throw new Error("Completează numele obiectului licitat.");
    return sendTransaction(getFactory(signer), 'createAuction', [item.trim(), commitSeconds, revealSeconds], {}, onStatus);
};

/**
 * Generează un secret aleator, calculează hash-ul ofertei cu funcția pure
 * getHash a contractului (verificat și local) și trimite hash-ul cu garanția.
 */
const commitBid = async (signer, auctionAddress, amountEth, depositEth, onStatus) => {
    const amount = parseEthAmount(amountEth, 'Oferta');
    const deposit = parseEthAmount(depositEth, 'Garanția');
    if (deposit < amount) {
        throw new Error("Garanția trebuie să fie cel puțin egală cu oferta, altfel oferta va fi invalidă.");
    }

    const account = signer.address;
    const state = await getBidderState(auctionAddress, account);
    if (state.committed) throw new Error("Ai trimis deja o ofertă la această licitație.");

    const secret = ethers.hexlify(ethers.randomBytes(32));
    const commitment = await getAuction(auctionAddress).getHash(amount, secret, account);
    if (commitment !== computeCommitment(amount, secret, account)) {
        throw new Error("Hash-ul calculat local diferă de cel calculat de contract.");
    }

    // Salvat înainte de trimitere: dacă pagina se închide cât timp tranzacția
    // așteaptă, secretul nu se pierde.
    saveBidSecret(auctionAddress, account, {amount: amount.toString(), secret});
    return sendTransaction(getAuction(auctionAddress, signer), 'commitBid', [commitment], {value: deposit}, onStatus);
};

const revealBid = (signer, auctionAddress, amountWei, secret, onStatus) => {
    if (!ethers.isHexString(secret, 32)) throw new Error("Secretul trebuie să fie un hex de 32 de bytes (0x + 64 caractere).");
    return sendTransaction(getAuction(auctionAddress, signer), 'revealBid', [amountWei, secret], {}, onStatus);
};

const endAuction = (signer, auctionAddress, onStatus) =>
    sendTransaction(getAuction(auctionAddress, signer), 'endAuction', [], {}, onStatus);

const withdraw = (signer, auctionAddress, onStatus) =>
    sendTransaction(getAuction(auctionAddress, signer), 'withdraw', [], {}, onStatus);

// ---------------------------------------------------------------------------
// Events (Observer Pattern)
// ---------------------------------------------------------------------------

const parseLog = (log) => {
    const address = log.address.toLowerCase();
    const iface = address === FACTORY_ADDRESS.toLowerCase() ? factoryInterface
        : address === TOKEN_ADDRESS.toLowerCase() ? tokenInterface
            : auctionInterface;
    try {
        const parsed = iface.parseLog(log);
        if (!parsed) return null;
        const logIndex = log.index ?? log.logIndex;
        return {
            key: `${log.transactionHash}-${logIndex}`,
            name: parsed.name,
            args: parsed.args,
            address: log.address,
            blockNumber: log.blockNumber,
            logIndex,
            txHash: log.transactionHash
        };
    } catch {
        return null;
    }
};

/** Istoricul evenimentelor factory-ului și al licitațiilor, de la blocul de deploy. */
const getPastEvents = async (addresses) => {
    const logs = await getProvider().getLogs({address: addresses, fromBlock: FROM_BLOCK, toBlock: 'latest'});
    return logs.map(parseLog).filter(Boolean);
};

/**
 * Abonare la toate evenimentele emise de factory și de licitații: pagina
 * (observatorul) e notificată la fiecare eveniment, fără să citească starea
 * în buclă. Întoarce funcția de dezabonare.
 */
const subscribeToEvents = (addresses, onEvent) => {
    const provider = getProvider();
    const filter = {address: addresses};
    const handleLog = (log) => {
        const event = parseLog(log);
        if (event) onEvent(event);
    };
    provider.on(filter, handleLog);
    return () => provider.off(filter, handleLog);
};

// ---------------------------------------------------------------------------
// Doar pentru Anvil: avansarea timpului, ca fazele să poată fi demonstrate
// fără să aștepți. MetaMask nu trimite metodele evm_*, deci se apelează
// direct nodul local.
// ---------------------------------------------------------------------------

const advanceChainTime = async (seconds) => {
    const rpc = new ethers.JsonRpcProvider(LOCAL_RPC_URL);
    await rpc.send('evm_increaseTime', [seconds]);
    await rpc.send('evm_mine', []);
    rpc.destroy();
};

export {
    FACTORY_ADDRESS,
    TOKEN_ADDRESS,
    IS_LOCAL_CHAIN,
    getProvider,
    connectWalletMetamask,
    getSignerFor,
    setupMetaMaskListeners,
    getErrorMessage,
    getMaxTxCost,
    setMaxTxCost,
    getAllAuctions,
    getBidderState,
    getBalance,
    getTokenBalance,
    getTokenInfo,
    addTokenToMetaMask,
    getChainTime,
    loadBidSecret,
    createAuction,
    commitBid,
    revealBid,
    endAuction,
    withdraw,
    getPastEvents,
    subscribeToEvents,
    advanceChainTime
};
