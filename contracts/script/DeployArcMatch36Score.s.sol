// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Script, console2} from "forge-std/Script.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

/// @notice Deploys ArcMatch36Score.
/// @dev Usage (testnet):
///   OWNER=0x... SIGNER=0x... forge script contracts/script/DeployArcMatch36Score.s.sol \
///     --rpc-url $RPC_URL --account <keystore-name> --broadcast
/// OWNER administers the contract (pause, signer rotation, score caps). SIGNER is the address of the
/// backend key that signs score authorizations. Keep both off hardcoded literals and out of source control.
contract DeployArcMatch36Score is Script {
    function run() external returns (ArcMatch36Score deployed) {
        address owner = vm.envAddress("OWNER");
        address signer = vm.envAddress("SIGNER");
        vm.startBroadcast();
        deployed = new ArcMatch36Score(owner, signer);
        vm.stopBroadcast();
        console2.log("ArcMatch36Score deployed at", address(deployed));
    }
}
