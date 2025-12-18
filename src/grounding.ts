/**
 * Grounding system for hallucination detection and citation
 */

export interface Citation {
  file: string;
  snippet: string;
}

export interface GroundingResult {
  isValid: boolean;
  citations: Citation[];
  reason?: string;
}

/**
 * Extract all numbers (digits) from text, normalized
 */
export function extractNumbers(text: string): Set<string> {
  const numbers = new Set<string>();
  
  // Match numbers including decimals, percentages, dates, phone numbers
  // Patterns: 12, 12.5, 50%, 2025-12-12, +46, (415) 555-0123
  const numberPatterns = [
    /\d+\.\d+/g,           // Decimals: 12.5
    /\d+%/g,               // Percentages: 50%
    /\d{4}-\d{2}-\d{2}/g,  // Dates: 2025-12-12
    /\+?\d[\d\s\-\(\)]+/g, // Phone numbers: +1 (415) 555-0123
    /\d+/g,                // Integers: 12
  ];

  for (const pattern of numberPatterns) {
    const matches = text.match(pattern);
    if (matches) {
      for (const match of matches) {
        // Normalize: remove spaces, parentheses, dashes for comparison
        const normalized = match.replace(/[\s\-\(\)]/g, '');
        if (normalized) {
          numbers.add(normalized);
        }
      }
    }
  }

  return numbers;
}

/**
 * Normalize a number for comparison
 */
export function normalizeNumber(num: string): string {
  return num.replace(/[\s\-\(\)]/g, '').toLowerCase();
}

/**
 * Check if a number appears in any citation snippet
 */
function numberInCitations(number: string, citations: Citation[]): boolean {
  const normalized = normalizeNumber(number);
  
  for (const citation of citations) {
    const citationNumbers = extractNumbers(citation.snippet);
    for (const citationNum of citationNumbers) {
      if (normalizeNumber(citationNum) === normalized) {
        return true;
      }
    }
  }
  
  return false;
}

/**
 * Ground a response against citations
 * Returns validation result with citations
 */
export function groundResponse(
  response: string,
  citations: Citation[]
): GroundingResult {
  // If no citations, fail-closed
  if (citations.length === 0) {
    return {
      isValid: false,
      citations: [],
      reason: 'no_sources',
    };
  }

  // Extract all numbers from response
  const responseNumbers = extractNumbers(response);
  
  // If no numbers in response, it's valid (nothing to verify)
  if (responseNumbers.size === 0) {
    return {
      isValid: true,
      citations,
    };
  }

  // Check each number appears in at least one citation
  const unverifiedNumbers: string[] = [];
  for (const num of responseNumbers) {
    if (!numberInCitations(num, citations)) {
      unverifiedNumbers.push(num);
    }
  }

  if (unverifiedNumbers.length > 0) {
    return {
      isValid: false,
      citations, // Still return citations for context
      reason: 'unverified_numbers',
    };
  }

  return {
    isValid: true,
    citations,
  };
}

