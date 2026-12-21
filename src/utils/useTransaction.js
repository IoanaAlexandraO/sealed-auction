import {useCallback, useState} from 'react';
import {getErrorMessage} from './EthersUtils.js';

/**
 * Starea unei tranzacții pentru o componentă: pasul curent (estimare, semnare,
 * în așteptare, confirmată), cu datele de gas, sau mesajul de eroare.
 */
export const useTransaction = () => {
    const [status, setStatus] = useState(null);
    const [error, setError] = useState(null);

    const run = useCallback(async (label, send) => {
        setError(null);
        setStatus({stage: 'estimating', label});
        try {
            const receipt = await send((update) => setStatus({...update, label}));
            return receipt;
        } catch (err) {
            console.error(`${label} failed:`, err);
            setStatus(null);
            setError(getErrorMessage(err));
            return null;
        }
    }, []);

    const busy = status !== null && status.stage !== 'confirmed';
    return {status, error, busy, run};
};
