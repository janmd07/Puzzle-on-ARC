// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

abstract contract ArcMatch36ScoreTestBase is Test {
    ArcMatch36Score internal game;

    address internal owner = makeAddr("owner");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    address internal signer;
    uint256 internal signerKey;

    uint8 internal constant CLASSIC = 0;
    uint8 internal constant TIME_ATTACK = 1;
    uint8 internal constant DAILY = 2;

    uint256 internal sidNonce;

    // Mirror of the contract events for expectEmit.
    event ScoreSubmitted(
        address indexed player, bytes32 indexed sessionId, uint256 score, uint8 gameMode, uint256 timestamp
    );
    event PersonalBestUpdated(address indexed player, uint8 indexed gameMode, uint256 score);
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);
    event MaxScoreUpdated(uint8 indexed gameMode, uint256 maxScore);

    function setUp() public virtual {
        vm.warp(1_700_000_000);
        (signer, signerKey) = makeAddrAndKey("signer");
        game = new ArcMatch36Score(owner, signer);
    }

    function _sign(
        uint256 key,
        address player,
        bytes32 sid,
        uint256 score,
        uint8 mode,
        uint32 cid,
        uint64 deadline
    ) internal view returns (bytes memory) {
        bytes32 digest = game.hashAuthorization(player, sid, score, mode, cid, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, digest);
        return abi.encodePacked(r, s, v);
    }

    function _newSid() internal returns (bytes32) {
        return keccak256(abi.encode("sid", ++sidNonce));
    }

    function _deadline() internal view returns (uint64) {
        return uint64(block.timestamp + 1 hours);
    }

    /// Sign with the real signer and submit as `player`, with a fresh session id.
    function _submit(address player, uint256 score, uint8 mode, uint32 cid) internal returns (bytes32 sid) {
        sid = _newSid();
        _submitWith(player, sid, score, mode, cid);
    }

    function _submitWith(address player, bytes32 sid, uint256 score, uint8 mode, uint32 cid) internal {
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, player, sid, score, mode, cid, dl);
        vm.prank(player);
        game.submitScore(sid, score, mode, cid, dl, sig);
    }

    function _player(uint256 i) internal pure returns (address) {
        return address(uint160(0x10000 + i));
    }
}
