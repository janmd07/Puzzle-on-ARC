// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcMatch36ScoreTestBase} from "./ArcMatch36Score.Base.t.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

contract ArcMatch36ScoreFuzzTest is ArcMatch36ScoreTestBase {
    function testFuzz_ValidSubmission(address player, bytes32 sid, uint256 score, uint8 mode, uint32 cid, uint64 offset)
        public
    {
        vm.assume(player != address(0));
        vm.assume(sid != bytes32(0));
        mode = uint8(bound(mode, 0, 2));
        score = bound(score, 1, 100_000);
        cid = mode == DAILY ? uint32(bound(cid, 1, type(uint32).max)) : 0;
        uint64 dl = uint64(block.timestamp + bound(offset, 0, 1 days));

        bytes memory sig = _sign(signerKey, player, sid, score, mode, cid, dl);
        vm.prank(player);
        game.submitScore(sid, score, mode, cid, dl, sig);

        ArcMatch36Score.ScoreRecord memory r = game.getRecord(sid);
        assertEq(r.player, player);
        assertEq(r.score, score);
        assertEq(r.gameMode, mode);
        assertEq(r.challengeId, cid);
        assertEq(game.getPersonalBest(player, mode), score);
        assertEq(game.submissionCount(player), 1);
        assertEq(game.hasSubmittedDaily(player, cid), mode == DAILY);
    }

    function testFuzz_ScoreAboveMaxReverts(uint256 score, uint256 newMax) public {
        newMax = bound(newMax, 1, type(uint128).max);
        score = bound(score, newMax + 1, type(uint256).max);
        vm.prank(owner);
        game.setMaxScore(CLASSIC, newMax);

        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, score, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidScore.selector);
        game.submitScore(sid, score, CLASSIC, 0, dl, sig);
    }

    function testFuzz_ScoreUpToMaxAccepted(uint256 newMax, uint256 score) public {
        newMax = bound(newMax, 1, type(uint128).max);
        score = bound(score, 1, newMax);
        vm.prank(owner);
        game.setMaxScore(TIME_ATTACK, newMax);
        _submit(alice, score, TIME_ATTACK, 0);
        assertEq(game.getPersonalBest(alice, TIME_ATTACK), score);
    }

    function testFuzz_DeadlineWindow(uint64 deadline) public {
        bytes32 sid = _newSid();
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, deadline);
        vm.prank(alice);
        if (deadline < block.timestamp) {
            vm.expectRevert(ArcMatch36Score.AuthorizationExpired.selector);
        } else if (uint256(deadline) > block.timestamp + 1 days) {
            vm.expectRevert(ArcMatch36Score.DeadlineTooFar.selector);
        }
        game.submitScore(sid, 10, CLASSIC, 0, deadline, sig);
    }

    function testFuzz_InvalidModeReverts(uint8 mode) public {
        mode = uint8(bound(mode, 3, type(uint8).max));
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, mode, 0, dl);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcMatch36Score.InvalidGameMode.selector, mode));
        game.submitScore(sid, 10, mode, 0, dl, sig);
    }

    function testFuzz_AlteredScoreRejected(uint256 signedScore, uint256 sentScore) public {
        signedScore = bound(signedScore, 1, 100_000);
        sentScore = bound(sentScore, 1, 100_000);
        vm.assume(signedScore != sentScore);
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, signedScore, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, sentScore, CLASSIC, 0, dl, sig);
    }

    function testFuzz_PersonalBestIsMax(uint256 a, uint256 b) public {
        a = bound(a, 1, 100_000);
        b = bound(b, 1, 100_000);
        _submit(alice, a, CLASSIC, 0);
        _submit(alice, b, CLASSIC, 0);
        assertEq(game.getPersonalBest(alice, CLASSIC), a > b ? a : b);
        ArcMatch36Score.Entry[] memory board = game.getTopScores(CLASSIC, 0);
        assertEq(board.length, 1);
        assertEq(board[0].score, a > b ? a : b);
    }

    function testFuzz_SessionReplayRejected(bytes32 sid, address p2) public {
        vm.assume(sid != bytes32(0));
        vm.assume(p2 != address(0));
        _submitWith(alice, sid, 10, CLASSIC, 0);
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, p2, sid, 10, CLASSIC, 0, dl);
        vm.prank(p2);
        vm.expectRevert(ArcMatch36Score.SessionAlreadySubmitted.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function testFuzz_BoardSortedUniqueCapped(uint256[30] memory scores) public {
        for (uint256 i = 0; i < 30; i++) {
            _submit(_player(i % 25), bound(scores[i], 1, 100_000), CLASSIC, 0);
        }
        ArcMatch36Score.Entry[] memory b = game.getTopScores(CLASSIC, 0);
        assertLe(b.length, 20);
        for (uint256 i = 0; i < b.length; i++) {
            if (i > 0) assertGe(b[i - 1].score, b[i].score);
            for (uint256 j = i + 1; j < b.length; j++) {
                assertTrue(b[i].player != b[j].player);
            }
            assertEq(b[i].score, game.personalBest(b[i].player, CLASSIC));
        }
    }
}
