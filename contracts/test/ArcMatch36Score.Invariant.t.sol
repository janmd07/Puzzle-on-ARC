// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test} from "forge-std/Test.sol";
import {ArcMatch36ScoreTestBase} from "./ArcMatch36Score.Base.t.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

contract ArcMatch36ScoreHandler is Test {
    ArcMatch36Score public game;
    uint256 internal key;
    uint256 internal nonce;
    uint256 public constant PLAYERS = 30;

    uint256 public ghostSubmissions;
    mapping(address => uint256) public ghostSubs;
    mapping(address => mapping(uint8 => uint256)) public ghostBest;

    constructor(ArcMatch36Score _game, uint256 _key) {
        game = _game;
        key = _key;
    }

    function player(uint256 i) public pure returns (address) {
        return address(uint160(0x20000 + i));
    }

    function _sig(address p, bytes32 sid, uint256 score, uint8 mode, uint32 cid, uint64 dl)
        internal
        view
        returns (bytes memory)
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(key, game.hashAuthorization(p, sid, score, mode, cid, dl));
        return abi.encodePacked(r, s, v);
    }

    function _send(address p, uint256 score, uint8 mode, uint32 cid) internal {
        bytes32 sid = keccak256(abi.encode("h", ++nonce));
        uint64 dl = uint64(block.timestamp + 1 hours);
        bytes memory sig = _sig(p, sid, score, mode, cid, dl);
        vm.prank(p);
        game.submitScore(sid, score, mode, cid, dl, sig);
    }

    function submit(uint256 playerSeed, uint256 score, uint8 modeSeed, uint32 cidSeed) external {
        address p = player(playerSeed % PLAYERS);
        uint8 mode = uint8(bound(modeSeed, 0, 2));
        score = bound(score, 1, 100_000);
        uint32 cid = mode == 2 ? uint32(bound(cidSeed, 1, 3)) : 0;
        if (mode == 2 && game.hasSubmittedDaily(p, cid)) return;

        _send(p, score, mode, cid);

        ghostSubmissions++;
        ghostSubs[p]++;
        if (score > ghostBest[p][mode]) ghostBest[p][mode] = score;
    }
}

contract ArcMatch36ScoreInvariantTest is ArcMatch36ScoreTestBase {
    ArcMatch36ScoreHandler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new ArcMatch36ScoreHandler(game, signerKey);
        targetContract(address(handler));
    }

    function _checkBoard(uint8 mode, uint32 period) internal view {
        ArcMatch36Score.Entry[] memory b = game.getTopScores(mode, period);
        assertLe(b.length, 20, "cap");
        for (uint256 i = 0; i < b.length; i++) {
            if (i > 0) assertGe(b[i - 1].score, b[i].score, "sorted");
            assertGt(b[i].score, 0);
            for (uint256 j = i + 1; j < b.length; j++) {
                assertTrue(b[i].player != b[j].player, "unique");
            }
            // sanity: record behind the entry matches
            ArcMatch36Score.ScoreRecord memory r = game.getRecord(b[i].sessionId);
            assertEq(r.player, b[i].player);
            assertEq(r.score, b[i].score);
            assertEq(r.gameMode, mode);
            assertEq(r.challengeId, period);
        }
    }

    function invariant_BoardsSortedUniqueCapped() public view {
        _checkBoard(CLASSIC, 0);
        _checkBoard(TIME_ATTACK, 0);
        for (uint32 c = 1; c <= 3; c++) {
            _checkBoard(DAILY, c);
        }
    }

    function invariant_ClassicBoardScoresEqualPersonalBest() public view {
        ArcMatch36Score.Entry[] memory b = game.getTopScores(CLASSIC, 0);
        for (uint256 i = 0; i < b.length; i++) {
            assertEq(b[i].score, game.personalBest(b[i].player, CLASSIC));
        }
    }

    function invariant_PersonalBestAndCountsMatchGhost() public view {
        uint256 total;
        for (uint256 i = 0; i < handler.PLAYERS(); i++) {
            address p = handler.player(i);
            for (uint8 m = 0; m <= 2; m++) {
                assertEq(game.personalBest(p, m), handler.ghostBest(p, m));
            }
            assertEq(game.submissionCount(p), handler.ghostSubs(p));
            total += game.submissionCount(p);
        }
        assertEq(total, handler.ghostSubmissions());
    }
}
