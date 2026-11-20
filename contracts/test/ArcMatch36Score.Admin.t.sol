// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ArcMatch36ScoreTestBase} from "./ArcMatch36Score.Base.t.sol";
import {ArcMatch36Score} from "../ArcMatch36Score.sol";

contract ArcMatch36ScoreAdminTest is ArcMatch36ScoreTestBase {
    function _notOwner(address who) internal pure returns (bytes memory) {
        return abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, who);
    }

    // ---------- pause ----------
    function test_PauseUnpause() public {
        vm.prank(owner);
        game.pause();
        assertTrue(game.paused());
        vm.prank(owner);
        game.unpause();
        assertFalse(game.paused());
        _submit(alice, 10, CLASSIC, 0); // works again
    }

    function test_Pause_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.pause();
    }

    function test_Unpause_OnlyOwner() public {
        vm.prank(owner);
        game.pause();
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.unpause();
    }

    function test_Pause_Twice_Reverts() public {
        vm.startPrank(owner);
        game.pause();
        vm.expectRevert(Pausable.EnforcedPause.selector);
        game.pause();
        vm.stopPrank();
    }

    function test_Unpause_WhenNotPaused_Reverts() public {
        vm.prank(owner);
        vm.expectRevert(Pausable.ExpectedPause.selector);
        game.unpause();
    }

    function test_AdminStillWorksWhilePaused() public {
        vm.startPrank(owner);
        game.pause();
        game.setMaxScore(CLASSIC, 5);
        game.setSigner(bob);
        vm.stopPrank();
        assertEq(game.maxScore(CLASSIC), 5);
        assertEq(game.authorizedSigner(), bob);
    }

    // ---------- signer rotation ----------
    function test_SetSigner_UpdatesAndEmits() public {
        address newSigner = makeAddr("newSigner");
        vm.expectEmit(true, true, false, false, address(game));
        emit SignerUpdated(signer, newSigner);
        vm.prank(owner);
        game.setSigner(newSigner);
        assertEq(game.authorizedSigner(), newSigner);
    }

    function test_SetSigner_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.setSigner(alice);
    }

    function test_SetSigner_ZeroReverts() public {
        vm.prank(owner);
        vm.expectRevert(ArcMatch36Score.InvalidSigner.selector);
        game.setSigner(address(0));
    }

    function test_SignerRotation_OldSignaturesInvalidNewValid() public {
        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory oldSig = _sign(signerKey, alice, sid, 10, CLASSIC, 0, dl);

        (address newSigner, uint256 newKey) = makeAddrAndKey("newSigner");
        vm.prank(owner);
        game.setSigner(newSigner);

        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidAuthorization.selector);
        game.submitScore(sid, 10, CLASSIC, 0, dl, oldSig);

        bytes memory newSig = _sign(newKey, alice, sid, 10, CLASSIC, 0, dl);
        vm.prank(alice);
        game.submitScore(sid, 10, CLASSIC, 0, dl, newSig);
        assertEq(game.getRecord(sid).player, alice);
    }

    // ---------- max score ----------
    function test_SetMaxScore_UpdatesAndEmits() public {
        vm.expectEmit(true, false, false, true, address(game));
        emit MaxScoreUpdated(TIME_ATTACK, 5_000);
        vm.prank(owner);
        game.setMaxScore(TIME_ATTACK, 5_000);
        assertEq(game.maxScore(TIME_ATTACK), 5_000);
        assertEq(game.maxScore(CLASSIC), 100_000);
    }

    function test_SetMaxScore_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.setMaxScore(CLASSIC, 1);
    }

    function test_SetMaxScore_ZeroReverts() public {
        vm.prank(owner);
        vm.expectRevert(ArcMatch36Score.InvalidMaxScore.selector);
        game.setMaxScore(CLASSIC, 0);
    }

    function test_SetMaxScore_InvalidModeReverts() public {
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(ArcMatch36Score.InvalidGameMode.selector, uint8(3)));
        game.setMaxScore(3, 10);
    }

    function test_SetMaxScore_AffectsSubmissions() public {
        vm.prank(owner);
        game.setMaxScore(CLASSIC, 50);
        _submit(alice, 50, CLASSIC, 0);

        bytes32 sid = _newSid();
        uint64 dl = _deadline();
        bytes memory sig = _sign(signerKey, alice, sid, 51, CLASSIC, 0, dl);
        vm.prank(alice);
        vm.expectRevert(ArcMatch36Score.InvalidScore.selector);
        game.submitScore(sid, 51, CLASSIC, 0, dl, sig);

        // raising the max permits larger scores; lowering keeps history
        vm.prank(owner);
        game.setMaxScore(CLASSIC, 10);
        assertEq(game.getPersonalBest(alice, CLASSIC), 50);
        assertEq(game.getTopScores(CLASSIC, 0).length, 1);
    }

    // ---------- ownership ----------
    function test_RenounceOwnership_Reverts() public {
        vm.prank(owner);
        vm.expectRevert(ArcMatch36Score.RenounceDisabled.selector);
        game.renounceOwnership();
        assertEq(game.owner(), owner);
    }

    function test_RenounceOwnership_NonOwnerReverts() public {
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.renounceOwnership();
    }

    function test_TwoStepOwnershipTransfer() public {
        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable2Step.OwnershipTransferStarted(owner, alice);
        vm.prank(owner);
        game.transferOwnership(alice);
        // still owner until accepted
        assertEq(game.owner(), owner);
        assertEq(game.pendingOwner(), alice);

        vm.expectEmit(true, true, false, false, address(game));
        emit Ownable.OwnershipTransferred(owner, alice);
        vm.prank(alice);
        game.acceptOwnership();
        assertEq(game.owner(), alice);
        assertEq(game.pendingOwner(), address(0));

        // old owner loses rights, new owner gains them
        vm.prank(owner);
        vm.expectRevert(_notOwner(owner));
        game.pause();
        vm.prank(alice);
        game.pause();
        assertTrue(game.paused());
    }

    function test_AcceptOwnership_OnlyPending() public {
        vm.prank(owner);
        game.transferOwnership(alice);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, bob));
        game.acceptOwnership();
        assertEq(game.owner(), owner);
    }

    function test_TransferOwnership_OnlyOwner() public {
        vm.prank(alice);
        vm.expectRevert(_notOwner(alice));
        game.transferOwnership(alice);
    }
}
