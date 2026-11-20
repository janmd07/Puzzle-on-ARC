// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {ArcMatch36ScoreTestBase} from "./ArcMatch36Score.Base.t.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

contract ArcMatch36ScoreLeaderboardTest is ArcMatch36ScoreTestBase {
    function _board(uint8 mode, uint32 period) internal view returns (ArcMatch36Score.Entry[] memory) {
        return game.getTopScores(mode, period);
    }

    /// Fills the CLASSIC board with 20 distinct players, scores 1000, 2000, ..., 20000 (player i => (i+1)*1000).
    function _fillClassic() internal {
        for (uint256 i = 0; i < 20; i++) {
            _submit(_player(i), (i + 1) * 1000, CLASSIC, 0);
        }
    }

    function test_Board_EmptyInitially() public view {
        assertEq(_board(CLASSIC, 0).length, 0);
        assertEq(_board(DAILY, 12345).length, 0);
    }

    function test_Board_OrderedDescending() public {
        _submit(alice, 300, CLASSIC, 0);
        _submit(bob, 900, CLASSIC, 0);
        _submit(carol, 600, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 3);
        assertEq(b[0].player, bob);
        assertEq(b[0].score, 900);
        assertEq(b[1].player, carol);
        assertEq(b[2].player, alice);
    }

    function test_Board_EntryFields() public {
        bytes32 sid = _submit(alice, 300, TIME_ATTACK, 0);
        ArcMatch36Score.Entry memory e = _board(TIME_ATTACK, 0)[0];
        assertEq(e.player, alice);
        assertEq(e.score, 300);
        assertEq(e.sessionId, sid);
        assertEq(e.timestamp, uint64(block.timestamp));
    }

    function test_Board_OneEntryPerPlayer_ReplaceIfBetter() public {
        _submit(alice, 300, CLASSIC, 0);
        _submit(bob, 500, CLASSIC, 0);
        bytes32 sid2 = _submit(alice, 700, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 2);
        assertEq(b[0].player, alice);
        assertEq(b[0].score, 700);
        assertEq(b[0].sessionId, sid2);
        assertEq(b[1].player, bob);
    }

    function test_Board_NoReplaceIfLowerOrEqual() public {
        bytes32 sid1 = _submit(alice, 500, CLASSIC, 0);
        _submit(alice, 400, CLASSIC, 0);
        _submit(alice, 500, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 1);
        assertEq(b[0].score, 500);
        assertEq(b[0].sessionId, sid1);
        assertEq(game.submissionCount(alice), 3);
    }

    function test_Board_TiesKeepExistingFirst() public {
        _submit(alice, 500, CLASSIC, 0);
        _submit(bob, 500, CLASSIC, 0);
        _submit(carol, 500, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b[0].player, alice);
        assertEq(b[1].player, bob);
        assertEq(b[2].player, carol);
    }

    function test_Board_ImprovementMovesPlayerUp() public {
        _submit(alice, 100, CLASSIC, 0);
        _submit(bob, 200, CLASSIC, 0);
        _submit(carol, 300, CLASSIC, 0);
        _submit(alice, 250, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 3);
        assertEq(b[0].player, carol);
        assertEq(b[1].player, alice);
        assertEq(b[2].player, bob);
    }

    function test_Board_CapAt20_FillsExactly() public {
        _fillClassic();
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        assertEq(b[0].score, 20000);
        assertEq(b[19].score, 1000);
    }

    function test_Board_Full_LowScoreRejected() public {
        _fillClassic();
        _submit(alice, 500, CLASSIC, 0); // below lowest
        _submit(bob, 1000, CLASSIC, 0); // equal to lowest -> existing first, not admitted
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        assertEq(b[19].player, _player(0));
        assertEq(b[19].score, 1000);
        // still counted
        assertEq(game.submissionCount(alice), 1);
        assertEq(game.getPersonalBest(alice, CLASSIC), 500);
    }

    function test_Board_Full_HighScoreEvictsLowest() public {
        _fillClassic();
        _submit(alice, 10_500, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        assertEq(b[0].score, 20000);
        // alice at the right slot: scores 20000..11000 occupy 10 slots (idx 0..9), alice idx 10
        assertEq(b[10].player, alice);
        assertEq(b[10].score, 10_500);
        assertEq(b[11].score, 10_000);
        // lowest (1000) evicted, new lowest is 2000
        assertEq(b[19].score, 2000);
        for (uint256 i = 0; i < 20; i++) {
            assertTrue(b[i].player != _player(0));
        }
    }

    function test_Board_Full_NewTopScore() public {
        _fillClassic();
        _submit(alice, 50_000, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        assertEq(b[0].player, alice);
        assertEq(b[1].score, 20000);
        assertEq(b[19].score, 2000);
    }

    function test_Board_Full_ExistingPlayerImproves_NoDuplicate() public {
        _fillClassic();
        // player 0 (lowest, 1000) improves to 15_500
        _submit(_player(0), 15_500, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        uint256 count;
        for (uint256 i = 0; i < 20; i++) {
            if (b[i].player == _player(0)) {
                count++;
                assertEq(b[i].score, 15_500);
            }
        }
        assertEq(count, 1);
        // order: 20000,19000,18000,17000,16000, then 15500
        assertEq(b[5].player, _player(0));
        assertEq(b[19].score, 2000);
    }

    function test_Board_Full_TopPlayerImprovesStaysFirst() public {
        _fillClassic();
        _submit(_player(19), 30_000, CLASSIC, 0);
        ArcMatch36Score.Entry[] memory b = _board(CLASSIC, 0);
        assertEq(b.length, 20);
        assertEq(b[0].player, _player(19));
        assertEq(b[0].score, 30_000);
        assertEq(b[1].score, 19000);
        assertEq(b[19].score, 1000);
    }

    function test_Board_SeparatePerModeAndPeriod() public {
        _submit(alice, 100, CLASSIC, 0);
        _submit(alice, 200, TIME_ATTACK, 0);
        _submit(alice, 300, DAILY, 1);
        _submit(bob, 400, DAILY, 2);
        assertEq(_board(CLASSIC, 0).length, 1);
        assertEq(_board(TIME_ATTACK, 0).length, 1);
        assertEq(_board(DAILY, 1).length, 1);
        assertEq(_board(DAILY, 1)[0].player, alice);
        assertEq(_board(DAILY, 2).length, 1);
        assertEq(_board(DAILY, 2)[0].player, bob);
        assertEq(_board(DAILY, 3).length, 0);
    }

    function test_Board_DailyPlayerSameBoardsAcrossPeriodsIndependent() public {
        _submit(alice, 500, DAILY, 1);
        _submit(alice, 100, DAILY, 2); // lower, but different period => own entry
        assertEq(_board(DAILY, 2)[0].score, 100);
        assertEq(_board(DAILY, 1)[0].score, 500);
    }
}
