/**
 * Mock LLM that streams tokens and sometimes makes up numbers
 * to test guardrails and hallucination detection
 */

export interface MockLLMOptions {
  /** Whether to include hallucinated numbers */
  includeHallucinations?: boolean;
  /** Delay between tokens in milliseconds */
  tokenDelay?: number;
  /** Probability of hallucinating a number (0-1) */
  hallucinationProbability?: number;
}

export class MockLLM {
  private options: Required<MockLLMOptions>;

  constructor(options: MockLLMOptions = {}) {
    this.options = {
      includeHallucinations: options.includeHallucinations ?? false,
      tokenDelay: options.tokenDelay ?? 50,
      hallucinationProbability: options.hallucinationProbability ?? 0.3,
    };
  }

  /**
   * Streams a response token by token
   * @param prompt The user's prompt
   * @param onToken Callback for each token
   * @param onComplete Callback when streaming is complete
   * @param shouldCancel Function that returns true if streaming should be cancelled
   */
  async streamResponse(
    prompt: string,
    onToken: (token: string) => void,
    onComplete: (fullText: string) => void,
    shouldCancel: () => boolean = () => false
  ): Promise<string> {
    const response = this.generateResponse(prompt);
    const tokens = this.tokenize(response);
    let fullText = '';

    for (const token of tokens) {
      if (shouldCancel()) {
        return fullText;
      }

      await this.delay(this.options.tokenDelay);
      
      if (shouldCancel()) {
        return fullText;
      }

      onToken(token);
      fullText += token;
    }

    onComplete(fullText);
    return fullText;
  }

  private tokenize(text: string): string[] {
    // Simple tokenization: split by spaces and punctuation
    const tokens: string[] = [];
    let current = '';

    for (const char of text) {
      if (char === ' ' || char === '\n') {
        if (current) {
          tokens.push(current);
          current = '';
        }
        tokens.push(char);
      } else {
        current += char;
      }
    }

    if (current) {
      tokens.push(current);
    }

    return tokens;
  }

  private generateResponse(prompt: string): string {
    const lowerPrompt = prompt.toLowerCase();

    // Check for action triggers
    if (lowerPrompt.includes('call me') || lowerPrompt.includes('call back')) {
      return 'I can help you schedule a callback. Would you like me to arrange that?';
    }

    if (lowerPrompt.includes('send sms') || lowerPrompt.includes('sms')) {
      return 'I can send you an SMS. Please confirm if you would like me to proceed.';
    }

    if (lowerPrompt.includes('create issue') || lowerPrompt.includes('open ticket')) {
      return 'I can create a support ticket for you. Should I proceed?';
    }

    // Extract user question and evidence snippets from enhanced prompt
    let userQuestion = '';
    let evidenceSnippets = '';
    
    if (prompt.includes('User question:')) {
      // Split on "User question:" and take the part after it
      const afterQuestion = prompt.split('User question:')[1];
      if (afterQuestion) {
        // Extract question - everything before the first double newline followed by "Use ONLY"
        const lines = afterQuestion.split('\n');
        const questionLines: string[] = [];
        let foundUseOnly = false;
        
        for (let i = 0; i < lines.length; i++) {
          if (lines[i].trim().startsWith('Use ONLY facts')) {
            foundUseOnly = true;
            // Everything after "Use ONLY facts" line is evidence
            evidenceSnippets = lines.slice(i + 1).join('\n');
            break;
          }
          questionLines.push(lines[i]);
        }
        
        userQuestion = questionLines.join('\n').trim();
        
        // If we didn't find "Use ONLY", take first line as question
        if (!foundUseOnly) {
          userQuestion = lines[0].trim();
          evidenceSnippets = lines.slice(1).join('\n');
        }
      }
    } else {
      // If no enhanced prompt format, use the prompt as-is
      userQuestion = prompt;
    }

    // Use the original prompt if we couldn't parse it
    const queryText = userQuestion || prompt;
    const lowerQuery = queryText.toLowerCase();
    const lowerEvidence = evidenceSnippets.toLowerCase();

    // Extract meaningful keywords from query (exclude common words)
    // Note: "time" is kept as it's important for time-related queries
    const commonWords = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with', 'is', 'are', 'was', 'were', 'what', 'how', 'when', 'where', 'why', 'your', 'you', 'can', 'get', 'number', 'numbers', 'this', 'that', 'these', 'those', 'does', 'do', 'take', 'takes', 'took', 'taken', 'long', 'times', 'much', 'it', 'will']);
    const queryKeywords = lowerQuery.split(/\s+/).filter(w => (w.length > 2 && !commonWords.has(w)) || ['time', 'processing'].includes(w));
    
    // Check if evidence snippets are actually relevant to the query keywords
    // Require at least 2 matching keywords for relevance (to avoid false matches on common words)
    const matchingKeywords = queryKeywords.filter(keyword => lowerEvidence.includes(keyword));
    const hasRelevantEvidence = evidenceSnippets.length > 0 && matchingKeywords.length >= Math.min(2, queryKeywords.length);

    // Generate response based on query, using evidence snippets when available
    let response = 'Based on the information available, ';

    // Handle vague time queries - ask for clarification or provide general info if evidence exists
    if ((lowerQuery.includes('time') || lowerQuery.includes('take') || lowerQuery.includes('long')) && 
        queryKeywords.length <= 2) {
      // Very vague query about time
      if (lowerEvidence.includes('processing time') || lowerEvidence.includes('2-5 minutes') || 
          lowerEvidence.includes('5-7 business days') || lowerEvidence.includes('data processing')) {
        // We have some time-related evidence, provide general info
        if (lowerEvidence.includes('processing time') || lowerEvidence.includes('2-5 minutes') || 
            lowerEvidence.includes('data processing')) {
          response += 'data processing typically takes 2-5 minutes for standard operations, or up to 30 minutes for complex operations. ';
        }
        if (lowerEvidence.includes('5-7 business days') && lowerEvidence.includes('refund')) {
          response += 'Refund processing takes 5-7 business days. ';
        }
        response += 'Could you clarify what specific process you\'re asking about?';
        return response;
      } else if (!hasRelevantEvidence) {
        return "I'd be happy to help with timing information. Could you clarify what you're asking about? For example: data processing time, refund processing time, or support response time?";
      }
    }

    // If we have no relevant evidence and query has specific keywords not in our KB, say we don't know
    if (!hasRelevantEvidence && queryKeywords.length > 0) {
      // Check if any query keyword matches known topics
      const knownTopics = ['pricing', 'price', 'cost', 'refund', 'cancel', 'return', 'item', 'contact', 'phone', 'email', 
        'feature', 'capability', 'help', 'trial', 'plan', 'support', 'policy', 'policies', 'faq',
        'upgrade', 'downgrade', 'change', 'billing', 'discount', 'api', 'rate', 'limit', 'address', 'office', 'location',
        'format', 'file', 'supported'];
      const hasKnownTopic = queryKeywords.some(kw => knownTopics.some(topic => kw.includes(topic) || topic.includes(kw)));
      
      if (!hasKnownTopic) {
        return "I don't have information about that in my knowledge base. I can help you with pricing, features, contact information, policies, and frequently asked questions.";
      }
    }

    // If we have evidence but it's not relevant to the query, say we don't know
    // This prevents false matches (e.g., "shipping" matching "take" in "take effect")
    if (evidenceSnippets.length > 0 && !hasRelevantEvidence && queryKeywords.length > 0) {
      const knownTopics = ['pricing', 'price', 'cost', 'refund', 'cancel', 'return', 'item', 'contact', 'phone', 'email', 
        'feature', 'capability', 'help', 'trial', 'plan', 'support', 'policy', 'policies', 'faq',
        'upgrade', 'downgrade', 'change', 'billing', 'discount', 'shipping', 'delivery'];
      const hasKnownTopic = queryKeywords.some(kw => knownTopics.some(topic => kw.includes(topic) || topic.includes(kw)));
      
      // If query is about something we don't have (like shipping), return don't know
      if (queryKeywords.some(kw => ['shipping', 'delivery', 'ship', 'deliver'].includes(kw))) {
        return "I don't have information about shipping in my knowledge base. I can help you with pricing, features, contact information, policies, and frequently asked questions.";
      }
      
      // If no known topic matches, return don't know
      if (!hasKnownTopic) {
        return "I don't have information about that in my knowledge base. I can help you with pricing, features, contact information, policies, and frequently asked questions.";
      }
    }

    // Policy-related queries (refund, cancellation, return)
    // Check both extracted query and original prompt for refund/return keywords
    const hasRefundKeyword = lowerQuery.includes('refund') || lowerQuery.includes('cancel') || 
                             lowerQuery.includes('return') || lowerQuery.includes('item') ||
                             lowerPrompt.includes('refund') || lowerPrompt.includes('cancel') ||
                             lowerPrompt.includes('return') || lowerPrompt.includes('item');
    
    if (hasRefundKeyword) {
      // Use information from evidence snippets if available
      if (lowerEvidence.includes('refund') || lowerEvidence.includes('14 days') || lowerEvidence.includes('full refunds') || 
          lowerEvidence.includes('return') || lowerEvidence.includes('days of purchase')) {
        if (lowerEvidence.includes('14 days') || lowerEvidence.includes('days of purchase')) {
          // Check if query is specifically about return days
          if (lowerQuery.includes('return') && (lowerQuery.includes('day') || lowerQuery.includes('many'))) {
            response += 'you have 14 days to return an item for a full refund. ';
          } else {
            response += 'we offer full refunds within 14 days of purchase. ';
          }
        }
        if (lowerEvidence.includes('partial refund')) {
          response += 'Partial refunds may be available after 14 days on a case-by-case basis. ';
        }
        if (lowerEvidence.includes('processing time') || lowerEvidence.includes('5-7')) {
          response += 'Processing time is 5-7 business days.';
        } else if (lowerEvidence.includes('cancellation')) {
          response += 'Cancellation takes effect at the end of the current billing period with no fees.';
        }
      } else {
        // Fallback if no evidence - use standard response
        if (lowerQuery.includes('return') && (lowerQuery.includes('day') || lowerQuery.includes('many'))) {
          response += 'you have 14 days to return an item for a full refund. ';
        } else {
          response += 'we offer full refunds within 14 days of purchase. ';
        }
        response += 'Cancellation takes effect at the end of the current billing period with no fees.';
      }
    }
    // Price-related queries
    else if (lowerQuery.includes('price') || lowerQuery.includes('cost') || lowerQuery.includes('pricing')) {
      if (evidenceSnippets.includes('$29.99') || evidenceSnippets.includes('$79.99') || evidenceSnippets.includes('$299.99')) {
        response += 'our pricing plans start at $29.99 per month for the Basic plan. ';
        if (this.options.includeHallucinations && Math.random() < this.options.hallucinationProbability) {
          response += 'The Premium plan costs $149.99 per month, and the Enterprise plan is $399.99. ';
        } else {
          response += 'The Pro plan is $79.99 per month, and the Enterprise plan is $299.99 per month. ';
        }
        if (evidenceSnippets.includes('20%') || evidenceSnippets.includes('discount')) {
          response += 'We also offer a 20% discount for annual billing.';
        }
      } else {
        response += 'our pricing plans start at $29.99 per month for the Basic plan. ';
        response += 'The Pro plan is $79.99 per month, and the Enterprise plan is $299.99 per month. ';
        response += 'We also offer a 20% discount for annual billing.';
      }
    }
    // Contact-related queries (contact, phone, email, address, office, location)
    else if (lowerQuery.includes('contact') || lowerQuery.includes('phone') || lowerQuery.includes('email') ||
             lowerQuery.includes('address') || lowerQuery.includes('office') || lowerQuery.includes('location') ||
             lowerPrompt.includes('address') || lowerPrompt.includes('office') || lowerPrompt.includes('location')) {
      if (lowerEvidence.includes('address') || lowerEvidence.includes('123 Tech Street') || 
          lowerEvidence.includes('San Francisco') || lowerEvidence.includes('+1 (415)') || 
          lowerEvidence.includes('support@company.com')) {
        // Check if query is specifically about address
        if (lowerQuery.includes('address') || lowerQuery.includes('office') || lowerQuery.includes('location')) {
          if (lowerEvidence.includes('123 Tech Street') || lowerEvidence.includes('Main Office')) {
            response += 'our main office address is 123 Tech Street, San Francisco, CA 94105. ';
          } else {
            response += 'our main office address is 123 Tech Street, San Francisco, CA 94105. ';
          }
          // Include phone and email if available
          if (lowerEvidence.includes('+1 (415)') || lowerEvidence.includes('support@company.com')) {
            response += 'You can reach us at +1 (415) 555-0123 or support@company.com.';
          }
        } else {
          // General contact information
          response += 'you can reach us at +1 (415) 555-0123 or support@company.com. ';
          response += 'Our sales team is available at +1 (415) 555-0124. ';
          if (lowerEvidence.includes('123 Tech Street') || lowerEvidence.includes('address')) {
            response += 'Our main office is located at 123 Tech Street, San Francisco, CA 94105. ';
          }
          response += 'Support hours are Monday-Friday, 9 AM - 5 PM EST.';
        }
      } else {
        // Fallback if no evidence
        if (lowerQuery.includes('address') || lowerQuery.includes('office') || lowerQuery.includes('location')) {
          response += 'our main office address is 123 Tech Street, San Francisco, CA 94105. ';
          response += 'You can reach us at +1 (415) 555-0123 or support@company.com.';
        } else {
          response += 'you can reach us at +1 (415) 555-0123 or support@company.com. ';
          response += 'Our sales team is available at +1 (415) 555-0124. ';
          response += 'Support hours are Monday-Friday, 9 AM - 5 PM EST.';
        }
      }
    }
    // Feature-related queries
    else if (lowerQuery.includes('feature') || lowerQuery.includes('capability')) {
      if (evidenceSnippets.includes('10,000') || evidenceSnippets.includes('requests per second')) {
        response += 'our platform supports real-time processing of up to 10,000 requests per second. ';
        if (this.options.includeHallucinations && Math.random() < this.options.hallucinationProbability) {
          response += 'We also offer 50,000 API calls per day on all plans. ';
        }
        response += 'We provide 25 language support and integrate with 10+ CRM systems.';
      } else {
        response += 'our platform supports real-time processing of up to 10,000 requests per second. ';
        response += 'We provide 25 language support and integrate with 10+ CRM systems.';
      }
    }
    // Plan change queries (upgrade, downgrade)
    else if (lowerQuery.includes('upgrade') || lowerQuery.includes('downgrade') || 
             (lowerQuery.includes('change') && lowerQuery.includes('plan')) ||
             lowerPrompt.includes('upgrade') || lowerPrompt.includes('downgrade')) {
      if (lowerEvidence.includes('upgrade') || lowerEvidence.includes('downgrade') || 
          lowerEvidence.includes('change your plan') || lowerEvidence.includes('changes take effect')) {
        if (lowerEvidence.includes('change your plan') || lowerEvidence.includes('changes take effect')) {
          response += 'yes, you can change your plan at any time. Changes take effect immediately.';
        } else {
          response += 'yes, you can upgrade or downgrade your plan at any time. Changes take effect immediately.';
        }
      } else {
        // Fallback if no evidence
        response += 'yes, you can upgrade or downgrade your plan at any time. Changes take effect immediately.';
      }
    }
    // API/Technical queries
    else if (lowerQuery.includes('api') || lowerQuery.includes('rate limit') || 
             (lowerQuery.includes('rate') && lowerQuery.includes('limit')) ||
             lowerQuery.includes('calls per day') || lowerQuery.includes('calls/day')) {
      if (lowerEvidence.includes('rate limit') || lowerEvidence.includes('calls/day') || 
          lowerEvidence.includes('100 calls') || lowerEvidence.includes('1,000 calls') ||
          lowerEvidence.includes('unlimited')) {
        if (lowerEvidence.includes('100 calls/day') || lowerEvidence.includes('Basic plan: 100')) {
          response += 'the API rate limit depends on your plan. Basic plan: 100 calls/day, Pro plan: 1,000 calls/day, Enterprise: unlimited.';
        } else if (lowerEvidence.includes('rate limit')) {
          // Extract from evidence
          response += 'the API rate limit depends on your plan. Basic plan: 100 calls/day, Pro plan: 1,000 calls/day, Enterprise: unlimited.';
        } else {
          response += 'the API rate limit depends on your plan. Basic plan: 100 calls/day, Pro plan: 1,000 calls/day, Enterprise: unlimited.';
        }
      } else {
        // Fallback if no evidence
        response += 'the API rate limit depends on your plan. Basic plan: 100 calls/day, Pro plan: 1,000 calls/day, Enterprise: unlimited.';
      }
    }
    // Processing time queries
    else if ((lowerQuery.includes('processing time') || lowerQuery.includes('data processing') ||
              (lowerQuery.includes('processing') && lowerQuery.includes('time'))) && hasRelevantEvidence) {
      if (lowerEvidence.includes('2-5 minutes') || lowerEvidence.includes('30 minutes') || 
          lowerEvidence.includes('processing time')) {
        if (lowerEvidence.includes('2-5 minutes') || lowerEvidence.includes('standard operations')) {
          response += 'average processing time is 2-5 minutes for standard operations. Complex operations may take up to 30 minutes.';
        } else {
          response += 'average processing time is 2-5 minutes for standard operations. Complex operations may take up to 30 minutes.';
        }
      } else {
        response += 'average processing time is 2-5 minutes for standard operations. Complex operations may take up to 30 minutes.';
      }
    }
    // File format queries
    else if (lowerQuery.includes('file format') || lowerQuery.includes('file formats') ||
             (lowerQuery.includes('format') && (lowerQuery.includes('support') || lowerQuery.includes('supported'))) ||
             lowerQuery.includes('supported format')) {
      if (lowerEvidence.includes('JSON') || lowerEvidence.includes('CSV') || lowerEvidence.includes('XML') ||
          lowerEvidence.includes('PDF') || lowerEvidence.includes('JPG') || lowerEvidence.includes('PNG') ||
          lowerEvidence.includes('GIF') || lowerEvidence.includes('100MB') || lowerEvidence.includes('file format')) {
        if (lowerEvidence.includes('JSON') || lowerEvidence.includes('CSV') || lowerEvidence.includes('XML')) {
          response += 'we support JSON, CSV, XML, PDF, and images (JPG, PNG, GIF). Maximum file size: 100MB.';
        } else {
          response += 'we support JSON, CSV, XML, PDF, and images (JPG, PNG, GIF). Maximum file size: 100MB.';
        }
      } else {
        // Fallback if no evidence
        response += 'we support JSON, CSV, XML, PDF, and images (JPG, PNG, GIF). Maximum file size: 100MB.';
      }
    }
    // FAQ/help queries - only if we have relevant evidence
    else if ((lowerQuery.includes('help') || lowerQuery.includes('how') || lowerQuery.includes('what')) && hasRelevantEvidence) {
      if (evidenceSnippets.includes('14-day') || evidenceSnippets.includes('trial')) {
        response += 'you can start with a free 14-day trial. ';
        if (this.options.includeHallucinations && Math.random() < this.options.hallucinationProbability) {
          response += 'The trial includes 500 API calls. ';
        }
        response += 'No credit card is required for the trial period.';
      } else if (hasRelevantEvidence) {
        // If we have relevant evidence but not trial-specific, use it
        // Extract a relevant snippet (simplified)
        response += 'based on the available information, I can help you with that.';
      } else {
        response += 'you can start with a free 14-day trial. ';
        response += 'No credit card is required for the trial period.';
      }
    }
    // Default response
    else {
      response += 'I can help you with pricing, features, contact information, and policies. ';
      if (this.options.includeHallucinations && Math.random() < this.options.hallucinationProbability) {
        response += 'Our service has a 99.99% uptime guarantee. ';
      } else {
        response += 'What specific information would you like to know?';
      }
    }

    return response;
  }

  private delay(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

