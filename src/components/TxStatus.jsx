import {formatEth, formatGas} from '../utils/format.js';

const shortHash = (hash) => `${hash.substring(0, 10)}…${hash.substring(hash.length - 6)}`;

/** Pașii unei tranzacții, cu analiza de gas: estimare, limită, cost maxim și cost real. */
export const TxStatus = ({status, error}) => {
    if (error) return <div className="error-box">{error}</div>;
    if (!status) return null;

    const {stage, label} = status;
    const gasDetails = status.gasLimit !== undefined && (
        <ul className="tx-gas">
            <li>Gas estimat: <b>{formatGas(status.gasEstimate)}</b></li>
            <li>Limită gas (+20%): <b>{formatGas(status.gasLimit)}</b></li>
            <li>Cost maxim: <b>{formatEth(status.maxCost, 6)}</b></li>
            {stage === 'confirmed' && (
                <>
                    <li>Gas folosit: <b>{formatGas(status.gasUsed)}</b></li>
                    <li>Cost real: <b>{formatEth(status.actualCost, 6)}</b></li>
                </>
            )}
        </ul>
    );

    const text = {
        estimating: 'Se estimează gas-ul (simulare)…',
        signing: 'Confirmă tranzacția în MetaMask.',
        pending: <>Trimisă (<code>{status.hash && shortHash(status.hash)}</code>), se așteaptă includerea într-un bloc…</>,
        confirmed: <>Confirmată în blocul {status.blockNumber}.</>
    }[stage];

    return (
        <div className={stage === 'confirmed' ? 'success-box' : 'info-box'}>
            <div><b>{label}:</b> {text}</div>
            {gasDetails}
        </div>
    );
};
