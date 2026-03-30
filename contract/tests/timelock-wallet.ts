import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { PublicKey, SystemProgram, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { expect } from "chai";

describe("timelock_wallet", () => {
  // Setup provider and program
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.TimelockWallet as any;
  const creator = provider.wallet.publicKey;

  describe("SOL Timelock", () => {
    it("Should create and withdraw SOL timelock successfully", async () => {
      // Create timelock that unlocks in 2 seconds
      const unlockTs = Math.floor(Date.now() / 1000) + 2;
      const amount = LAMPORTS_PER_SOL / 1000; // 0.001 SOL (minimum)

      // Derive PDA for timelock account
      const [timelockPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("timelock"), 
          creator.toBuffer(), 
          new anchor.BN(unlockTs).toArrayLike(Buffer, "le", 8)
        ],
        program.programId
      );

      console.log("Creating SOL timelock...");
      console.log("Amount:", amount / LAMPORTS_PER_SOL, "SOL");
      console.log("Unlock time:", new Date(unlockTs * 1000).toLocaleString());

      // Initialize the timelock
      const initTx = await program.methods
        .initializeLock(new anchor.BN(amount), new anchor.BN(unlockTs), null)
        .accounts({
          creator,
          timelockAccount: timelockPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      console.log("✅ Timelock created:", initTx);

      // Verify account state
      let account = await program.account.timelockAccount.fetch(timelockPda);
      expect(account.amount.toNumber()).to.equal(amount);
      expect(account.isWithdrawn).to.be.false;
      expect(account.creator.toString()).to.equal(creator.toString());
      expect(account.recipient.toString()).to.equal(creator.toString());

      // Check PDA balance
      const pdaBalance = await provider.connection.getBalance(timelockPda);
      expect(pdaBalance).to.be.greaterThan(amount);

      console.log("⏳ Waiting for unlock time...");
      await new Promise(resolve => setTimeout(resolve, 3000)); // Wait 3 seconds

      // Withdraw funds
      console.log("Withdrawing funds...");
      const withdrawTx = await program.methods
        .withdraw()
        .accounts({
          recipient: creator,
          timelockAccount: timelockPda,
        })
        .rpc();

      console.log("✅ Withdrawal successful:", withdrawTx);

      // Verify final state
      account = await program.account.timelockAccount.fetch(timelockPda);
      expect(account.isWithdrawn).to.be.true;

      console.log("🎉 Test completed successfully!");
    });

    it("Should prevent early withdrawal (rút trước thời gian mở khóa)", async () => {
      // Create timelock that unlocks in 1 hour
      const unlockTs = Math.floor(Date.now() / 1000) + 3600;
      const amount = LAMPORTS_PER_SOL / 100; // 0.01 SOL

      const [timelockPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("timelock"), 
          creator.toBuffer(), 
          new anchor.BN(unlockTs).toArrayLike(Buffer, "le", 8)
        ],
        program.programId
      );

      console.log("🔒 Creating timelock with 1 hour lock...");
      console.log("Amount:", amount / LAMPORTS_PER_SOL, "SOL");
      console.log("Unlock time:", new Date(unlockTs * 1000).toLocaleString());
      console.log("Current time:", new Date().toLocaleString());

      // Initialize timelock
      const initTx = await program.methods
        .initializeLock(new anchor.BN(amount), new anchor.BN(unlockTs), null)
        .accounts({
          creator,
          timelockAccount: timelockPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      console.log("✅ Timelock created:", initTx);

      // Verify account is locked
      let account = await program.account.timelockAccount.fetch(timelockPda);
      expect(account.isWithdrawn).to.be.false;
      expect(account.unlockTimestamp.toNumber()).to.equal(unlockTs);

      console.log("⏳ Attempting early withdrawal (should fail)...");
      console.log("⏰ Current time:", new Date().toLocaleString());
      console.log("🔓 Unlock time:", new Date(unlockTs * 1000).toLocaleString());

      // Try to withdraw early - should fail
      try {
        const withdrawTx = await program.methods
          .withdraw()
          .accounts({
            recipient: creator,
            timelockAccount: timelockPda,
          })
          .rpc();
        
        // If we reach here, withdrawal succeeded (which is wrong)
        expect.fail("❌ Early withdrawal should have failed but succeeded with tx: " + withdrawTx);
      } catch (error) {
        console.log("✅ Early withdrawal correctly blocked");
        console.log("Error message:", error.message);
        
        // Verify the error is the expected "StillLocked" error
        expect(error.message).to.include("StillLocked");
        
        // Verify account state hasn't changed
        account = await program.account.timelockAccount.fetch(timelockPda);
        expect(account.isWithdrawn).to.be.false;
        
        // Verify funds are still locked
        const pdaBalance = await provider.connection.getBalance(timelockPda);
        expect(pdaBalance).to.be.greaterThan(amount);
        
        console.log("🔒 Funds remain locked as expected");
      }
    });

    it("Should validate minimum amount requirement", async () => {
      const unlockTs = Math.floor(Date.now() / 1000) + 3600;
      const amount = LAMPORTS_PER_SOL / 10000; // 0.0001 SOL (below minimum)

      const [timelockPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("timelock"), 
          creator.toBuffer(), 
          new anchor.BN(unlockTs).toArrayLike(Buffer, "le", 8)
        ],
        program.programId
      );

      console.log("Testing minimum amount validation...");
      console.log("Amount:", amount / LAMPORTS_PER_SOL, "SOL (below 0.001 SOL minimum)");

      try {
        await program.methods
          .initializeLock(new anchor.BN(amount), new anchor.BN(unlockTs), null)
          .accounts({
            creator,
            timelockAccount: timelockPda,
            systemProgram: SystemProgram.programId,
          })
          .rpc();
        
        expect.fail("Should have failed with minimum amount error");
      } catch (error) {
        console.log("✅ Minimum amount validation working");
        expect(error.message).to.include("MinimumAmount");
      }
    });

    it("Should block immediate withdrawal attempt (rút ngay sau khi tạo)", async () => {
      // Create timelock that unlocks in 5 seconds
      const unlockTs = Math.floor(Date.now() / 1000) + 5;
      const amount = LAMPORTS_PER_SOL / 100; // 0.01 SOL

      const [timelockPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("timelock"), 
          creator.toBuffer(), 
          new anchor.BN(unlockTs).toArrayLike(Buffer, "le", 8)
        ],
        program.programId
      );

      console.log("🚀 Creating timelock with 5 second lock...");
      console.log("Amount:", amount / LAMPORTS_PER_SOL, "SOL");
      console.log("Unlock time:", new Date(unlockTs * 1000).toLocaleString());
      console.log("Current time:", new Date().toLocaleString());

      // Initialize timelock
      const initTx = await program.methods
        .initializeLock(new anchor.BN(amount), new anchor.BN(unlockTs), null)
        .accounts({
          creator,
          timelockAccount: timelockPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      console.log("✅ Timelock created:", initTx);

      // Try to withdraw immediately (should fail)
      console.log("⚡ Attempting immediate withdrawal (should fail)...");
      
      try {
        const withdrawTx = await program.methods
          .withdraw()
          .accounts({
            recipient: creator,
            timelockAccount: timelockPda,
          })
          .rpc();
        
        expect.fail("❌ Immediate withdrawal should have failed but succeeded with tx: " + withdrawTx);
      } catch (error) {
        console.log("✅ Immediate withdrawal correctly blocked");
        console.log("Error message:", error.message);
        expect(error.message).to.include("StillLocked");
        
        // Verify account state
        const account = await program.account.timelockAccount.fetch(timelockPda);
        expect(account.isWithdrawn).to.be.false;
        expect(account.amount.toNumber()).to.equal(amount);
        
        console.log("🔒 Timelock is properly secured");
      }

      // Wait for unlock time and then withdraw successfully
      console.log("⏳ Waiting for unlock time...");
      await new Promise(resolve => setTimeout(resolve, 6000)); // Wait 6 seconds

      console.log("🔓 Attempting withdrawal after unlock time...");
      const withdrawTx = await program.methods
        .withdraw()
        .accounts({
          recipient: creator,
          timelockAccount: timelockPda,
        })
        .rpc();

      console.log("✅ Withdrawal successful after unlock:", withdrawTx);

      // Verify final state
      const account = await program.account.timelockAccount.fetch(timelockPda);
      expect(account.isWithdrawn).to.be.true;
      
      console.log("🎉 Complete test: Lock → Block → Unlock → Withdraw");
    });
  });

  describe("Timelock Info", () => {
    it("Should return correct timelock information", async () => {
      const unlockTs = Math.floor(Date.now() / 1000) + 60; // 1 minute from now
      const amount = LAMPORTS_PER_SOL / 100; // 0.01 SOL

      const [timelockPda] = PublicKey.findProgramAddressSync(
        [
          Buffer.from("timelock"), 
          creator.toBuffer(), 
          new anchor.BN(unlockTs).toArrayLike(Buffer, "le", 8)
        ],
        program.programId
      );

      // Create timelock
      await program.methods
        .initializeLock(new anchor.BN(amount), new anchor.BN(unlockTs), null)
        .accounts({
          creator,
          timelockAccount: timelockPda,
          systemProgram: SystemProgram.programId,
        })
        .rpc();

      // Get timelock info
      const info = await program.methods
        .getTimelockInfo()
        .accounts({
          timelockAccount: timelockPda,
        })
        .view();

      console.log("📊 Timelock Info:", {
        creator: info.creator.toString(),
        recipient: info.recipient.toString(),
        amount: info.amount.toNumber() / LAMPORTS_PER_SOL,
        unlockTime: new Date(info.unlockTimestamp.toNumber() * 1000).toLocaleString(),
        isUnlocked: info.isUnlocked,
        timeRemaining: info.timeRemaining.toNumber(),
        isWithdrawn: info.isWithdrawn
      });

      expect(info.creator.toString()).to.equal(creator.toString());
      expect(info.amount.toNumber()).to.equal(amount);
      expect(info.isUnlocked).to.be.false;
      expect(info.isWithdrawn).to.be.false;
      expect(info.timeRemaining.toNumber()).to.be.greaterThan(0);
    });
  });
});
