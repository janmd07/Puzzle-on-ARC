// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ArcMatch36ScoreTestBase} from "./ArcMatch36Score.Base.t.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

contract ArcMatch36ScoreSubmitTest is ArcMatch36ScoreTestBase {
    // ---------- deployment ----------
    function test_Deploy_InitialState() public view {
        assertEq(game.owner(), owner);
        assertEq(game.authorizedSigner(), signer);
        assertEq(game.maxScore(CLASSIC), 100_000);
        assertEq(game.maxScore(TIME_ATTACK), 100_000);
        assertEq(game.maxScore(DAILY), 100_000);
        assertEq(game.TOP_N(), 20);
        assertFalse(game.paused());
    }

    function test_Deploy_EmitsSignerUpdated() public {
        vm.expectEmit(true, true, false, false);
        emit SignerUpdated(address(0), signer);
        new ArcMatch36Score(owner, signer);
    }

    function test_Deploy_ZeroSignerReverts() public {
        vm.expectRevert(ArcMatch36Score.InvalidSigner.selector);
        new ArcMatch36Score(owner, address(0));
    }

    function test_Deploy_ZeroOwnerReverts() public {
        vm.expectRevert(); // OwnableInvalidOwner(0)
        new ArcMatch36Score(address(0), signer);
    }

    function test_CurrentDayId() public view {
        assertEq(game.currentDayId(), block.timestamp / 1 days);
    }

    function test_HashAuthorization_MatchesManualEip712() public view {
        bytes32 sid = bytes32(uint256(7));
        bytes32 structHash = keccak256(
            abi.encode(game.SCORE_AUTHORIZATION_TYPEHASH(), alice, sid, uint256(500), uint8(1), uint32(0), uint64(99))
        );
        (, string memory name, string memory version, uint256 chainId, address vc,,) = game.eip712Domain();
        bytes32 domain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(name)),
                keccak256(bytes(version)),
                chainId,
                vc
            )
        );
        bytes32 expected = keccak256(abi.encodePacked("\x19\x01", domain, structHash));
        assertEq(game.hashAuthorization(alice, sid, 500, 1, 0, 99), expected);
    }

    // ---------- happy path ----------
    function test_Submit_Classic_StoresRecordAndState() public {
        bytes32 sid = _submit(alice, 1234, CLASSIC, 0);
        ArcMatch36Score.ScoreRecord memory r = game.getRecord(sid);
        assertEq(r.player, alice);
        assertEq(r.score, 1234);
        assertEq(r.gameMode, CLASSIC);
        assertEq(r.challengeId, 0);
        assertEq(r.timestamp, uint64(block.timestamp));
        assertEq(game.submissionCount(alice), 1);
        assertEq(game.getPersonalBest(alice, CLASSIC), 1234);
        assertEq(game.personalBest(alice, CLASSIC), 1234);
    }

    function test_Submit_EmitsEvents() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 900, TIME_ATTACK, 0, dl);

        vm.expectEmit(true, true, false, true, address(game));
        emit PersonalBestUpdated(alice, TIME_ATTACK, 900);
        vm.expectEmit(true, true, false, true, address(game));
        emit ScoreSubmitted(alice, sid, 900, TIME_ATTACK, block.timestamp);
        vm.prank(alice);
        game.submitScore(sid, 900, TIME_ATTACK, 0, dl, sig);
    }

    function test_Submit_Daily_MarksSubmitted() public {
        assertFalse(game.hasSubmittedDaily(alice, 19000));
        bytes32 sid = _submit(alice, 777, DAILY, 19000);
        assertTrue(game.hasSubmittedDaily(alice, 19000));
        assertFalse(game.hasSubmittedDaily(alice, 19001));
        assertFalse(game.hasSubmittedDaily(bob, 19000));
        assertEq(game.getRecord(sid).challengeId, 19000);
        assertEq(game.getTopScores(DAILY, 19000).length, 1);
        // CLASSIC board untouched
        assertEq(game.getTopScores(CLASSIC, 0).length, 0);
    }

    function test_Submit_DailyDifferentChallengeIdsAllowed() public {
        _submit(alice, 100, DAILY, 1);
        _submit(alice, 100, DAILY, 2);
        assertEq(game.submissionCount(alice), 2);
    }

    function test_Submit_DeadlineInclusiveBoundaries() public {
        // deadline == now is allowed
        bytes32 sid = _newSid();
        uint64 dl = uint64(block.timestamp);
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);

        // deadline == now + 1 day is allowed
        bytes32 sid2 = _newSid();
        uint64 dl2 = uint64(block.timestamp + 1 days);
        bytes memory sig2 = _sign(signerKey, alice, sid2, 10, CLASSIC, 0, dl2);
        vm.prank(alice);
        game.submitScore(sid2, 10, CLASSIC, 0, dl2, sig2);
    }

    function test_Submit_MaxScoreExactlyAllowed() public {
        _submit(alice, 100_000, CLASSIC, 0);
        _submit(alice, 1, CLASSIC, 0);
        assertEq(game.getPersonalBest(alice, CLASSIC), 100_000);
    }

    function test_Submit_PersonalBestOnlyUpdatesOnImprovement() public {
        _submit(alice, 500, CLASSIC, 0);

        // lower score: no PersonalBestUpdated event
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 300, CLASSIC, 0, dl);
        vm.recordLogs();
        vm.prank(alice);
        game.submitScore(sid, 300, CLASSIC, 0, dl, sig);
        assertEq(vm.getRecordedLogs().length, 1); // only ScoreSubmitted
        assertEq(game.getPersonalBest(alice, CLASSIC), 500);

        // equal score: still no update
        _submit(alice, 500, CLASSIC, 0);
        assertEq(game.getPersonalBest(alice, CLASSIC), 500);

        // higher score
        _submit(alice, 800, CLASSIC, 0);
        assertEq(game.getPersonalBest(alice, CLASSIC), 800);
        assertEq(game.submissionCount(alice), 4);
    }

    function test_PersonalBest_PerModeIndependent() public {
        _submit(alice, 500, CLASSIC, 0);
        _submit(alice, 900, TIME_ATTACK, 0);
        assertEq(game.getPersonalBest(alice, CLASSIC), 500);
        assertEq(game.getPersonalBest(alice, TIME_ATTACK), 900);
        assertEq(game.getPersonalBest(alice, DAILY), 0);
        assertEq(game.getPersonalBest(bob, CLASSIC), 0);
    }

    function test_PersonalBest_DailyAcrossPeriods() public {
        _submit(alice, 300, DAILY, 1);
        _submit(alice, 700, DAILY, 2);
        _submit(alice, 400, DAILY, 3);
        assertEq(game.getPersonalBest(alice, DAILY), 700);
    }

    function test_GetPersonalBest_InvalidModeReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ArcMatch36Score.InvalidGameMode.selector, uint8(3)));
        game.getPersonalBest(alice, 3);
    }

    function test_GetTopScores_InvalidModeReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ArcMatch36Score.InvalidGameMode.selector, uint8(3)));
        game.getTopScores(3, 0);
    }

    function test_GetRecord_UnknownIsZero() public view {
        ArcMatch36Score.ScoreRecord memory r = game.getRecord(bytes32(uint256(42)));
        assertEq(r.player, address(0));
        assertEq(r.score, 0);
    }

    // ---------- revert paths ----------
    function test_Revert_InvalidGameMode() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, 3, 0, dl);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(ArcMatch36Score.InvalidGameMode.selector, uint8(3)));
        game.submitScore(sid, 10, 3, 0, dl, sig);
    }

    function test_Revert_WrongSigner() public {
        (, uint256 badKey) = makeAddrAndKey("attacker");
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(badKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function test_Revert_SignatureForDifferentPlayer() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(bob);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function test_Revert_AlteredScore() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 11, CLASSIC, 0, dl, sig);
    }

    function test_Revert_AlteredModeOrDeadline() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, TIME_ATTACK, 0, dl, sig);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl + 1, sig);
    }

    function test_Revert_AlteredChallengeId() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, DAILY, 5, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, DAILY, 6, dl, sig);
    }

    function test_Revert_MalformedSignature() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, hex"1234");
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, new bytes(65));
    }

    function test_Revert_Expired() public {
        bytes32 sid = _newSid();
        uint64 dl = uint64(block.timestamp);
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        skip(1);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.AuthorizationExpired.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function test_Revert_DeadlineTooFar() public {
        bytes32 sid = _newSid();
        uint64 dl = uint64(block.timestamp + 1 days + 1);
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.DeadlineTooFar.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function test_Revert_DuplicateSession() public {
        bytes32 sid = _submit(alice, 100, CLASSIC, 0);
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 200, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.SessionAlreadySubmitted.selector);
        game.submitScore(sid, 200, CLASSIC, 0, dl, sig);
    }

    function test_Revert_DuplicateSession_OtherPlayerSameId() public {
        bytes32 sid = _submit(alice, 100, CLASSIC, 0);
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, bob, sid, 100, CLASSIC, 0, dl);
        vm.prank(bob);
        vm.expectRevert(ArcMatch36Score.SessionAlreadySubmitted.selector);
        game.submitScore(sid, 100, CLASSIC, 0, dl, sig);
    }

    function test_Revert_ZeroSessionId() public {
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, bytes32(0), 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.SessionAlreadySubmitted.selector);
        game.submitScore(bytes32(0), 10, CLASSIC, 0, dl, sig);
    }

    function test_Revert_DuplicateDailyPerChallenge() public {
        _submit(alice, 100, DAILY, 5);
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 999, DAILY, 5, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.DailyAlreadySubmitted.selector);
        game.submitScore(sid, 999, DAILY, 5, dl, sig);
        // another player may still submit that challenge
        _submit(bob, 100, DAILY, 5);
    }

    function test_Revert_DailyNeedsNonzeroChallengeId() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, DAILY, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidChallengeId.selector);
        game.submitScore(sid, 10, DAILY, 0, dl, sig);
    }

    function test_Revert_NonDailyNeedsZeroChallengeId() public {
        for (uint8 m = 0; m < 2; m++) {
            bytes32 sid = _newSid();
            uint64 dl = _deadline();
            bytes memory sig = _sign(signerKey, alice, sid, 10, m, 1, dl);
            vm.prank(alice);
            vm.expectRevert(ArcMatch36Score.InvalidChallengeId.selector);
            game.submitScore(sid, 10, m, 1, dl, sig);
        }
    }

    function test_Revert_ScoreZero() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 0, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidScore.selector);
        game.submitScore(sid, 0, CLASSIC, 0, dl, sig);
    }

    function test_Revert_ScoreOverMax_PerMode() public {
        for (uint8 m = 0; m <= 2; m++) {
            bytes32 sid = _newSid();
            uint64 dl = _deadline();
            uint32 cid = m == DAILY ? 1 : 0;
            bytes memory sig = _sign(signerKey, alice, sid, 100_001, m, cid, dl);
            vm.prank(alice);
            vm.expectRevert(ArcMatch36Score.InvalidScore.selector);
            game.submitScore(sid, 100_001, m, cid, dl, sig);
        }
    }

    function test_Revert_WhenPaused() public {
        vm.prank(owner);
        game.pause();
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(Pausable.EnforcedPause.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, sig);
    }

    function test_FailedSubmitDoesNotConsumeSession() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory bad = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(bob);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, bad);
        // legit player can still use it
        vm.prank(alice);
        game.submitScore(sid, 10, CLASSIC, 0, dl, bad);
        assertEq(game.getRecord(sid).player, alice);
    }
}
