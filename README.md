# Licitații cu oferte sigilate (commit–reveal)

dApp pentru licitații în care ofertele rămân secrete până la închidere. Proiectul are două părți:
- `contracts/`: proiect Foundry cu contractele, testele și scriptul de deploy;
- aplicația React din directorul rădăcină (Vite, ethers.js v6, MetaMask).

## Cum funcționează

1. **Commit:** participantul trimite `keccak256(suma, secret, adresa)` împreună cu o garanție în ETH (cel puțin cât oferta). Secretul se generează în browser și se salvează în `localStorage`.
2. **Reveal:** participantul trimite suma și secretul, iar contractul verifică hash-ul. Oferta cea mai mare rămâne blocată în contract, restul garanțiilor devin retragibile.
3. **Încheiere:** oricine apelează `endAuction()`. Vânzătorul primește oferta câștigătoare plus garanțiile celor care nu și-au dezvăluit oferta.
4. Toate sumele se retrag cu `withdraw()` (Withdrawal Pattern).
5. **Recompense:** fiecare ofertă dezvăluită validă primește 10 APT (token ERC-20 de fidelitate). Câștigătorul primește încă 50 APT. Recompensa încurajează participanții să-și dezvăluie ofertele.

## Contracte

| Contract | Rol |
|---|---|
| `SealedAuction.sol` | o licitație: commit, reveal, încheiere, retragere |
| `AuctionFactory.sol` | creează licitații (`new SealedAuction`), citește starea lor (`getAllAuctionDetails`) și emite recompensele în APT |
| `AuctionToken.sol` | token ERC-20 „Auction Points” (APT), pe baza `ERC20` și `Ownable` din OpenZeppelin; owner-ul este factory-ul |
| `IAuctionRewards.sol` | interfața prin care o licitație cere recompense; implementată de `AuctionFactory` |

Fluxul recompenselor e un exemplu de interacțiune între trei contracte: `SealedAuction` → `AuctionFactory` (prin interfața `IAuctionRewards`) → `AuctionToken.mint`. Factory-ul acceptă cereri doar de la licitațiile create de el (modifier-ul `onlyAuction`).

## Rulare locală

```bash
# 1. nodul local
anvil

# 2. teste și deploy (alt terminal, din contracts/)
cd contracts
forge test
forge script script/DeployAuctionFactory.s.sol --rpc-url localhost --broadcast \
  --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80

# 3. frontend (din directorul rădăcină)
npm install
npm run dev
```

Scriptul de deploy scrie în `src/contracts/` adresele factory-ului și tokenului (`deployment.json`) și ABI-urile. Implicit creează și o licitație demo, cu 5 minute pentru commit și 5 pentru reveal. Licitația demo se poate dezactiva cu `DEMO_AUCTION=false`, iar duratele se schimbă cu `COMMIT_DURATION` și `REVEAL_DURATION`, în secunde.

În MetaMask, adaugă rețeaua Anvil (`http://127.0.0.1:8545`, chain ID 31337) și importă câteva conturi Anvil: unul pentru vânzător și câteva pentru participanți. Dacă repornești Anvil, resetează conturile din MetaMask (*Settings → Advanced → Clear activity tab data*), altfel MetaMask folosește nonce-uri vechi.

Pe Anvil, bara de sus are butoanele **+1 min** și **+5 min**. Ele avansează timpul lanțului (`evm_increaseTime` + `evm_mine`), ca fazele să se poată demonstra fără așteptare.

## Funcționalități web3

- **Cont:** adresa, soldul în ETH și soldul în APT ale contului conectat prin MetaMask (`BrowserProvider`). Butonul **+ MetaMask** adaugă tokenul APT în MetaMask (`wallet_watchAsset`).
- **Tranzacții:** creare licitație, commit, reveal, încheiere, retragere, trimise prin `ethers.Contract` cu un signer.
- **Events (Observer Pattern):** pagina se abonează la evenimentele factory-ului, ale tokenului și ale tuturor licitațiilor (`provider.on`). La fiecare eveniment recitește starea și îl adaugă în jurnal. Istoricul se citește cu `getLogs` de la blocul de deploy.
- **Analiza gas-cost:**
  - fiecare tranzacție e întâi simulată cu `estimateGas`;
  - `gasLimit` se fixează la estimare + 20%;
  - costul maxim (`gasLimit × maxFeePerGas`) se compară cu limita setată în pagină;
  - după confirmare se afișează gas-ul folosit și costul real.
- **Starea tranzacțiilor:** fiecare tranzacție trece prin pașii estimare → semnare în MetaMask → trimisă (hash) → confirmată (bloc). Erorile custom ale contractelor sunt decodate în mesaje clare. Sunt tratate și respingerea din MetaMask, fondurile insuficiente și tranzacțiile înlocuite.

## Structură

```
contracts/
  src/SealedAuction.sol, src/AuctionFactory.sol, src/AuctionToken.sol, src/IAuctionRewards.sol
  test/SealedAuction.t.sol, test/AuctionFactory.t.sol, test/AuctionToken.t.sol
  lib/openzeppelin-contracts, lib/forge-std
  script/DeployAuctionFactory.s.sol
src/
  utils/EthersUtils.js      provider, contracte, tranzacții, gas, erori, events
  utils/useTransaction.js   starea unei tranzacții într-o componentă
  components/Home.jsx       conectare, bara contului, lista de licitații
  components/AuctionCard.jsx  o licitație și acțiunile posibile
  components/CreateAuction.jsx, EventFeed.jsx, TxStatus.jsx
```
