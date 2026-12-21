import {ethers} from 'ethers';

export const formatAddress = (address) =>
    address ? `${address.substring(0, 6)}…${address.substring(address.length - 4)}` : '';

export const sameAddress = (a, b) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

/** Wei → ETH, cu cel mult `decimals` zecimale. */
export const formatEth = (wei, decimals = 4) => {
    const value = Number(ethers.formatEther(wei ?? 0n));
    return `${value.toLocaleString('ro-RO', {maximumFractionDigits: decimals})} ETH`;
};

/** Sumă de tokeni (unități minime) → text, de ex. "10 APT". */
export const formatToken = (amount, token, decimals = 2) => {
    const value = Number(ethers.formatUnits(amount ?? 0n, token?.decimals ?? 18));
    return `${value.toLocaleString('ro-RO', {maximumFractionDigits: decimals})} ${token?.symbol ?? 'APT'}`;
};

export const formatGas = (gas) => Number(gas).toLocaleString('ro-RO');

export const formatDuration = (seconds) => {
    if (seconds <= 0) return '0s';
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = Math.floor(seconds % 60);
    if (h > 0) return `${h}h ${m}m`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
};

export const formatDate = (seconds) => new Date(seconds * 1000).toLocaleString('ro-RO');

export const PHASE = {COMMIT: 'commit', REVEAL: 'reveal', ENDED: 'ended'};

/** Faza licitației la momentul `now` (timpul lanțului), ca în SealedAuction.currentPhase. */
export const getPhase = (auction, now) => {
    if (now < auction.commitEnd) return PHASE.COMMIT;
    if (now < auction.revealEnd) return PHASE.REVEAL;
    return PHASE.ENDED;
};
