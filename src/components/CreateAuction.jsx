import {useState} from 'react';
import {createAuction} from '../utils/EthersUtils.js';
import {useTransaction} from '../utils/useTransaction.js';
import {TxStatus} from './TxStatus.jsx';

/** Formular pentru o licitație nouă; contul conectat devine vânzătorul. */
export const CreateAuction = ({signer}) => {
    const [item, setItem] = useState('');
    const [commitMinutes, setCommitMinutes] = useState('5');
    const [revealMinutes, setRevealMinutes] = useState('5');
    const {status, error, busy, run} = useTransaction();

    const handleSubmit = async (event) => {
        event.preventDefault();
        const commitSeconds = Math.round(Number(commitMinutes) * 60);
        const revealSeconds = Math.round(Number(revealMinutes) * 60);
        const receipt = await run('Creare licitație', (onStatus) =>
            createAuction(signer, item, commitSeconds, revealSeconds, onStatus)
        );
        if (receipt) setItem('');
    };

    return (
        <form className="panel" onSubmit={handleSubmit}>
            <h2>Licitație nouă</h2>
            <label htmlFor="item">Obiect licitat</label>
            <input id="item" type="text" placeholder="ex. Tablou" value={item}
                   onChange={(e) => setItem(e.target.value)}/>
            <div className="row">
                <div>
                    <label htmlFor="commit">Commit (minute)</label>
                    <input id="commit" type="number" min="0.1" step="any" value={commitMinutes}
                           onChange={(e) => setCommitMinutes(e.target.value)}/>
                </div>
                <div>
                    <label htmlFor="reveal">Reveal (minute)</label>
                    <input id="reveal" type="number" min="0.1" step="any" value={revealMinutes}
                           onChange={(e) => setRevealMinutes(e.target.value)}/>
                </div>
            </div>
            <button type="submit" className="primary-button" disabled={busy || !item.trim()}>
                {busy ? 'Se trimite…' : 'Creează licitația'}
            </button>
            <TxStatus status={status} error={error}/>
        </form>
    );
};
