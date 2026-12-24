import { Asset, Horizon, Keypair, Operation, Transaction, TransactionBuilder, Memo } from '@stellar/stellar-sdk';
import { captureError } from '@/utils/error-tracking';
import { server, networkPassphrase } from '@/lib/stellar/config';
import { isAccountNotFound, resultCodeError, safeErrorField } from './result-code-error';
import type { StellarAttempt } from './attempt-journal';

export interface TransactionOptions {
  source: string;
  destination: string;
  amount: string;
  /** Explicitly approved maximum fee for this single-operation transaction. */
  maxFeeStroops: string;
  memo?: string;
  asset?: Asset;
  timeout?: number;
  maxRetries?: number;
}

export interface TransactionResult {
  success: boolean;
  hash?: string;
  reconciliationRequired?: boolean;
  error?: string;
  retryCount: number;
  executionTime: number;
}

export class EnhancedStellarTransaction {
  private server: Horizon.Server;
  private networkPassphrase: string;
  private maxRetries: number = 3;
  private retryDelay: number = 1000; // 1 second base delay

  /** The exact unsigned envelope lets a trusted reservation adapter derive and
   * persist the same intent before any signature or submission. */
  constructor(private checkpoint?: (attempt: StellarAttempt, unsignedEnvelope: string) => Promise<() => void>) {
    this.server = server;
    this.networkPassphrase = networkPassphrase;
  }

  /** Quote for this sender's single operation; submission rechecks the ceiling. */
  async getFeeQuote(): Promise<{ maxFeeStroops: string; maxFeeXlm: string }> {
    const fee = await this.server.fetchBaseFee();
    if (!Number.isSafeInteger(fee) || fee <= 0 || fee > 4294967295) throw new Error('Transaction fee unavailable');
    const stroops = BigInt(fee);
    return { maxFeeStroops: String(fee), maxFeeXlm: `${stroops / 10000000n}.${String(stroops % 10000000n).padStart(7, '0')}` };
  }

  /** Read-only observation; unresolved results never authorize another send. */
  async reconcileTransaction(hash: string, expectedAttempt?: StellarAttempt): Promise<{
    status: 'confirmed' | 'failed' | 'unresolved';
    hash: string;
    ledger?: number;
  }> {
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) {
      throw new Error('Invalid transaction hash');
    }
    const expected = expectedAttempt ? { ...expectedAttempt } : undefined;
    try {
      const result = await this.server.transactions().transaction(hash).call();
      if (result.hash !== hash || !Number.isSafeInteger(result.ledger_attr) || result.ledger_attr <= 0
        || typeof result.successful !== 'boolean') return { status: 'unresolved', hash };
      if (expected) {
        // Local metadata alone cannot prove which payment the ledger contains.
        // Only this sender's single native payment shape is supported here.
        const transaction = TransactionBuilder.fromXDR(result.envelope_xdr, this.networkPassphrase);
        if (expected.hash !== hash || expected.network !== this.networkPassphrase
          || Array.from(transaction.hash(), byte => byte.toString(16).padStart(2, '0')).join('') !== hash || !(transaction instanceof Transaction)
          || transaction.source !== expected.source || transaction.operations.length !== 1) {
          return { status: 'unresolved', hash };
        }
        const operation = transaction.operations[0];
        const toStroops = (amount: string) => {
          if (typeof amount !== 'string' || amount.length > 20 || !/^(0|[1-9]\d*)(\.\d{1,7})?$/.test(amount)) throw new Error('Invalid amount');
          const [whole, fraction = ''] = amount.split('.');
          const value = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
          if (value <= 0n || value > 9223372036854775807n) throw new Error('Invalid amount');
          return value;
        };
        if (operation.type !== 'payment' || !operation.asset.isNative()
          || (operation.source !== undefined && operation.source !== expected.source)
          || operation.destination !== expected.destination
          || toStroops(operation.amount) !== toStroops(expected.amount)) return { status: 'unresolved', hash };
      }
      return { status: result.successful ? 'confirmed' : 'failed', hash, ledger: result.ledger_attr };
    } catch {
      // Includes 404, timeouts and malformed responses. None prove non-execution.
      return { status: 'unresolved', hash };
    }
  }

  async executeTransaction(
    sourceKeypair: Keypair,
    options: TransactionOptions
  ): Promise<TransactionResult> {
    const startTime = Date.now();
    // Snapshot caller-owned fields before awaiting network activity.
    options = { ...options };
    // Keep the payment amount exact; never accept coercion or rounding.
    const amount = options.amount;
    const maxRetries = options.maxRetries ?? this.maxRetries;
    const feeLimit = options.maxFeeStroops;
    if (typeof feeLimit !== 'string' || !/^[1-9]\d{0,9}$/.test(feeLimit)
      || BigInt(feeLimit) > 4294967295n) {
      return { success: false, error: 'An approved transaction fee limit is required', retryCount: 0, executionTime: Date.now() - startTime };
    }
    const validAmount = typeof amount === 'string' && amount.length <= 20
      && /^(0|[1-9]\d*)(\.\d{1,7})?$/.test(amount);
    const [whole, fraction = ''] = validAmount ? amount.split('.') : ['0'];
    const stroops = BigInt(whole) * 10000000n + BigInt(fraction.padEnd(7, '0'));
    if (!validAmount || stroops <= 0n || stroops > 9223372036854775807n
      || !Number.isInteger(maxRetries) || maxRetries < 0 || maxRetries > 3) {
      return {
        success: false,
        error: 'A positive Stellar amount with at most 7 decimals and 0 to 3 retries is required',
        retryCount: 0,
        executionTime: Date.now() - startTime,
      };
    }
    try {
      if (options.asset) options.asset = new Asset(options.asset.getCode(), options.asset.getIssuer());
      if (!sourceKeypair.canSign() || sourceKeypair.publicKey() !== options.source) {
        throw new Error('Invalid source signer');
      }
    } catch {
      return {
        success: false,
        error: 'A signing key matching the source account is required',
        retryCount: 0,
        executionTime: Date.now() - startTime,
      };
    }
    let retryCount = 0;
    if (!this.checkpoint) return { success: false, error: 'Payment recovery is unavailable', retryCount: 0, executionTime: Date.now() - startTime };
    let submittedHash: string | undefined;
    let checkpointStarted = false;

    while (retryCount <= maxRetries) {
      try {
        // Load source account
        const sourceAccount = await this.server.loadAccount(options.source);
        
        // Build transaction
        const baseFee = await this.server.fetchBaseFee();
        if (!Number.isSafeInteger(baseFee) || baseFee <= 0 || BigInt(baseFee) > BigInt(feeLimit)) {
          throw new Error('Transaction fee changed or is unavailable. Review the fee before sending.');
        }
        const transaction = new TransactionBuilder(sourceAccount, {
          fee: baseFee.toString(),
          networkPassphrase: this.networkPassphrase,
          timebounds: { minTime: 0, maxTime: Math.floor(Date.now() / 1000) + 300 } // 5 min timeout
        })
        .addOperation(Operation.payment({
          destination: options.destination,
          asset: options.asset || Asset.native(),
          amount: options.amount
        }));

        // Add memo if provided
        if (options.memo) {
          transaction.addMemo(Memo.text(options.memo));
        }

        // Build and sign
        const builtTransaction = transaction.build();

        // Retain identity before crossing the network boundary. Never rebuild
        // after submission: a lost response does not prove non-execution.
        const candidateHash = Array.from(builtTransaction.hash(), byte => byte.toString(16).padStart(2, '0')).join('');
        checkpointStarted = true;
        const assertCurrentOwner = await this.checkpoint({ hash: candidateHash, source: options.source, destination: options.destination,
          amount: options.amount, network: this.networkPassphrase }, builtTransaction.toXDR());
        submittedHash = candidateHash;
        assertCurrentOwner();
        builtTransaction.sign(sourceKeypair);
        assertCurrentOwner();
        const result = await this.submitWithRetry(builtTransaction, retryCount);
        // A resolved HTTP request alone does not prove our payment succeeded.
        if (result.hash !== submittedHash || !Number.isSafeInteger(result.ledger) || result.ledger <= 0
          || result.successful !== true) {
          throw new Error('Unverified transaction submission response');
        }
        
        return {
          success: true,
          hash: result.hash,
          retryCount,
          executionTime: Date.now() - startTime
        };

      } catch (error) {
        retryCount++;
        
        // Log error for monitoring
        try {
          captureError(new Error(safeErrorField(error, 'message') || 'Stellar transaction failed'), {
          component: 'EnhancedStellarTransaction',
          action: 'executeTransaction',
          metadata: {
            retryCount,
            maxRetries,
            sourceAccount: options.source,
            destination: options.destination,
            amount: options.amount
          }
          }, 'high');
        } catch {
          // Reporting must not replace the transaction failure result.
        }

        if (checkpointStarted) {
          return {
            success: false,
            hash: submittedHash,
            reconciliationRequired: true,
            error: 'Transaction confirmation is required. Do not send again until its status is checked.',
            retryCount,
            executionTime: Date.now() - startTime,
          };
        }

        // Only failures before submission can enter the preparation retry loop.
        if (!this.isRetryableError(error) || retryCount > maxRetries) {
          return {
            success: false,
            error: this.parseErrorMessage(error),
            retryCount,
            executionTime: Date.now() - startTime
          };
        }

        // Exponential backoff
        const delay = this.retryDelay * Math.pow(2, retryCount - 1);
        await this.sleep(delay);
      }
    }

    return {
      success: false,
      error: 'Maximum retry attempts exceeded',
      retryCount,
      executionTime: Date.now() - startTime
    };
  }

  private async submitWithRetry(
    transaction: Parameters<Horizon.Server['submitTransaction']>[0],
    retryCount: number
  ): ReturnType<Horizon.Server['submitTransaction']> {
    try {
      return await this.server.submitTransaction(transaction);
    } catch (error: unknown) {
      const mapped = resultCodeError(error);
      if (mapped) throw new Error(mapped);
      throw error;
    }
  }

  private isRetryableError(error: unknown): boolean {
    const retryableErrors = [
      'SEQUENCE_ERROR',
      'timeout',
      'network',
      'CONNECTION_ERROR',
      'ECONNRESET',
      'ETIMEDOUT'
    ];

    return retryableErrors.some(retryableError => 
      safeErrorField(error, 'message')?.includes(retryableError) ||
      safeErrorField(error, 'name')?.includes(retryableError)
    );
  }

  private parseErrorMessage(error: unknown): string {
    const message = safeErrorField(error, 'message');
    if (message === 'INSUFFICIENT_BALANCE') {
      return 'Insufficient balance to complete the transaction';
    }
    
    if (message === 'DESTINATION_NOT_FOUND') {
      return 'Destination account does not exist';
    }
    
    if (message === 'SEQUENCE_ERROR') {
      return 'Transaction sequence error, please retry';
    }
    
    return message || 'An unknown error occurred';
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // Method to validate transaction before submission
  async validateTransaction(options: TransactionOptions): Promise<{
    valid: boolean;
    errors: string[];
  }> {
    const errors: string[] = [];

    try {
      // Check if source account exists and has sufficient balance
      const sourceAccount = await this.server.loadAccount(options.source);
      const balance = sourceAccount.balances.find(b => {
        if (b.asset_type === 'native') return true;
        if (options.asset && 'asset_code' in b) {
          return b.asset_code === options.asset.code;
        }
        return false;
      });

      if (!balance || parseFloat(balance.balance) < parseFloat(options.amount)) {
        errors.push('Insufficient balance');
      }

      // Check if destination account exists
      try {
        await this.server.loadAccount(options.destination);
      } catch (error) {
        errors.push(isAccountNotFound(error)
          ? 'Destination account does not exist'
          : "Couldn't check the destination account");
      }

      // Validate amount
      if (parseFloat(options.amount) <= 0) {
        errors.push('Amount must be greater than zero');
      }

    } catch (error) {
      errors.push('Failed to validate transaction parameters');
      captureError(error as Error, {
        component: 'EnhancedStellarTransaction',
        action: 'validateTransaction'
      });
    }

    return {
      valid: errors.length === 0,
      errors
    };
  }
}
