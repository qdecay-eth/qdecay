// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title WrappedQDCY
/// @notice ERC20 wrapper for QDECAY inscription balances.
/// @dev Inscription balances live in the QDECAY indexer, not on-chain.
///      A user deposits inscription value to a custody address (deposit
///      inscription with a unique deposit id), an attester (intended to be
///      a multisig) verifies the deposit in the indexer and calls
///      mintForDeposit, and the wrapper mints 1 inscription unit =
///      10**decimals token units. Redeeming burns whole inscription units
///      and emits an event the bridge operator uses to release the
///      inscription value from custody. The contract cannot verify the
///      inscription ledger itself; custody/attester trust is documented in
///      the project README (proof-of-reserves procedure).
contract WrappedQDCY {
    string public name;
    string public symbol;
    uint8 public constant decimals = 18;
    uint256 public constant SCALE = 10 ** 18;

    uint256 public totalSupply;
    uint256 public immutable maxSupply; // scaled token units
    address public owner;
    address public attester; // intended: multisig
    bool public paused;
    uint256 public redeemNonce;

    mapping(address => uint256) public balanceOf;
    mapping(address => mapping(address => uint256)) public allowance;
    mapping(bytes32 => bool) public processedDeposits;

    event Transfer(address indexed from, address indexed to, uint256 value);
    event Approval(address indexed owner, address indexed spender, uint256 value);
    event DepositMinted(
        bytes32 indexed depositId,
        address indexed recipient,
        uint256 inscriptionAmount,
        uint256 tokenAmount
    );
    event Redeem(
        address indexed burner,
        address indexed inscriptionRecipient,
        uint256 inscriptionAmount,
        uint256 tokenAmount,
        uint256 nonce
    );
    event OwnerChanged(address indexed previousOwner, address indexed newOwner);
    event AttesterChanged(address indexed previousAttester, address indexed newAttester);
    event PausedChanged(bool paused);

    modifier onlyOwner() {
        require(msg.sender == owner, "not owner");
        _;
    }

    modifier onlyAttester() {
        require(msg.sender == attester, "not attester");
        _;
    }

    modifier whenNotPaused() {
        require(!paused, "paused");
        _;
    }

    constructor(
        string memory name_,
        string memory symbol_,
        address owner_,
        address attester_,
        uint256 maxInscriptionSupply
    ) {
        require(owner_ != address(0), "owner zero");
        require(attester_ != address(0), "attester zero");
        require(maxInscriptionSupply > 0, "cap zero");
        name = name_;
        symbol = symbol_;
        owner = owner_;
        attester = attester_;
        maxSupply = maxInscriptionSupply * SCALE;
    }

    function setOwner(address newOwner) external onlyOwner {
        require(newOwner != address(0), "owner zero");
        emit OwnerChanged(owner, newOwner);
        owner = newOwner;
    }

    function setAttester(address newAttester) external onlyOwner {
        require(newAttester != address(0), "attester zero");
        emit AttesterChanged(attester, newAttester);
        attester = newAttester;
    }

    function setPaused(bool paused_) external onlyOwner {
        paused = paused_;
        emit PausedChanged(paused_);
    }

    /// @notice Mint wrapped tokens against an attested inscription deposit.
    /// @param depositId keccak256 of the inscription deposit id string.
    /// @param inscriptionAmount whole inscription units deposited to custody.
    function mintForDeposit(
        bytes32 depositId,
        address recipient,
        uint256 inscriptionAmount
    ) external onlyAttester whenNotPaused {
        require(recipient != address(0), "recipient zero");
        require(inscriptionAmount > 0, "amount zero");
        require(!processedDeposits[depositId], "deposit processed");
        uint256 tokenAmount = inscriptionAmount * SCALE;
        require(totalSupply + tokenAmount <= maxSupply, "supply cap");
        processedDeposits[depositId] = true;
        totalSupply += tokenAmount;
        balanceOf[recipient] += tokenAmount;
        emit Transfer(address(0), recipient, tokenAmount);
        emit DepositMinted(depositId, recipient, inscriptionAmount, tokenAmount);
    }

    /// @notice Burn whole inscription units to redeem the underlying
    ///         inscription value to `inscriptionRecipient`.
    function burnToRedeem(uint256 tokenAmount, address inscriptionRecipient)
        external
        whenNotPaused
    {
        require(inscriptionRecipient != address(0), "recipient zero");
        require(tokenAmount > 0, "amount zero");
        require(tokenAmount % SCALE == 0, "whole inscription units only");
        require(balanceOf[msg.sender] >= tokenAmount, "insufficient balance");
        balanceOf[msg.sender] -= tokenAmount;
        totalSupply -= tokenAmount;
        uint256 nonce = ++redeemNonce;
        emit Transfer(msg.sender, address(0), tokenAmount);
        emit Redeem(
            msg.sender,
            inscriptionRecipient,
            tokenAmount / SCALE,
            tokenAmount,
            nonce
        );
    }

    function approve(address spender, uint256 value) external returns (bool) {
        allowance[msg.sender][spender] = value;
        emit Approval(msg.sender, spender, value);
        return true;
    }

    function transfer(address to, uint256 value) external returns (bool) {
        _transfer(msg.sender, to, value);
        return true;
    }

    function transferFrom(address from, address to, uint256 value) external returns (bool) {
        uint256 allowed = allowance[from][msg.sender];
        require(allowed >= value, "insufficient allowance");
        if (allowed != type(uint256).max) {
            allowance[from][msg.sender] = allowed - value;
        }
        _transfer(from, to, value);
        return true;
    }

    function _transfer(address from, address to, uint256 value) internal {
        require(to != address(0), "to zero");
        require(balanceOf[from] >= value, "insufficient balance");
        balanceOf[from] -= value;
        balanceOf[to] += value;
        emit Transfer(from, to, value);
    }
}
