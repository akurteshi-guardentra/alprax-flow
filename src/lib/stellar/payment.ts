export interface PaymentParams {
  destinationAddress: string;
  amount: string;
  recipientName?: string;
  recipientId?: string;
  memo?: string;
  metadata?: {
    recipient_country?: string;
    transfer_purpose?: string;
    transfer_category?: string;
  };
}

export interface PaymentResult {
  success: boolean;
  error?: string;
  txHash?: string;
  errorType?: string;
}

export interface FundingResult {
  success: boolean;
  error?: string;
  hash?: string;
}

// Validate Stellar address format
function validateStellarAddress(address: string): boolean {
  return /^G[0-9A-Z]{55}$/.test(address);
}

/** Legacy sending is contained until owner/source binding and safe retries are implemented. */
export async function sendPayment(
  _destinationAddress: string,
  _amount: string,
  _assetCode: string = 'XLM',
  _recipientName?: string,
  _recipientId?: string,
  _memo?: string,
  _metadata?: {
    recipient_country?: string;
    transfer_purpose?: string;
    transfer_category?: string;
  }
): Promise<PaymentResult> {
  return {
    success: false,
    error: 'Payments are temporarily unavailable. Please try again later.',
    errorType: 'unavailable',
  };
}

/**
 * Fund a test account using Stellar Friendbot
 * @param publicKey - The Stellar public key to fund
 * @returns FundingResult indicating success or failure
 */
export async function fundTestAccount(publicKey: string): Promise<FundingResult> {
  try {
    console.log('Funding test account:', publicKey);
    
    // Validate Stellar address format before funding
    if (!validateStellarAddress(publicKey)) {
      throw new Error('Invalid Stellar address format for funding');
    }
    
    // Enhanced retry mechanism for Friendbot with exponential backoff and jitter
    const retries = 5; // Increased from 3 to 5
    let delay = 1000; // Start with 1 second delay
    
    for (let i = 0; i < retries; i++) {
      try {
        const response = await fetch(`https://friendbot.stellar.org?addr=${publicKey}`);
        
        if (response.ok) {
          const result = await response.json();
          console.log('Account funded successfully:', result);
          
          return {
            success: true,
            hash: result.hash
          };
        } else if (response.status === 429) {
          // Rate limited, wait and retry with jitter
          const jitter = Math.random() * 500; // Add up to 500ms jitter
          const waitTime = delay + jitter;
          console.log(`Rate limited, retrying in ${Math.round(waitTime)}ms...`);
          await new Promise(resolve => setTimeout(resolve, waitTime));
          delay *= 2; // Exponential backoff
          continue;
        } else {
          // Get response text for better error diagnostics
          const errorText = await response.text().catch(() => 'Unknown error');
          throw new Error(`Friendbot error (${response.status}): ${errorText}`);
        }
      } catch (fetchError) {
        if (i === retries - 1) {
          throw fetchError; // Last retry, throw the error
        }
        const jitter = Math.random() * 500;
        const waitTime = delay + jitter;
        console.log(`Attempt ${i + 1} failed, retrying in ${Math.round(waitTime)}ms...`);
        await new Promise(resolve => setTimeout(resolve, waitTime));
        delay *= 2;
      }
    }
    
    throw new Error('All funding attempts failed');
  } catch (error) {
    console.error('Error funding account:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error funding account'
    };
  }
}
