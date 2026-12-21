// SPDX-License-Identifier: UNLICENSED
pragma solidity ^0.8.36;

import {Script, console} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {AuctionFactory} from "../src/AuctionFactory.sol";

/// Deployează AuctionFactory (care își deployează tokenul AuctionToken), creează opțional o licitație demo și exportă
/// ABI-urile și adresa în frontend (../src/contracts).
///
/// Rețea locală (anvil), din directorul contracts/:
///   forge script script/DeployAuctionFactory.s.sol --rpc-url localhost --broadcast \
///     --private-key 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80
///
/// Variabile opționale:
///   DEMO_AUCTION=false       nu creează licitația demo
///   DEMO_ITEM="Tablou"       obiectul licitat
///   COMMIT_DURATION=300      durata fazei de commit, în secunde
///   REVEAL_DURATION=300      durata fazei de reveal, în secunde
contract DeployAuctionFactory is Script {
    string internal constant FRONTEND_DIR = "../src/contracts/";

    function run() external returns (AuctionFactory factory, address demoAuction) {
        bool createDemo = vm.envOr("DEMO_AUCTION", true);
        string memory demoItem = vm.envOr("DEMO_ITEM", string("Tablou demo"));
        uint256 commitDuration = vm.envOr("COMMIT_DURATION", uint256(300));
        uint256 revealDuration = vm.envOr("REVEAL_DURATION", uint256(300));

        vm.startBroadcast();
        (, address deployer,) = vm.readCallers();
        factory = new AuctionFactory();
        if (createDemo) {
            demoAuction = factory.createAuction(demoItem, commitDuration, revealDuration);
        }
        vm.stopBroadcast();

        console.log("Deployer:", deployer);
        console.log("AuctionFactory deployed to:", address(factory));
        console.log("AuctionToken (APT) deployed to:", address(factory.token()));
        if (createDemo) {
            console.log("Demo auction:", demoAuction);
            console.log("Commit / reveal duration (s):", commitDuration, revealDuration);
        }

        if (vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)) {
            _exportToFrontend(factory, deployer);
        } else {
            console.log("Dry run: frontend files not updated (add --broadcast).");
        }
    }

    /// Scrie ../src/contracts/deployment.json (adresa și blocul de start pentru events)
    /// și ABI-urile AuctionFactory.json, SealedAuction.json și AuctionToken.json.
    function _exportToFrontend(AuctionFactory factory, address deployer) internal {
        string memory obj = "deployment";
        vm.serializeAddress(obj, "auctionFactory", address(factory));
        vm.serializeAddress(obj, "auctionToken", address(factory.token()));
        vm.serializeAddress(obj, "deployer", deployer);
        vm.serializeUint(obj, "chainId", block.chainid);
        string memory json = vm.serializeUint(obj, "fromBlock", block.number);

        vm.writeJson(json, string.concat(FRONTEND_DIR, "deployment.json"));
        vm.writeFile(
            string.concat(FRONTEND_DIR, "AuctionFactory.json"),
            vm.readFile("out/AuctionFactory.sol/AuctionFactory.json")
        );
        vm.writeFile(
            string.concat(FRONTEND_DIR, "SealedAuction.json"), vm.readFile("out/SealedAuction.sol/SealedAuction.json")
        );

        vm.writeFile(
            string.concat(FRONTEND_DIR, "AuctionToken.json"), vm.readFile("out/AuctionToken.sol/AuctionToken.json")
        );

        console.log("ABIs and addresses exported to", FRONTEND_DIR);
    }
}
