// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

/**
 * @title ArcMatch36Score
 * @notice Records signer-authorized scores for Puzzle on ARC, a 6x6 match-3 game.
 * @dev Gameplay is not verified on-chain. The backend signer is trusted to replay
 * and validate sessions off-chain; its key is a single point of trust. A valid
 * signature attests only to that signer's approval, not to independent cheat prevention.
 * Uses EOA ECDSA signatures, with no external contract calls or ERC-1271 callbacks.
 */
contract ArcMatch36Score is EIP712, Ownable2Step, Pausable, ReentrancyGuard {
    uint8 public constant CLASSIC = 0;
    uint8 public constant TIME_ATTACK = 1;
    uint8 public constant DAILY = 2;
    uint256 public constant TOP_N = 20;
    bytes32 public constant SCORE_AUTHORIZATION_TYPEHASH = keccak256(
        "ScoreAuthorization(address player,bytes32 sessionId,uint256 score,uint8 gameMode,uint32 challengeId,uint64 deadline)"
    );

    struct ScoreRecord {
        address player;
        uint256 score;
        uint8 gameMode;
        uint32 challengeId;
        uint64 timestamp;
    }

    struct Entry {
        address player;
        uint256 score;
        bytes32 sessionId;
        uint64 timestamp;
    }

    /// @notice The trusted EOA whose EIP-712 authorizations are accepted.
    address public authorizedSigner;
    /// @notice Maximum accepted score for each mode.
    mapping(uint8 => uint256) public maxScore;
    /// @notice Accepted session records; a zero player denotes an unused session ID.
    mapping(bytes32 => ScoreRecord) public records;
    /// @notice Highest accepted score per player and mode, across all periods.
    mapping(address => mapping(uint8 => uint256)) public personalBest;
    /// @notice Total accepted submissions per player, including non-leaderboard scores.
    mapping(address => uint256) public submissionCount;

    mapping(address => mapping(uint32 => bool)) private _dailySubmitted;
    mapping(uint8 => mapping(uint32 => Entry[])) private _topScores;

    error InvalidSigner();
    error InvalidGameMode(uint8 gameMode);
    error SessionAlreadySubmitted();
    error AuthorizationExpired();
    error DeadlineTooFar();
    error InvalidScore();
    error InvalidMaxScore();
    error InvalidChallengeId();
    error DailyAlreadySubmitted();
    error InvalidAuthorization();
    error RenounceDisabled();

    event ScoreSubmitted(
        address indexed player,
        bytes32 indexed sessionId,
        uint256 score,
        uint8 gameMode,
        uint256 timestamp
    );
    event PersonalBestUpdated(address indexed player, uint8 indexed gameMode, uint256 score);
    event SignerUpdated(address indexed oldSigner, address indexed newSigner);
    event MaxScoreUpdated(uint8 indexed gameMode, uint256 maxScore);

    /**
     * @notice Initializes ownership, the trusted signer, and all mode limits to 100,000.
     * @dev Ownable rejects a zero initialOwner with OwnableInvalidOwner.
     * @param initialOwner Nonzero account controlling administration.
     * @param initialSigner Nonzero trusted EOA used for score authorization.
     */
    constructor(address initialOwner, address initialSigner)
        EIP712("ArcMatch36Score", "1")
        Ownable(initialOwner)
    {
        if (initialSigner == address(0)) revert InvalidSigner();
        authorizedSigner = initialSigner;
        maxScore[CLASSIC] = 100_000;
        maxScore[TIME_ATTACK] = 100_000;
        maxScore[DAILY] = 100_000;
        emit SignerUpdated(address(0), initialSigner);
    }

    /**
     * @notice Accepts a score for msg.sender when authorized by the trusted signer.
     * @dev Session IDs are globally single-use. Zero IDs also revert with
     * SessionAlreadySubmitted. DAILY permits one accepted submission per player
     * and nonzero challenge ID, regardless of leaderboard placement. The signer
     * selects the daily challenge ID; it need not equal currentDayId(). Deadlines
     * are inclusive and must be no more than one day ahead at submission time.
     * @param sessionId Unique, nonzero session identifier.
     * @param score Positive score not exceeding the current limit for this mode.
     * @param gameMode CLASSIC (0), TIME_ATTACK (1), or DAILY (2).
     * @param challengeId Nonzero day identifier for DAILY; zero otherwise.
     * @param deadline Last permitted submission timestamp.
     * @param signature Trusted signer's 65-byte EIP-712 ECDSA signature.
     */
    function submitScore(
        bytes32 sessionId,
        uint256 score,
        uint8 gameMode,
        uint32 challengeId,
        uint64 deadline,
        bytes calldata signature
    ) external whenNotPaused nonReentrant {
        _validateMode(gameMode);
        if (sessionId == bytes32(0) || records[sessionId].player != address(0)) {
            revert SessionAlreadySubmitted();
        }
        if (block.timestamp > deadline) revert AuthorizationExpired();
        if (uint256(deadline) > block.timestamp + 1 days) revert DeadlineTooFar();
        if (score == 0 || score > maxScore[gameMode]) revert InvalidScore();

        if (gameMode == DAILY) {
            if (challengeId == 0) revert InvalidChallengeId();
            if (_dailySubmitted[msg.sender][challengeId]) revert DailyAlreadySubmitted();
        } else if (challengeId != 0) {
            revert InvalidChallengeId();
        }

        if (!_verifyAuthorization(
            hashAuthorization(msg.sender, sessionId, score, gameMode, challengeId, deadline),
            signature
        )) revert InvalidAuthorization();

        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        records[sessionId] = ScoreRecord(msg.sender, score, gameMode, challengeId, timestamp);
        submissionCount[msg.sender] += 1;
        if (gameMode == DAILY) _dailySubmitted[msg.sender][challengeId] = true;

        if (score > personalBest[msg.sender][gameMode]) {
            personalBest[msg.sender][gameMode] = score;
            emit PersonalBestUpdated(msg.sender, gameMode, score);
        }

        _updateLeaderboard(gameMode, challengeId, Entry(msg.sender, score, sessionId, timestamp));
        emit ScoreSubmitted(msg.sender, sessionId, score, gameMode, block.timestamp);
    }

    /// @notice Replaces the trusted EOA signer; outstanding signatures from the old signer cease to work.
    /// @param newSigner Nonzero replacement signer address.
    function setSigner(address newSigner) external onlyOwner {
        if (newSigner == address(0)) revert InvalidSigner();
        address oldSigner = authorizedSigner;
        authorizedSigner = newSigner;
        emit SignerUpdated(oldSigner, newSigner);
    }

    /// @notice Sets a mode's positive score limit without changing historical records or boards.
    /// @param mode Mode whose limit is changed.
    /// @param value New positive maximum score.
    function setMaxScore(uint8 mode, uint256 value) external onlyOwner {
        _validateMode(mode);
        if (value == 0) revert InvalidMaxScore();
        maxScore[mode] = value;
        emit MaxScoreUpdated(mode, value);
    }

    /// @notice Pauses score submissions; administrative functions remain available.
    function pause() external onlyOwner {
        _pause();
    }

    /// @notice Resumes score submissions.
    function unpause() external onlyOwner {
        _unpause();
    }

    /// @notice Ownership renunciation is disabled so the contract can always be unpaused and administered.
    /// @dev Use the two-step `transferOwnership` / `acceptOwnership` flow to hand over administration.
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }

    /// @notice Returns at most 20 entries, descending by score with existing equal scores first.
    /// @param mode Valid game mode.
    /// @param period Zero for CLASSIC/TIME_ATTACK, or a DAILY challenge ID.
    /// @return entries Board entries; unused periods return an empty array.
    function getTopScores(uint8 mode, uint32 period) external view returns (Entry[] memory entries) {
        _validateMode(mode);
        return _topScores[mode][period];
    }

    /// @notice Returns a player's highest accepted score in a valid mode, or zero if absent.
    /// @param player Player to query.
    /// @param mode Valid game mode.
    /// @return best Highest accepted score across all periods for the mode.
    function getPersonalBest(address player, uint8 mode) external view returns (uint256 best) {
        _validateMode(mode);
        return personalBest[player][mode];
    }

    /// @notice Returns an accepted session record, or an all-zero record if absent.
    /// @param sessionId Session identifier to query.
    /// @return record Stored score record.
    function getRecord(bytes32 sessionId) external view returns (ScoreRecord memory record) {
        return records[sessionId];
    }

    /// @notice Reports whether a player has an accepted submission for a daily challenge.
    /// @param player Player to query.
    /// @param challengeId Daily challenge identifier.
    /// @return submitted Whether a submission has been accepted.
    function hasSubmittedDaily(address player, uint32 challengeId) external view returns (bool submitted) {
        return _dailySubmitted[player][challengeId];
    }

    /// @notice Returns the UTC-style day ID, measured in whole days since the Unix epoch.
    /// @return dayId Current block timestamp divided by one day.
    function currentDayId() external view returns (uint256 dayId) {
        return block.timestamp / 1 days;
    }

    /**
     * @notice Returns the EIP-712 authorization digest bound to this contract and chain.
     * @dev Hashes inputs without validating submission eligibility.
     * @param player Player authorized to submit.
     * @param sessionId Session identifier.
     * @param score Authorized score.
     * @param gameMode Authorized mode.
     * @param challengeId Authorized challenge ID.
     * @param deadline Authorization expiry timestamp.
     * @return digest Typed-data digest to sign (not an Ethereum personal-sign message).
     */
    function hashAuthorization(
        address player,
        bytes32 sessionId,
        uint256 score,
        uint8 gameMode,
        uint32 challengeId,
        uint64 deadline
    ) public view returns (bytes32 digest) {
        return _hashTypedDataV4(keccak256(abi.encode(
            SCORE_AUTHORIZATION_TYPEHASH,
            player,
            sessionId,
            score,
            gameMode,
            challengeId,
            deadline
        )));
    }

    /// @dev Override this hook for alternative verification, preserving binding to the full digest.
    function _verifyAuthorization(bytes32 digest, bytes calldata signature) internal view virtual returns (bool) {
        (address recovered, ECDSA.RecoverError err,) = ECDSA.tryRecover(digest, signature);
        return err == ECDSA.RecoverError.NoError && recovered == authorizedSigner;
    }

    function _validateMode(uint8 mode) internal pure {
        if (mode > DAILY) revert InvalidGameMode(mode);
    }

    /// @dev All scans and shifts are bounded by TOP_N. Equal scores never move ahead of existing entries.
    function _updateLeaderboard(uint8 mode, uint32 period, Entry memory candidate) internal {
        Entry[] storage board = _topScores[mode][period];
        uint256 length = board.length;

        // Remove an existing entry only if this is a strict improvement.
        for (uint256 i = 0; i < length; ++i) {
            if (board[i].player == candidate.player) {
                if (candidate.score <= board[i].score) return;
                for (uint256 j = i; j + 1 < length; ++j) {
                    board[j] = board[j + 1];
                }
                board.pop();
                --length;
                break;
            }
        }

        uint256 position;
        while (position < length && board[position].score >= candidate.score) {
            ++position;
        }
        if (position >= TOP_N) return;

        if (length < TOP_N) {
            board.push();
            ++length;
        }
        // When full, shifting overwrites the last entry instead of growing the board.
        for (uint256 i = length - 1; i > position; --i) {
            board[i] = board[i - 1];
        }
        board[position] = candidate;
    }
}
